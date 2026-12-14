import { forTenant, systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderTemplate } from '../src/email/templates';
import { updateBillingSettings } from '../src/services/billing-settings-service';
import { loadInvoicePdfData } from '../src/services/invoice-pdf';
import { createInvoice, getInvoice } from '../src/services/invoice-service';
import { invalidateTenantCache } from '../src/tenancy/tenant-resolver';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();

/**
 * `/pay/:token` belongs to `onlinePayments`. When that module is off (or hidden by production mode until
 * Mollie is verified), invoices must not hand out a link that ends on a not-found page.
 */
describe.skipIf(!available)('invoice pay links follow the onlinePayments module', () => {
  let t: TestTenant;
  const stamp = Date.now();
  const render = (vars: Record<string, unknown>, locale: 'nl' | 'en') =>
    renderTemplate(
      'invoice.new',
      { tenantName: 'Test Vereniging', primaryColor: '#123456', appUrl: 'http://x.test' } as never,
      vars,
      { locale },
    );
  const setOnline = async (on: boolean) => {
    await systemClient().tenant.update({
      where: { id: t.tenant.id },
      data: { modules: { invoicing: true, dues: true, onlinePayments: on } },
    });
    await invalidateTenantCache([`${t.tenant.slug}.localhost`]);
  };
  const invoiceFor = async (label: string) => {
    const email = `${label}-${stamp}@paylink.test`;
    const memberId = await t.createMember(email);
    const inv = await createInvoice(t.boardCtx, {
      memberId,
      lines: [{ description: 'Contributie', quantity: 1, unitCents: 4_500 }],
      sendEmail: true,
    } as never);
    const [mail] = await forTenant(t.tenant.id).emailMessage.findMany({
      where: { toEmail: email, template: 'invoice.new' },
    });
    return { inv, vars: mail!.payload as Record<string, unknown> };
  };

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('paylink');
    await updateBillingSettings(t.boardCtx, {
      creditorName: 'Test Vereniging',
      creditorIban: 'NL91ABNA0417164300',
    } as never);
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('without online payments: transfer instructions, no /pay link in mail, view or PDF', async () => {
    await setOnline(false);
    const { inv, vars } = await invoiceFor('off');
    expect(vars.payUrl).toBe('');
    const nl = render(vars, 'nl').html;
    expect(nl).toContain('Maak het bedrag over onder vermelding van factuurnummer');
    expect(nl).not.toContain('/pay/');
    expect(nl).not.toContain('Nu betalen');
    expect(render(vars, 'en').html).toContain('Please transfer the amount, quoting invoice number');
    expect((await getInvoice(t.boardCtx, inv.id)).payUrl).toBeNull();
    const pdf = await loadInvoicePdfData(t.tenant.id, inv.id);
    expect(pdf.payUrl).toBeNull();
    expect(pdf.association.iban).toBe('NL91ABNA0417164300');
  });

  it('with online payments: the pay button and link are there', async () => {
    await setOnline(true);
    const { inv, vars } = await invoiceFor('on');
    expect(String(vars.payUrl)).toContain('/pay/');
    expect(render(vars, 'nl').html).toContain('Nu betalen');
    expect((await getInvoice(t.boardCtx, inv.id)).payUrl).toContain('/pay/');
    expect((await loadInvoicePdfData(t.tenant.id, inv.id)).payUrl).toContain('/pay/');
  });
});
