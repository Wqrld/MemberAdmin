import { assertNotDemo } from '../demo/guard';
import {
  PERMISSIONS,
  type DpaSignatureView,
  type DpaStatus,
  type SignDpaInput,
} from '@memberadmin/contracts';
import { forTenant, withTenantTransaction } from '@memberadmin/database';
import { createHash } from 'node:crypto';
import PDFDocument from 'pdfkit';
import { assertPermission } from '../authz';
import type { ServiceContext } from '../context';
import { DPA_TEXTS, DPA_VERSION } from '../dpa/text';
import { ConflictError, NotFoundError, ValidationError } from '../errors';
import { ports } from '../ports';
import { recordAudit } from './audit-service';

const hashText = (locale: 'en' | 'nl') =>
  createHash('sha256').update(JSON.stringify(DPA_TEXTS[locale])).digest('hex');

const localeOf = (ctx: ServiceContext, requested?: 'en' | 'nl'): 'en' | 'nl' =>
  requested ?? (ctx.tenant.locale.toLowerCase().startsWith('nl') ? 'nl' : 'en');

type SignatureRow = {
  id: string;
  version: string;
  signerName: string;
  signerTitle: string | null;
  signedAt: Date;
  ipAddress: string | null;
};

const toView = (row: SignatureRow): DpaSignatureView => ({
  id: row.id,
  version: row.version,
  signerName: row.signerName,
  signerTitle: row.signerTitle,
  signedAt: row.signedAt.toISOString(),
  ipAddress: row.ipAddress,
  pdfUrl: `/api/settings/dpa/signatures/${row.id}/pdf`,
});

export async function getDpaStatus(ctx: ServiceContext, locale?: 'en' | 'nl'): Promise<DpaStatus> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const rows = await forTenant(ctx.tenant.id).dpaSignature.findMany({
    orderBy: { signedAt: 'desc' },
  });
  const current = rows.find((r) => r.version === DPA_VERSION);
  return {
    currentVersion: DPA_VERSION,
    text: DPA_TEXTS[localeOf(ctx, locale)],
    signed: !!current,
    signature: current ? toView(current) : null,
    history: rows.filter((r) => r.version !== DPA_VERSION).map(toView),
  };
}

export async function renderDpaPdf(input: {
  associationName: string;
  locale: 'en' | 'nl';
  signerName: string;
  signerTitle: string | null;
  signedAt: Date;
  ipAddress: string | null;
  textHash: string;
}): Promise<Buffer> {
  const text = DPA_TEXTS[input.locale];
  const nl = input.locale === 'nl';
  const doc = new PDFDocument({
    size: 'A4',
    margin: 56,
    info: { Title: `${text.title} ${text.version}` },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) =>
    doc.on('end', () => resolve(Buffer.concat(chunks))),
  );

  doc.font('Helvetica-Bold').fontSize(20).text(text.title);
  doc
    .font('Helvetica')
    .fontSize(10)
    .fillColor('#555')
    .text(
      `${nl ? 'Versie' : 'Version'} ${text.version} - ${nl ? 'geldig vanaf' : 'effective'} ${text.effectiveFrom}`,
    )
    .fillColor('#000')
    .moveDown();
  doc
    .fontSize(11)
    .text(`${nl ? 'Verwerkingsverantwoordelijke' : 'Controller'}: ${input.associationName}`)
    .moveDown();
  for (const section of text.sections) {
    doc.font('Helvetica-Bold').fontSize(12).text(section.heading);
    doc.font('Helvetica').fontSize(10.5).text(section.body, { align: 'left' }).moveDown(0.8);
  }
  doc
    .moveDown()
    .font('Helvetica-Bold')
    .fontSize(12)
    .text(nl ? 'Ondertekening' : 'Signature');
  doc.font('Helvetica').fontSize(10.5);
  doc.text(`${nl ? 'Naam' : 'Name'}: ${input.signerName}`);
  if (input.signerTitle) doc.text(`${nl ? 'Functie' : 'Title'}: ${input.signerTitle}`);
  doc.text(`${nl ? 'Datum en tijd' : 'Date and time'}: ${input.signedAt.toISOString()}`);
  if (input.ipAddress) doc.text(`IP: ${input.ipAddress}`);
  doc
    .fontSize(8)
    .fillColor('#777')
    .text(`SHA-256 ${nl ? 'van de tekst' : 'of the text'}: ${input.textHash}`);
  doc.end();
  return done;
}

export async function signDpa(ctx: ServiceContext, input: SignDpaInput): Promise<DpaStatus> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  await assertNotDemo(ctx.tenant, 'signing the data processing agreement');
  if (input.version !== DPA_VERSION) {
    throw new ValidationError('That is not the current version of the agreement', [
      { path: 'version', message: `current_version_is_${DPA_VERSION}` },
    ]);
  }
  const locale = localeOf(ctx);
  const textHash = hashText(locale);
  const signedAt = new Date();

  const existing = await forTenant(ctx.tenant.id).dpaSignature.findUnique({
    where: { tenantId_version: { tenantId: ctx.tenant.id, version: DPA_VERSION } },
    select: { id: true },
  });
  if (existing)
    throw new ConflictError('dpa.already_signed', 'This version has already been signed');

  const association = await forTenant(ctx.tenant.id).tenant.findUnique({
    where: { id: ctx.tenant.id },
    select: { name: true, legalName: true },
  });
  const pdf = await renderDpaPdf({
    associationName: association?.legalName ?? association?.name ?? ctx.tenant.name,
    locale,
    signerName: input.signerName,
    signerTitle: input.signerTitle ?? null,
    signedAt,
    ipAddress: ctx.ipAddress ?? null,
    textHash,
  });

  const storageKey = `dpa/${ctx.tenant.id}/${DPA_VERSION}.pdf`;
  await ports
    .storage()
    .put({ key: storageKey, body: pdf, contentType: 'application/pdf', isPublic: false });

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const file = await uow.tx.fileObject.create({
      data: {
        tenantId: ctx.tenant.id,
        purpose: 'DPA',
        storageKey,
        filename: `verwerkersovereenkomst-${DPA_VERSION}.pdf`,
        contentType: 'application/pdf',
        sizeBytes: pdf.length,
        checksum: createHash('sha256').update(pdf).digest('hex'),
        uploadedById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      },
      select: { id: true },
    });
    const signature = await uow.tx.dpaSignature.create({
      data: {
        tenantId: ctx.tenant.id,
        version: DPA_VERSION,
        locale,
        textHash,
        signerName: input.signerName,
        signerTitle: input.signerTitle ?? null,
        signerMemberId: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
        ipAddress: ctx.ipAddress?.slice(0, 45) ?? null,
        userAgent: ctx.userAgent?.slice(0, 512) ?? null,
        signedAt,
        pdfFileId: file.id,
      },
    });
    await recordAudit(uow, ctx, {
      action: 'dpa.signed',
      entityType: 'DpaSignature',
      entityId: signature.id,
      after: { version: DPA_VERSION, signerName: input.signerName, textHash },
    });
  });
  return getDpaStatus(ctx);
}

export async function getDpaPdf(
  ctx: ServiceContext,
  signatureId: string,
): Promise<{ body: Buffer; filename: string }> {
  assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  const row = await forTenant(ctx.tenant.id).dpaSignature.findUnique({
    where: { id: signatureId },
  });
  if (!row?.pdfFileId) throw new NotFoundError('Signed agreement');
  const file = await forTenant(ctx.tenant.id).fileObject.findUnique({
    where: { id: row.pdfFileId },
  });
  if (!file) throw new NotFoundError('Signed agreement');
  return { body: await ports.storage().get(file.storageKey), filename: file.filename };
}
