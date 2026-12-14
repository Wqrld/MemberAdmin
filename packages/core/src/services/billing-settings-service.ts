import {
  PERMISSIONS,
  maskIban,
  type BillingSettingsView,
  type IncomeCategory,
  type UpdateBillingSettingsInput,
} from '@memberadmin/contracts';
import { forTenant, withTenantTransaction, type TransactionClient } from '@memberadmin/database';
import { assertPermission, can, canAny } from '../authz';
import type { ServiceContext } from '../context';
import { decryptIban, encryptIban } from '../finance/iban-store';
import { ValidationError } from '../errors';
import { recordAudit } from './audit-service';

const DEFAULTS = {
  paymentTermDays: 14,
  collectionLeadDays: 2,
  preNotificationDays: 14,
  expireUnpaidGraceDays: 30,
  tabBillingDay: 1,
};

export interface LoadedBillingSettings {
  creditorId: string | null;
  creditorName: string | null;
  creditorIban: string | null;
  creditorBic: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
  kvkNumber: string | null;
  paymentTermDays: number;
  invoiceFooter: string | null;
  collectionLeadDays: number;
  preNotificationDays: number;
  collectionOffsetDays: number | null;
  expireUnpaidEnabled: boolean;
  expireUnpaidGraceDays: number;
  tabMode: 'OFF' | 'MONTHLY' | 'QUARTERLY' | 'MANUAL';
  tabBillingDay: number;
  tabMinimumCents: number;
  ledgerCodes: Record<IncomeCategory, string | null>;
}

const INCOME_CATEGORIES: IncomeCategory[] = ['DUES', 'ACTIVITIES', 'TICKETS', 'OTHER'];

function readLedgerCodes(value: unknown): Record<IncomeCategory, string | null> {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const out = {} as Record<IncomeCategory, string | null>;
  for (const key of INCOME_CATEGORIES) {
    const code = raw[key];
    out[key] = typeof code === 'string' && code.trim() ? code.trim() : null;
  }
  return out;
}

/**
 * Internal read (no permission check): decrypts the creditor IBAN. Pass the
 * transaction client when already inside a transaction: a second connection
 * taken while holding one can exhaust the pool under load.
 */
export async function loadBillingSettings(
  tenantId: string,
  tx?: TransactionClient,
): Promise<LoadedBillingSettings> {
  const db = (tx ?? forTenant(tenantId)) as TransactionClient;
  const row = await db.billingSettings.findUnique({ where: { tenantId } });
  return {
    creditorId: row?.creditorId ?? null,
    creditorName: row?.creditorName ?? null,
    creditorIban: row?.creditorIbanEncrypted ? decryptIban(row.creditorIbanEncrypted) : null,
    creditorBic: row?.creditorBic ?? null,
    addressLine1: row?.addressLine1 ?? null,
    addressLine2: row?.addressLine2 ?? null,
    postalCode: row?.postalCode ?? null,
    city: row?.city ?? null,
    country: row?.country ?? null,
    kvkNumber: row?.kvkNumber ?? null,
    paymentTermDays: row?.paymentTermDays ?? DEFAULTS.paymentTermDays,
    invoiceFooter: row?.invoiceFooter ?? null,
    collectionLeadDays: row?.collectionLeadDays ?? DEFAULTS.collectionLeadDays,
    preNotificationDays: row?.preNotificationDays ?? DEFAULTS.preNotificationDays,
    collectionOffsetDays: row?.collectionOffsetDays ?? null,
    expireUnpaidEnabled: row?.expireUnpaidEnabled ?? false,
    expireUnpaidGraceDays: row?.expireUnpaidGraceDays ?? DEFAULTS.expireUnpaidGraceDays,
    tabMode: row?.tabMode ?? 'OFF',
    tabBillingDay: row?.tabBillingDay ?? DEFAULTS.tabBillingDay,
    tabMinimumCents: row?.tabMinimumCents ?? 0,
    ledgerCodes: readLedgerCodes(row?.ledgerCodes),
  };
}

export function isDirectDebitReady(settings: LoadedBillingSettings): boolean {
  return !!(settings.creditorId && settings.creditorIban && settings.creditorName);
}

export async function getBillingSettings(ctx: ServiceContext): Promise<BillingSettingsView> {
  if (!canAny(ctx.actor, [PERMISSIONS.PAYMENTS_READ, PERMISSIONS.SETTINGS_MANAGE])) {
    assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  }
  const settings = await loadBillingSettings(ctx.tenant.id);
  const fullIban =
    can(ctx.actor, PERMISSIONS.PAYMENTS_MANAGE) || can(ctx.actor, PERMISSIONS.SETTINGS_MANAGE);
  return {
    ...settings,
    creditorIban: fullIban ? settings.creditorIban : null,
    creditorIbanMasked: settings.creditorIban ? maskIban(settings.creditorIban) : null,
    directDebitReady: isDirectDebitReady(settings),
  };
}

export async function updateBillingSettings(
  ctx: ServiceContext,
  input: UpdateBillingSettingsInput,
): Promise<BillingSettingsView> {
  // The treasurer (payments:manage) runs collections and payouts, so they may maintain
  // the association's billing identity too, not only whoever manages all settings.
  if (!canAny(ctx.actor, [PERMISSIONS.PAYMENTS_MANAGE, PERMISSIONS.SETTINGS_MANAGE])) {
    assertPermission(ctx, PERMISSIONS.SETTINGS_MANAGE);
  }
  const { creditorIban, ledgerCodes, ...rest } = input;

  // A planned collection earlier than the pre-notification period could never be announced in time.
  if (rest.collectionOffsetDays !== undefined || rest.preNotificationDays !== undefined) {
    const current = await loadBillingSettings(ctx.tenant.id);
    const offset =
      rest.collectionOffsetDays === undefined
        ? current.collectionOffsetDays
        : rest.collectionOffsetDays;
    const days = rest.preNotificationDays ?? current.preNotificationDays;
    if (offset !== null && offset < days) {
      throw new ValidationError(
        'The planned collection must be at least the pre-notification period after the invoice date',
        [{ path: 'collectionOffsetDays', message: 'Must be at least the pre-notification period' }],
      );
    }
  }

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const data: Record<string, unknown> = { ...rest };
    // Drop undefined so a partial update leaves other fields alone.
    for (const key of Object.keys(data)) if (data[key] === undefined) delete data[key];
    if (ledgerCodes !== undefined) {
      // Partial: only the categories sent change; an empty code clears it.
      const current = await loadBillingSettings(ctx.tenant.id, uow.tx);
      const merged = { ...current.ledgerCodes };
      for (const key of INCOME_CATEGORIES) {
        if (ledgerCodes[key] !== undefined) merged[key] = ledgerCodes[key]?.trim() || null;
      }
      data.ledgerCodes = merged;
    }
    if (creditorIban !== undefined) {
      data.creditorIbanEncrypted =
        creditorIban === null ? null : encryptIban(creditorIban).encrypted;
    }
    await uow.tx.billingSettings.upsert({
      where: { tenantId: ctx.tenant.id },
      create: { tenantId: ctx.tenant.id, ...data },
      update: data,
    });
    await recordAudit(uow, ctx, {
      action: 'billing.settings_updated',
      entityType: 'BillingSettings',
      entityId: ctx.tenant.id,
      after: {
        ...rest,
        ...(ledgerCodes !== undefined ? { ledgerCodes } : {}),
        ...(creditorIban !== undefined
          ? { creditorIban: creditorIban === null ? null : '[changed]' }
          : {}),
      },
    });
  });
  return getBillingSettings(ctx);
}
