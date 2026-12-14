import { updateBillingSettingsSchema } from '@memberadmin/contracts';
import { forTenant } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderTemplate } from '../src/email/templates';
import { updateBillingSettings } from '../src/services/billing-settings-service';
import {
  createCollection,
  getCollection,
  previewCollection,
} from '../src/services/collection-service';
import { putEmailTemplate, loadTemplateOverrides } from '../src/services/email-template-service';
import { createInvoice, resendInvoice } from '../src/services/invoice-service';
import { createMandate } from '../src/services/mandate-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();
const DAY = 86_400_000;
const businessDay = (daysAhead: number) => {
  const date = new Date(Date.now() + daysAhead * DAY);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
  return date;
};

describe.skipIf(!available)('SEPA pre-notification', () => {
  let t: TestTenant;
  const stamp = Date.now();
  const render = (
    template: 'collection.prenotification' | 'invoice.new',
    vars: Record<string, unknown>,
    overrides = {},
  ) =>
    renderTemplate(
      template,
      { tenantName: 'Test Vereniging', primaryColor: '#123456', appUrl: 'http://x.test' } as never,
      vars,
      { locale: 'nl', overrides },
    );
  const mailsTo = (email: string, template: string) =>
    forTenant(t.tenant.id).emailMessage.findMany({
      where: { toEmail: email, template },
      orderBy: { createdAt: 'asc' },
    });
  const debtor = async (name: string, iban: string) => {
    const memberId = await t.createMember(`${name}-${stamp}@pre.test`);
    await createMandate(t.boardCtx, {
      memberId,
      iban,
      accountHolder: name,
      signedAt: new Date('2024-05-01'),
      signedVia: 'PAPER',
      alreadyCollected: true,
    } as never);
    return { memberId, email: `${name}-${stamp}@pre.test` };
  };
  const invoice = (memberId: string, sendEmail: boolean, cents = 12_500) =>
    createInvoice(t.boardCtx, {
      memberId,
      lines: [{ description: 'Contributie', quantity: 1, unitCents: cents }],
      sendEmail,
    } as never);

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('pre');
    await updateBillingSettings(t.boardCtx, {
      creditorId: 'NL69ZZZ123456780000',
      creditorName: 'Test Vereniging',
      creditorIban: 'NL91ABNA0417164300',
      preNotificationDays: 10,
    } as never);
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('validates the settings', async () => {
    expect(updateBillingSettingsSchema.safeParse({ preNotificationDays: 1 }).success).toBe(false);
    expect(updateBillingSettingsSchema.safeParse({ preNotificationDays: 31 }).success).toBe(false);
    expect(updateBillingSettingsSchema.safeParse({ preNotificationDays: 2 }).success).toBe(true);
    await expect(
      updateBillingSettings(t.boardCtx, { collectionOffsetDays: 5 } as never),
    ).rejects.toThrow(/pre-notification/);
  });

  it('blocks a batch earlier than today + preNotificationDays and sends nothing', async () => {
    const d = await debtor('early', 'NL86INGB0002445588');
    const inv = await invoice(d.memberId, false);
    const input = {
      requestedCollectionDate: businessDay(4),
      dueBy: new Date(Date.now() + 40 * DAY),
      invoiceIds: [inv.id],
    };
    const preview = await previewCollection(t.boardCtx, input);
    expect(preview.blockers).toContain('pre_notification_too_soon');
    expect(preview.preNotificationDays).toBe(10);
    await expect(createCollection(t.boardCtx, input)).rejects.toThrow(/too soon.*10 days/);
    expect(await mailsTo(d.email, 'collection.prenotification')).toHaveLength(0);
    expect(await forTenant(t.tenant.id).collectionBatch.count()).toBe(0);
  });

  it('sends a pre-notification per debtor with all required fields and records sentAt', async () => {
    const d = await debtor('late', 'NL39RABO0300065264');
    const a = await invoice(d.memberId, false, 5_000);
    const b = await invoice(d.memberId, false, 2_500);
    const date = businessDay(12);
    const batch = await createCollection(t.boardCtx, {
      requestedCollectionDate: date,
      dueBy: new Date(Date.now() + 40 * DAY),
      invoiceIds: [a.id, b.id],
    });
    const full = await getCollection(t.boardCtx, batch.id);
    expect(full.items.every((i) => i.preNotifiedAt)).toBe(true);

    const mails = await mailsTo(d.email, 'collection.prenotification');
    expect(mails).toHaveLength(1); // one per debtor, not per invoice
    const vars = mails[0]!.payload as Record<string, string>;
    expect(vars.invoiceNumbers).toBe(`${a.number}, ${b.number}`);
    expect(vars.amount).toMatch(/75,00/);
    expect(vars.mandateReference).toBe(full.items[0]!.mandateReference);
    expect(vars.creditorId).toBe('NL69ZZZ123456780000');
    expect(vars.creditorName).toBe('Test Vereniging');
    expect(vars.iban).not.toContain('0300065264'); // masked
    const rendered = render('collection.prenotification', vars);
    expect(rendered.html).toContain(vars.mandateReference);
    expect(rendered.html).toContain('NL69ZZZ123456780000');
    expect(rendered.html).toContain(vars.collectionDate!);
    expect(rendered.subject).toContain('Vooraankondiging');
  });

  it('uses an edited template override', async () => {
    await putEmailTemplate(t.boardCtx, 'collection.prenotification', {
      locale: 'nl',
      subject: 'Incasso {{collection_date}} ({{creditor_id}})',
      heading: 'Eigen kop',
      bodyHtml: '<p>Machtiging {{mandate_reference}} voor {{amount}}</p>',
    } as never);
    const overrides = await loadTemplateOverrides(t.tenant.id, 'collection.prenotification');
    const d = await debtor('override', 'NL91ABNA0417164300');
    const inv = await invoice(d.memberId, false, 9_900);
    await createCollection(t.boardCtx, {
      requestedCollectionDate: businessDay(12),
      dueBy: new Date(Date.now() + 40 * DAY),
      invoiceIds: [inv.id],
    });
    const [mail] = await mailsTo(d.email, 'collection.prenotification');
    const rendered = render(
      'collection.prenotification',
      mail!.payload as Record<string, unknown>,
      overrides,
    );
    expect(rendered.subject).toMatch(/^Incasso .* \(NL69ZZZ123456780000\)$/);
    expect(rendered.html).toContain('Eigen kop');
    expect(rendered.html).toMatch(/Machtiging .* voor/);
  });

  it('invoice mail with a planned date is the pre-notification: no second notice, early batch allowed', async () => {
    await updateBillingSettings(t.boardCtx, { collectionOffsetDays: 14 } as never);
    const d = await debtor('planned', 'NL02ABNA0123456789');
    const inv = await invoice(d.memberId, true, 4_000);
    const [mail] = await mailsTo(d.email, 'invoice.new');
    const vars = mail!.payload as Record<string, string>;
    expect(vars.collectionDate).not.toBe('');
    expect(vars.mandateReference).toMatch(/\w/);
    expect(vars.creditorId).toBe('NL69ZZZ123456780000');
    expect(render('invoice.new', vars).html).toContain('Vooraankondiging incasso');
    const stored = await forTenant(t.tenant.id).invoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(stored.preNotifiedAt).toBeTruthy();
    expect(stored.preNotifiedCents).toBe(4_000);

    // resending repeats the same announcement
    await resendInvoice(t.boardCtx, inv.id);
    const mails = await mailsTo(d.email, 'invoice.new');
    expect((mails[1]!.payload as Record<string, string>).collectionDate).toBe(vars.collectionDate);

    // the planned date itself is allowed although it is within... the announced period, and no extra mail goes out
    const planned = stored.plannedCollectionDate!;
    const batch = await createCollection(t.boardCtx, {
      requestedCollectionDate: planned,
      dueBy: new Date(Date.now() + 60 * DAY),
      invoiceIds: [inv.id],
    });
    expect(batch.itemCount).toBe(1);
    expect(await mailsTo(d.email, 'collection.prenotification')).toHaveLength(0);
    // an earlier date than announced is not covered
    const d2 = await debtor('planned2', 'NL86INGB0002445588');
    const inv2 = await invoice(d2.memberId, true, 1_000);
    await expect(
      createCollection(t.boardCtx, {
        requestedCollectionDate: businessDay(3),
        dueBy: new Date(Date.now() + 60 * DAY),
        invoiceIds: [inv2.id],
      }),
    ).rejects.toThrow(/too soon/);
  });

  it('without a planned date the invoice mail says a separate notice follows', async () => {
    await updateBillingSettings(t.boardCtx, { collectionOffsetDays: null } as never);
    const d = await debtor('nodate', 'NL39RABO0300065264x'.slice(0, 18));
    const inv = await invoice(d.memberId, true);
    const [mail] = await mailsTo(d.email, 'invoice.new');
    const vars = mail!.payload as Record<string, unknown>;
    expect(vars.collectionDate).toBe('');
    expect(render('invoice.new', vars).html).toContain('aparte vooraankondiging');
    expect(
      (await forTenant(t.tenant.id).invoice.findUniqueOrThrow({ where: { id: inv.id } }))
        .preNotifiedAt,
    ).toBeNull();
  });
});
