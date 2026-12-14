import { forTenant, systemClient } from '@memberadmin/database';
import PDFDocument from 'pdfkit';
import { NotFoundError } from '../errors';
import { logger } from '../observability/logger';
import { ports } from '../ports';
import { primaryDomainSelect, primaryHostnameOf } from '../tenancy/tenant-resolver';
import { loadBillingSettings } from './billing-settings-service';
import { payUrlFor } from './invoice-service';
import { loadModules } from './module-service';

export interface InvoicePdfData {
  association: {
    name: string;
    legalName: string | null;
    contactEmail: string;
    addressLines: string[];
    kvkNumber: string | null;
    creditorId: string | null;
    iban: string | null;
    primaryColor: string;
    logo: Buffer | null;
  };
  locale: string;
  number: string;
  issueDate: Date;
  dueAt: Date;
  currency: string;
  status: string;
  description: string | null;
  billTo: string[];
  lines: Array<{ description: string; quantity: number; unitCents: number; amountCents: number }>;
  totalCents: number;
  paidCents: number;
  /** Credit notes on this invoice, in order. */
  creditNotes: Array<{ number: string; issueDate: Date; amountCents: number }>;
  directDebit: boolean;
  mandateReference: string | null;
  /** Collection date announced in the invoice mail, when known. */
  plannedCollectionDate: Date | null;
  payUrl: string | null;
  footer: string | null;
}

const LABELS = {
  nl: {
    invoice: 'Factuur',
    number: 'Factuurnummer',
    date: 'Factuurdatum',
    due: 'Vervaldatum',
    billTo: 'Factuur aan',
    description: 'Omschrijving',
    qty: 'Aantal',
    price: 'Prijs',
    amount: 'Bedrag',
    total: 'Totaal',
    paid: 'Reeds betaald',
    credited: (number: string) => `Creditnota ${number}`,
    open: 'Openstaand',
    pay: 'Betalen',
    transfer: (iban: string, ref: string) =>
      `Maak het bedrag over naar ${iban} onder vermelding van ${ref}.`,
    debit: 'Dit bedrag wordt automatisch van uw rekening afgeschreven (SEPA-incasso).',
    debitDate: (date: string) => `Incassodatum: ${date}.`,
    debitLater: 'U ontvangt een aparte vooraankondiging met de incassodatum.',
    mandate: 'Machtigingskenmerk',
    link: 'Betaal online (iDEAL)',
    kvk: 'KvK',
    creditor: 'Incassant-ID',
    paidStamp: 'BETAALD',
  },
  en: {
    invoice: 'Invoice',
    number: 'Invoice number',
    date: 'Invoice date',
    due: 'Due date',
    billTo: 'Billed to',
    description: 'Description',
    qty: 'Qty',
    price: 'Price',
    amount: 'Amount',
    total: 'Total',
    paid: 'Already paid',
    credited: (number: string) => `Credit note ${number}`,
    open: 'Amount due',
    pay: 'How to pay',
    transfer: (iban: string, ref: string) =>
      `Please transfer the amount to ${iban}, quoting ${ref}.`,
    debit: 'This amount will be collected automatically from your account (SEPA direct debit).',
    debitDate: (date: string) => `Collection date: ${date}.`,
    debitLater: 'A separate pre-notification with the collection date will follow.',
    mandate: 'Mandate reference',
    link: 'Pay online',
    kvk: 'Chamber of Commerce',
    creditor: 'Creditor ID',
    paidStamp: 'PAID',
  },
} as const;

/** Everything the PDF needs, read with the tenant's RLS scope. */
export async function loadInvoicePdfData(
  tenantId: string,
  invoiceId: string,
): Promise<InvoicePdfData> {
  const db = forTenant(tenantId);
  const invoice = await db.invoice.findFirst({
    where: { id: invoiceId },
    include: {
      lines: { orderBy: { position: 'asc' } },
      creditNotes: {
        select: { number: true, issueDate: true, amountCents: true },
        orderBy: { createdAt: 'asc' },
      },
    },
  });
  if (!invoice) throw new NotFoundError('Invoice');

  const tenant = await systemClient().tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: {
      slug: true,
      name: true,
      legalName: true,
      contactEmail: true,
      locale: true,
      branding: { select: { primaryColor: true, logoFileId: true } },
      ...primaryDomainSelect,
    },
  });
  const settings = await loadBillingSettings(tenantId);
  const mandate = await db.sepaMandate.findFirst({
    where: { memberId: invoice.memberId, status: 'ACTIVE' },
    select: { id: true, reference: true },
  });

  let logo: Buffer | null = null;
  if (tenant.branding?.logoFileId) {
    try {
      const file = await db.fileObject.findFirst({
        where: { id: tenant.branding.logoFileId },
        select: { storageKey: true, contentType: true },
      });
      if (file && /^image\/(png|jpe?g)$/.test(file.contentType)) {
        logo = await ports.storage().get(file.storageKey);
      }
    } catch (error) {
      logger.warn({ err: error }, 'invoice logo unavailable; rendering without');
    }
  }

  const billTo = invoice.billTo as Record<string, string | null>;
  const open = invoice.status === 'OPEN' || invoice.status === 'PARTIALLY_PAID';
  // No online payment link when `/pay` would not work (module off or not released); the transfer details remain.
  const online = open && (await loadModules(tenantId)).onlinePayments;
  return {
    association: {
      name: tenant.name,
      legalName: tenant.legalName,
      contactEmail: tenant.contactEmail,
      addressLines: [
        settings.addressLine1,
        settings.addressLine2,
        [settings.postalCode, settings.city].filter(Boolean).join(' '),
      ].filter((line): line is string => !!line),
      kvkNumber: settings.kvkNumber,
      creditorId: settings.creditorId,
      iban: settings.creditorIban,
      primaryColor: tenant.branding?.primaryColor ?? '#1d4ed8',
      logo,
    },
    locale: tenant.locale,
    number: invoice.number,
    issueDate: invoice.issueDate,
    dueAt: invoice.dueAt,
    currency: invoice.currency,
    status: invoice.status,
    description: invoice.description,
    billTo: [
      billTo.name,
      billTo.addressLine1,
      billTo.addressLine2,
      [billTo.postalCode, billTo.city].filter(Boolean).join(' '),
      billTo.country,
    ].filter((line): line is string => !!line),
    lines: invoice.lines.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      unitCents: l.unitCents,
      amountCents: l.amountCents,
    })),
    totalCents: invoice.totalCents,
    paidCents: invoice.paidCents,
    creditNotes: invoice.creditNotes,
    directDebit: !!mandate,
    mandateReference: mandate?.reference ?? null,
    plannedCollectionDate: mandate ? invoice.plannedCollectionDate : null,
    payUrl: online
      ? payUrlFor(
          { slug: tenant.slug, primaryHostname: primaryHostnameOf(tenant) },
          invoice.payToken,
        )
      : null,
    footer: settings.invoiceFooter,
  };
}

export function renderInvoicePdf(data: InvoicePdfData): Promise<Buffer> {
  const t = data.locale.toLowerCase().startsWith('nl') ? LABELS.nl : LABELS.en;
  const money = (cents: number) =>
    new Intl.NumberFormat(data.locale, { style: 'currency', currency: data.currency }).format(
      cents / 100,
    );
  const date = (d: Date) =>
    new Intl.DateTimeFormat(data.locale, { dateStyle: 'long', timeZone: 'UTC' }).format(d);

  const doc = new PDFDocument({
    size: 'A4',
    margin: 50,
    info: { Title: `${t.invoice} ${data.number}`, Author: data.association.name },
    // Deterministic output is nicer for tests and caching.
    compress: true,
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const color = /^#[0-9a-fA-F]{6}$/.test(data.association.primaryColor)
    ? data.association.primaryColor
    : '#1d4ed8';
  const left = 50;
  const right = doc.page.width - 50;

  // Header: logo (if any) and association identity.
  let headerTop = 50;
  if (data.association.logo) {
    try {
      doc.image(data.association.logo, left, headerTop, { fit: [120, 50] });
      headerTop += 58;
    } catch {
      /* unreadable image: skip the logo */
    }
  }
  doc
    .fillColor(color)
    .font('Helvetica-Bold')
    .fontSize(16)
    .text(data.association.name, left, headerTop);
  doc.fillColor('#374151').font('Helvetica').fontSize(9);
  if (data.association.legalName && data.association.legalName !== data.association.name) {
    doc.text(data.association.legalName);
  }
  for (const line of data.association.addressLines) doc.text(line);
  doc.text(data.association.contactEmail);
  if (data.association.kvkNumber) doc.text(`${t.kvk}: ${data.association.kvkNumber}`);

  // Title block on the right.
  doc
    .fillColor('#111827')
    .font('Helvetica-Bold')
    .fontSize(22)
    .text(t.invoice.toUpperCase(), left, 50, {
      width: right - left,
      align: 'right',
    });
  doc.font('Helvetica').fontSize(10).fillColor('#374151');
  const meta: Array<[string, string]> = [
    [t.number, data.number],
    [t.date, date(data.issueDate)],
    [t.due, date(data.dueAt)],
  ];
  let metaY = 82;
  for (const [label, value] of meta) {
    doc.text(`${label}: ${value}`, left, metaY, { width: right - left, align: 'right' });
    metaY += 14;
  }

  // Bill-to
  let y = Math.max(doc.y, 170) + 20;
  doc.fillColor('#6b7280').fontSize(8).text(t.billTo.toUpperCase(), left, y);
  doc.fillColor('#111827').fontSize(10).font('Helvetica');
  y += 12;
  for (const line of data.billTo) {
    doc.text(line, left, y);
    y += 13;
  }

  // Lines table
  y += 20;
  const col = { desc: left, qty: 340, price: 400, amount: 480 };
  doc.rect(left, y - 4, right - left, 20).fill(color);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9);
  doc.text(t.description, col.desc + 6, y + 1);
  doc.text(t.qty, col.qty, y + 1, { width: 50, align: 'right' });
  doc.text(t.price, col.price, y + 1, { width: 70, align: 'right' });
  doc.text(t.amount, col.amount, y + 1, { width: right - col.amount - 6, align: 'right' });
  y += 24;
  doc.font('Helvetica').fillColor('#111827').fontSize(10);
  for (const line of data.lines) {
    const height = doc.heightOfString(line.description, { width: 280 });
    if (y + height > doc.page.height - 200) {
      doc.addPage();
      y = 60;
    }
    doc.text(line.description, col.desc + 6, y, { width: 280 });
    doc.text(String(line.quantity), col.qty, y, { width: 50, align: 'right' });
    doc.text(money(line.unitCents), col.price, y, { width: 70, align: 'right' });
    doc.text(money(line.amountCents), col.amount, y, {
      width: right - col.amount - 6,
      align: 'right',
    });
    y += Math.max(height, 14) + 6;
    doc
      .moveTo(left, y - 3)
      .lineTo(right, y - 3)
      .strokeColor('#e5e7eb')
      .stroke();
  }

  // Totals
  y += 8;
  const totalRow = (label: string, value: string, bold = false) => {
    doc
      .font(bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(bold ? 11 : 10)
      .fillColor('#111827');
    doc.text(label, 340, y, { width: 130, align: 'right' });
    doc.text(value, col.amount, y, { width: right - col.amount - 6, align: 'right' });
    y += bold ? 18 : 15;
  };
  const creditedCents = data.creditNotes.reduce((sum, note) => sum + note.amountCents, 0);
  const adjusted = data.paidCents > 0 || creditedCents > 0;
  totalRow(t.total, money(data.totalCents), !adjusted);
  for (const note of data.creditNotes) totalRow(t.credited(note.number), money(-note.amountCents));
  if (data.paidCents > 0) totalRow(t.paid, money(data.paidCents));
  if (adjusted) {
    totalRow(t.open, money(Math.max(0, data.totalCents - creditedCents - data.paidCents)), true);
  }

  if (data.status === 'PAID') {
    doc.save();
    doc.rotate(-12, { origin: [300, 400] });
    doc
      .fillColor('#16a34a')
      .opacity(0.25)
      .font('Helvetica-Bold')
      .fontSize(60)
      .text(t.paidStamp, 200, 380);
    doc.restore();
    doc.opacity(1);
  }

  // Payment instructions
  y += 24;
  doc.fillColor('#111827').font('Helvetica-Bold').fontSize(10).text(t.pay, left, y);
  doc.font('Helvetica').fontSize(9).fillColor('#374151');
  y += 14;
  if (data.status === 'OPEN' || data.status === 'PARTIALLY_PAID') {
    if (data.directDebit) {
      doc.text(t.debit, left, y, { width: right - left });
      y = doc.y + 2;
      const details = [
        data.plannedCollectionDate ? t.debitDate(date(data.plannedCollectionDate)) : t.debitLater,
        data.mandateReference ? `${t.mandate}: ${data.mandateReference}.` : null,
        data.association.creditorId ? `${t.creditor}: ${data.association.creditorId}.` : null,
      ].filter((line): line is string => !!line);
      doc.text(details.join(' '), left, y, { width: right - left });
      y = doc.y + 4;
    } else if (data.association.iban) {
      doc.text(t.transfer(maskedOrFull(data.association.iban), data.number), left, y, {
        width: right - left,
      });
      y = doc.y + 4;
    }
    if (data.payUrl && !data.directDebit) {
      doc
        .fillColor(color)
        .text(`${t.link}: ${data.payUrl}`, left, y, { width: right - left, link: data.payUrl });
      y = doc.y + 4;
    }
  }

  // Footer
  doc.fillColor('#6b7280').fontSize(8);
  const footerLines = [
    data.footer,
    data.association.creditorId ? `${t.creditor}: ${data.association.creditorId}` : null,
  ].filter((line): line is string => !!line);
  doc.text(footerLines.join('  |  '), left, doc.page.height - 70, {
    width: right - left,
    align: 'center',
  });

  doc.end();
  return done;
}

// The association's IBAN is printed in full: members need it to pay.
const maskedOrFull = (iban: string): string => iban.replace(/(.{4})/g, '$1 ').trim();

export async function renderInvoicePdfById(
  tenantId: string,
  invoiceId: string,
): Promise<{ filename: string; body: Buffer }> {
  const data = await loadInvoicePdfData(tenantId, invoiceId);
  return { filename: `invoice-${data.number}.pdf`, body: await renderInvoicePdf(data) };
}
