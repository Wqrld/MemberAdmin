import {
  PERMISSIONS,
  maskIban,
  type CreateMandateInput,
  type MandateListQuery,
  type MandateView,
  type Page,
  type SelfMandateView,
  type SignMandateInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { assertPermission } from '../authz';
import { actorId, type ServiceContext } from '../context';
import { ConflictError, ForbiddenError, NotFoundError } from '../errors';
import { decryptIban, encryptIban } from '../finance/iban-store';
import { recordAudit } from './audit-service';
import { displayName } from './auth-service';
import { loadBillingSettings } from './billing-settings-service';
import { nextCounter } from './invoice-service';
import { queueEmail } from './mailer';

const memberRefSelect = {
  id: true,
  firstName: true,
  preferredName: true,
  namePrefix: true,
  lastName: true,
} as const;

/** The SEPA Core authorisation wording, with the creditor named. */
export function mandateConsentText(
  creditorName: string | null,
  creditorId: string | null,
  locale: string,
): string {
  const name = creditorName ?? '...';
  const id = creditorId ?? '...';
  if (locale.toLowerCase().startsWith('nl')) {
    return (
      `Door ondertekening van dit formulier geeft u toestemming aan ${name} (incassant-ID ${id}) ` +
      `om doorlopende incasso-opdrachten te sturen naar uw bank om een bedrag van uw rekening af te schrijven ` +
      `en aan uw bank om doorlopend een bedrag van uw rekening af te schrijven overeenkomstig de opdracht van ${name}. ` +
      `Als u het niet eens bent met deze afschrijving kunt u deze laten terugboeken. ` +
      `Neem hiervoor binnen 8 weken na afschrijving contact op met uw bank. ` +
      `Vraag uw bank naar de voorwaarden.`
    );
  }
  return (
    `By signing this mandate you authorise (A) ${name} (creditor ID ${id}) to send instructions to your bank ` +
    `to debit your account and (B) your bank to debit your account in accordance with the instructions from ${name}. ` +
    `As part of your rights, you are entitled to a refund from your bank under the terms and conditions of your ` +
    `agreement with your bank. A refund must be claimed within 8 weeks starting from the date on which your account was debited.`
  );
}

type MandateRow = Prisma.SepaMandateGetPayload<{
  include: { member: { select: typeof memberRefSelect } };
}>;

function toView(row: MandateRow): MandateView {
  return {
    id: row.id,
    memberId: row.memberId,
    member: { id: row.member.id, displayName: displayName(row.member) },
    reference: row.reference,
    ibanMasked: maskIban(decryptIban(row.ibanEncrypted)),
    bic: row.bic,
    accountHolder: row.accountHolder,
    signedAt: row.signedAt,
    signedVia: row.signedVia,
    sequence: row.sequence,
    status: row.status,
    revokedAt: row.revokedAt,
    creditorId: row.creditorId,
    createdAt: row.createdAt,
  };
}

async function nextMandateReference(uow: UnitOfWork): Promise<string> {
  const n = await nextCounter(uow, 'mandate');
  return `MNDT-${String(n).padStart(6, '0')}`;
}

/** Revokes the member's active mandate, if any. */
async function revokeActive(
  uow: UnitOfWork,
  ctx: ServiceContext,
  memberId: string,
  reason: string,
) {
  const active = await uow.tx.sepaMandate.findFirst({
    where: { memberId, status: 'ACTIVE' },
    select: { id: true, reference: true },
  });
  if (!active) return null;
  await uow.tx.sepaMandate.update({
    where: { id: active.id },
    data: { status: 'REVOKED', revokedAt: new Date(), revokedReason: reason.slice(0, 300) },
  });
  uow.publish({
    type: 'mandate.revoked',
    payload: { mandateId: active.id, memberId, reference: active.reference, reason },
  });
  await recordAudit(uow, ctx, {
    action: 'mandate.revoked',
    entityType: 'SepaMandate',
    entityId: active.id,
    after: { reason },
  });
  return active;
}

export async function createMandateInTx(
  uow: UnitOfWork,
  ctx: ServiceContext,
  input: {
    memberId: string;
    iban: string;
    bic?: string | null | undefined;
    accountHolder: string;
    signedAt: Date;
    signedVia: 'APP' | 'PAPER' | 'IMPORT';
    sequence: 'FRST' | 'RCUR';
    consentText?: string | undefined;
    /** Where the member agreed, when that was not this request. */
    consentIp?: string | null | undefined;
  },
) {
  const member = await uow.tx.member.findFirst({
    where: { id: input.memberId, deletedAt: null },
    select: { id: true, email: true, firstName: true, ibanHash: true },
  });
  if (!member) throw new NotFoundError('Member');

  const settings = await loadBillingSettings(ctx.tenant.id, uow.tx);
  if (!settings.creditorId) {
    throw new ConflictError(
      'mandate.creditor_not_configured',
      'The association has not set its creditor ID (incassant-ID) yet',
    );
  }

  await revokeActive(uow, ctx, member.id, 'replaced by a new mandate');
  const { encrypted, hash } = encryptIban(input.iban);
  const reference = await nextMandateReference(uow);
  const signedAt = new Date(
    Date.UTC(
      input.signedAt.getUTCFullYear(),
      input.signedAt.getUTCMonth(),
      input.signedAt.getUTCDate(),
    ),
  );

  const mandate = await uow.tx.sepaMandate.create({
    data: {
      tenantId: ctx.tenant.id,
      memberId: member.id,
      reference,
      ibanEncrypted: encrypted,
      ibanHash: hash,
      bic: input.bic ?? null,
      accountHolder: input.accountHolder,
      signedAt,
      signedVia: input.signedVia,
      sequence: input.sequence,
      consentText: input.consentText ?? null,
      creditorId: settings.creditorId,
      consentIp:
        input.consentIp !== undefined
          ? input.consentIp
          : input.signedVia === 'APP'
            ? (ctx.ipAddress ?? null)
            : null,
      createdById: actorId(ctx.actor),
    },
    select: { id: true, reference: true },
  });

  // Convenience: the member record learns the IBAN if it had none.
  if (!member.ibanHash) {
    await uow.tx.member.update({
      where: { id: member.id },
      data: {
        ibanEncrypted: encrypted,
        ibanHash: hash,
        bic: input.bic ?? null,
        accountHolder: input.accountHolder,
      },
    });
  }

  uow.publish({
    type: 'mandate.signed',
    payload: {
      mandateId: mandate.id,
      memberId: member.id,
      reference,
      signedVia: input.signedVia,
    },
  });
  await recordAudit(uow, ctx, {
    action: 'mandate.signed',
    entityType: 'SepaMandate',
    entityId: mandate.id,
    after: {
      memberId: member.id,
      reference,
      signedVia: input.signedVia,
      iban: '[stored encrypted]',
    },
  });

  await queueEmail(uow, ctx, {
    template: 'mandate.confirmed',
    toEmail: member.email,
    memberId: member.id,
    vars: {
      firstName: member.firstName,
      reference,
      creditorName: settings.creditorName ?? ctx.tenant.name,
      creditorId: settings.creditorId,
      iban: maskIban(input.iban),
      locale: ctx.tenant.locale,
    },
  });
  return mandate;
}

function requireMember(ctx: ServiceContext): string {
  if (ctx.actor.type !== 'MEMBER') throw new ForbiddenError('Sign in to manage your mandate');
  return ctx.actor.memberId;
}

// --- Member self-service ----------------------------------------------------------

export async function getOwnMandate(ctx: ServiceContext): Promise<SelfMandateView> {
  const memberId = requireMember(ctx);
  const settings = await loadBillingSettings(ctx.tenant.id);
  const row = await forTenant(ctx.tenant.id).sepaMandate.findFirst({
    where: { memberId, status: 'ACTIVE' },
    include: { member: { select: memberRefSelect } },
  });
  return {
    mandate: row ? toView(row) : null,
    creditor: {
      name: settings.creditorName ?? ctx.tenant.name,
      creditorId: settings.creditorId,
      ready: !!settings.creditorId,
    },
    consentText: mandateConsentText(
      settings.creditorName ?? ctx.tenant.name,
      settings.creditorId,
      ctx.tenant.locale,
    ),
  };
}

export async function signOwnMandate(
  ctx: ServiceContext,
  input: SignMandateInput,
): Promise<SelfMandateView> {
  const memberId = requireMember(ctx);
  const settings = await loadBillingSettings(ctx.tenant.id);
  const consentText = mandateConsentText(
    settings.creditorName ?? ctx.tenant.name,
    settings.creditorId,
    ctx.tenant.locale,
  );
  await withTenantTransaction(ctx.tenant.id, (uow) =>
    createMandateInTx(uow, ctx, {
      memberId,
      iban: input.iban,
      bic: input.bic,
      accountHolder: input.accountHolder,
      signedAt: new Date(),
      signedVia: 'APP',
      sequence: 'FRST',
      consentText,
    }),
  );
  return getOwnMandate(ctx);
}

export async function revokeOwnMandate(ctx: ServiceContext): Promise<void> {
  const memberId = requireMember(ctx);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const revoked = await revokeActive(uow, ctx, memberId, 'revoked by the member');
    if (!revoked) throw new NotFoundError('Mandate');
  });
}

// --- Board ----------------------------------------------------------------------------

export async function listMandates(
  ctx: ServiceContext,
  query: MandateListQuery,
): Promise<Page<MandateView>> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  const where: Prisma.SepaMandateWhereInput = {};
  if (query.memberId) where.memberId = query.memberId;
  if (query.status) where.status = query.status;
  if (query.sequence) where.sequence = query.sequence;
  const rows = await forTenant(ctx.tenant.id).sepaMandate.findMany({
    where,
    include: { member: { select: memberRefSelect } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return { items: page.map(toView), nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null };
}

/** Paper (or imported) mandate entered by the treasurer. */
export async function createMandate(
  ctx: ServiceContext,
  input: CreateMandateInput,
): Promise<MandateView> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  const created = await withTenantTransaction(ctx.tenant.id, (uow) =>
    createMandateInTx(uow, ctx, {
      memberId: input.memberId,
      iban: input.iban,
      bic: input.bic,
      accountHolder: input.accountHolder,
      signedAt: input.signedAt,
      signedVia: input.signedVia,
      sequence: input.alreadyCollected ? 'RCUR' : 'FRST',
    }),
  );
  const row = await forTenant(ctx.tenant.id).sepaMandate.findUniqueOrThrow({
    where: { id: created.id },
    include: { member: { select: memberRefSelect } },
  });
  return toView(row);
}

export async function revokeMandate(
  ctx: ServiceContext,
  mandateId: string,
  reason?: string | undefined,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_MANAGE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const mandate = await uow.tx.sepaMandate.findUnique({
      where: { id: mandateId },
      select: { id: true, memberId: true, status: true },
    });
    if (!mandate) throw new NotFoundError('Mandate');
    if (mandate.status !== 'ACTIVE') {
      throw new ConflictError('mandate.not_active', 'Mandate is already revoked');
    }
    await revokeActive(uow, ctx, mandate.memberId, reason ?? 'revoked by the board');
  });
}
