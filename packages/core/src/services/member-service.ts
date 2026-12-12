import {
  PERMISSIONS,
  maskIban,
  type CreateMemberNoteInput,
  type MemberAdminCreateInput,
  type MemberAdminEditInput,
  type MemberDetail,
  type MemberListQuery,
  type MemberNoteView,
  type MemberStatusChangeView,
  type MemberSelfEditInput,
  type MemberSignupInput,
  type Page,
  type SignupFormConsent,
} from '@memberadmin/contracts';
import { Prisma, forTenant, withTenantTransaction, type UnitOfWork } from '@memberadmin/database';
import { assertPermission, assertSelfOrPermission, can, isSelf } from '../authz';
import { loadEnv, tenantUrl } from '../config/env';
import { actorId, type ServiceContext } from '../context';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../errors';
import { ports } from '../ports';
import { blindIndex, decryptSecret, encryptSecret } from '../security/crypto';
import { openMembershipCharge, startMembership } from './billing-service';
import { loadBillingSettings } from './billing-settings-service';
import { createInvoiceInTx, onlinePaymentsAvailable, payUrlFor } from './invoice-service';
import {
  allocateSignupPaymentsForMember,
  getApplicationPayment,
  hasPaidSignupPayment,
  newSignupPayToken,
  refundSignupPayments,
  startSignupPayment,
} from './signup-payment-service';
import { createMandateInTx, mandateConsentText } from './mandate-service';
import { decryptIban, encryptIban } from '../finance/iban-store';
import { diffFields, recordAudit } from './audit-service';
import { displayName, refreshSessionCache, requestLoginLink } from './auth-service';
import { compileMemberWhere, simpleParamsToFilter } from './member-filter';
import { loadSavedFilterDefinition } from './saved-filter-service';
import { recordConsent, setConsent } from './consent-service';
import { enforceFieldPolicy, loadFieldPolicy } from './field-policy-service';
import { queueEmail } from './mailer';

const memberSelect = {
  id: true,
  email: true,
  status: true,
  firstName: true,
  namePrefix: true,
  lastName: true,
  preferredName: true,
  pronouns: true,
  phone: true,
  dateOfBirth: true,
  addressLine1: true,
  addressLine2: true,
  postalCode: true,
  city: true,
  country: true,
  studentNumber: true,
  institution: true,
  emergencyContactName: true,
  emergencyContactPhone: true,
  photoConsent: true,
  locale: true,
  joinedAt: true,
  leftAt: true,
  createdAt: true,
  deletedAt: true,
} satisfies Prisma.MemberSelect;

/** What an edit diffs against: the list columns plus the editable extras. */
const editSelect = {
  ...memberSelect,
  bic: true,
  accountHolder: true,
  internalNotes: true,
  unpaidExpiredAt: true,
  expiryExempt: true,
} satisfies Prisma.MemberSelect;

export type MemberRecord = Prisma.MemberGetPayload<{ select: typeof memberSelect }> & {
  displayName: string;
};

const withDisplayName = <T extends Parameters<typeof displayName>[0]>(member: T) => ({
  ...member,
  displayName: displayName(member),
});

/**
 * Public signup.
 *
 * Runs as one transaction so a half-created member (account without
 * application, or without the default role) is not reachable. Whether the
 * member lands in PENDING_APPROVAL or straight in ACTIVE is the association's
 * setting.
 */
export async function signUp(
  ctx: ServiceContext,
  input: MemberSignupInput,
): Promise<{
  memberId: string;
  status: string;
  /** The form asked for payment / a mandate; the client continues with those flows. */
  paymentRequested: boolean;
  mandateRequested: boolean;
  /** Mollie checkout to send the applicant to (iDEAL on sign-up); null when nothing is due now. */
  checkoutUrl: string | null;
  /** Lets the anonymous `/join/submitted` page read and retry that payment. */
  payToken: string | null;
}> {
  // What the association asks for: fields it switched off (or hides at sign-up) are
  // dropped even if a client posts them, required ones must be present.
  input = enforceFieldPolicy(await loadFieldPolicy(ctx.tenant.id), 'signup', input);
  const result = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const existing = await uow.tx.member.findUnique({
      where: { tenantId_email: { tenantId: ctx.tenant.id, email: input.email } },
      select: { id: true, status: true, deletedAt: true },
    });
    // A trashed member still owns the address (unique per tenant); restoring
    // them is a board decision, not something a public form may undo.
    if (existing && (existing.deletedAt || existing.status !== 'PROSPECT')) {
      throw new ConflictError('member.email_taken', 'An account with this email already exists');
    }

    const form = input.formSlug ? await loadActiveForm(uow, input.formSlug) : null;
    const tierId = form ? (form.tierId ?? input.tierId) : input.tierId;
    const customFields = form
      ? await restrictToFormFields(uow, form.customFieldIds, input.customFields ?? {})
      : (input.customFields ?? {});
    const consentAnswers = form ? resolveFormConsents(form.consents, input.consents ?? []) : [];

    const tier = tierId
      ? await uow.tx.membershipTier.findFirst({
          where: {
            id: tierId,
            archivedAt: null,
            // A form is an explicit offer of its tier, even when the tier is hidden from the generic form.
            ...(form?.tierId ? {} : { selfServe: true }),
          },
          select: {
            id: true,
            requiresApproval: true,
            priceCents: true,
            currency: true,
            name: true,
          },
        })
      : null;
    if (tierId && !tier) {
      throw new ValidationError('That membership type is not available', [
        { path: 'tierId', message: 'Unknown or unavailable tier' },
      ]);
    }

    // The mandate section only exists while the association has a creditor ID.
    let mandateInput: MemberSignupInput['mandate'];
    let mandateConsent = '';
    let creditorId: string | null = null;
    if (form?.mandateOnSignup) {
      const settings = await loadBillingSettings(ctx.tenant.id, uow.tx);
      creditorId = settings.creditorId;
      if (creditorId) {
        if (!input.mandate) {
          throw new ValidationError('A direct debit authorisation is required', [
            { path: 'mandate', message: 'Enter your IBAN and accept the authorisation' },
          ]);
        }
        mandateInput = input.mandate;
        mandateConsent = mandateConsentText(
          settings.creditorName ?? ctx.tenant.name,
          creditorId,
          ctx.tenant.locale,
        );
      }
    }

    const needsApproval =
      form?.requiresApproval ?? (ctx.tenant.requiresApproval || (tier?.requiresApproval ?? false));
    const status = needsApproval ? 'PENDING_APPROVAL' : 'ACTIVE';

    const data = {
      tenantId: ctx.tenant.id,
      email: input.email,
      status,
      firstName: input.firstName,
      namePrefix: input.namePrefix ?? null,
      lastName: input.lastName,
      preferredName: input.preferredName ?? null,
      pronouns: input.pronouns ?? null,
      phone: input.phone ?? null,
      dateOfBirth: input.dateOfBirth ?? null,
      addressLine1: input.addressLine1 ?? null,
      addressLine2: input.addressLine2 ?? null,
      postalCode: input.postalCode ?? null,
      city: input.city ?? null,
      country: input.country ?? null,
      studentNumber: input.studentNumber ?? null,
      institution: input.institution ?? null,
      emergencyContactName: input.emergencyContactName ?? null,
      emergencyContactPhone: input.emergencyContactPhone ?? null,
      termsAcceptedAt: new Date(),
      joinedAt: needsApproval ? null : new Date(),
    } satisfies Prisma.MemberUncheckedCreateInput;

    const member = existing
      ? await uow.tx.member.update({ where: { id: existing.id }, data, select: { id: true } })
      : await uow.tx.member.create({ data, select: { id: true } });

    await uow.tx.notificationPreference.upsert({
      where: { memberId: member.id },
      create: { memberId: member.id, tenantId: ctx.tenant.id },
      update: {},
    });

    await recordStatusChange(uow, ctx, {
      memberId: member.id,
      from: existing?.status ?? null,
      to: status,
      reason: form ? `Signed up via form "${form.slug}"` : 'Signed up',
    });
    await applyCustomFields(uow, ctx, member.id, customFields);
    await assignDefaultRole(uow, ctx, member.id);

    for (const answer of consentAnswers) {
      await setConsent(uow, ctx, member.id, {
        purpose: answer.purpose,
        given: answer.given,
        source: 'SIGNUP_FORM',
        sourceRef: form!.id,
        textVersion: answer.textVersion,
        textSnapshot: answer.label,
      });
    }

    // Pay on the form: only when something is due and no mandate will collect it.
    const inlinePayToken =
      (form?.paymentOnSignup ?? false) && !mandateInput && (tier?.priceCents ?? 0) > 0
        ? newSignupPayToken()
        : null;

    const mandateColumns = mandateInput
      ? needsApproval
        ? {
            mandateIbanEncrypted: encryptIban(mandateInput.iban).encrypted,
            mandateIbanHash: encryptIban(mandateInput.iban).hash,
            mandateAccountHolder: mandateInput.accountHolder,
            mandateConsentText: mandateConsent,
            mandateCreditorId: creditorId,
            mandateSignedAt: new Date(),
            mandateConsentIp: ctx.ipAddress ?? null,
          }
        : {}
      : {
          mandateIbanEncrypted: null,
          mandateIbanHash: null,
          mandateAccountHolder: null,
          mandateConsentText: null,
          mandateCreditorId: null,
          mandateSignedAt: null,
          mandateConsentIp: null,
        };
    const application = await uow.tx.membershipApplication.upsert({
      where: { tenantId_memberId: { tenantId: ctx.tenant.id, memberId: member.id } },
      create: {
        tenantId: ctx.tenant.id,
        memberId: member.id,
        requestedTierId: tier?.id ?? null,
        motivation: input.motivation ?? null,
        answers: customFields as Prisma.InputJsonValue,
        decision: needsApproval ? 'PENDING' : 'APPROVED',
        reviewedAt: needsApproval ? null : new Date(),
        paymentRequested: form?.paymentOnSignup ?? false,
        payToken: inlinePayToken,
        ...mandateColumns,
      },
      update: {
        requestedTierId: tier?.id ?? null,
        motivation: input.motivation ?? null,
        decision: needsApproval ? 'PENDING' : 'APPROVED',
        submittedAt: new Date(),
        paymentRequested: form?.paymentOnSignup ?? false,
        payToken: inlinePayToken,
        ...mandateColumns,
      },
    });

    // No approval step: the authorisation becomes the mandate right away.
    let welcome: FirstCharge = { amountDue: null, payUrl: null };
    if (!needsApproval) {
      if (mandateInput) {
        await createMandateInTx(uow, ctx, {
          memberId: member.id,
          iban: mandateInput.iban,
          accountHolder: mandateInput.accountHolder,
          signedAt: new Date(),
          signedVia: 'APP',
          sequence: 'FRST',
          consentText: mandateConsent,
        });
      }
      if (tier) {
        const membership = await startMembership(uow, ctx, member.id, tier.id);
        welcome = await openFirstCharge(uow, ctx, {
          memberId: member.id,
          membershipId: membership.id,
          tierId: tier.id,
          wantsPayLink: (form?.paymentOnSignup ?? false) && !mandateInput,
        });
      }
    }

    uow.publish({
      type: 'member.created',
      payload: {
        memberId: member.id,
        email: input.email,
        status,
        formSlug: form?.slug ?? null,
      },
    });
    if (needsApproval) {
      uow.publish({
        type: 'application.submitted',
        payload: {
          memberId: member.id,
          applicationId: application.id,
          requestedTierId: tier?.id ?? null,
          formSlug: form?.slug ?? null,
        },
      });
    }
    await recordAudit(uow, ctx, {
      action: 'member.signed_up',
      entityType: 'Member',
      entityId: member.id,
      after: { email: input.email, status, formSlug: form?.slug ?? null },
    });

    await queueEmail(uow, ctx, {
      template: needsApproval ? 'member.application-received' : 'member.approved',
      toEmail: input.email,
      memberId: member.id,
      vars: {
        firstName: input.firstName,
        url: tenantUrl(loadEnv(), ctx.tenant, '/dashboard'),
        amountDue: mandateInput ? null : welcome.amountDue,
        payUrl: welcome.payUrl,
      },
    });

    return {
      memberId: member.id,
      status,
      paymentRequested: form?.paymentOnSignup ?? false,
      mandateRequested: !!mandateInput,
      checkoutUrl: null as string | null,
      payToken: inlinePayToken,
    };
  });

  // iDEAL straight from the form. The Mollie call is outside the sign-up
  // transaction; when it fails the applicant retries from the confirmation page.
  if (result.payToken) {
    result.checkoutUrl = await startSignupPayment(
      ctx.tenant,
      result.memberId,
      `status=${result.status}&payment=true${result.mandateRequested ? '&mandate=true' : ''}`,
    );
  }
  return result;
}

const formatMoney = (cents: number, currency: string, locale: string): string =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);

interface FirstCharge {
  amountDue: string | null;
  /** Hosted pay link (iDEAL when Mollie is configured) of the first invoice. */
  payUrl: string | null;
}

/**
 * Opens the first membership charge. With a pay link wanted the charge is
 * wrapped in an invoice (it carries the `pay_token`); otherwise it is the plain
 * charge. Free tiers open nothing.
 */
async function openFirstCharge(
  uow: UnitOfWork,
  ctx: ServiceContext,
  input: { memberId: string; membershipId: string; tierId: string; wantsPayLink: boolean },
): Promise<FirstCharge> {
  const tier = await uow.tx.membershipTier.findUniqueOrThrow({
    where: { id: input.tierId },
    select: { name: true, priceCents: true, currency: true },
  });
  if (tier.priceCents <= 0) return { amountDue: null, payUrl: null };
  const amountDue = formatMoney(tier.priceCents, tier.currency, ctx.tenant.locale);
  if (!input.wantsPayLink) {
    await openMembershipCharge(uow, ctx, input.membershipId);
    return { amountDue, payUrl: null };
  }
  const invoice = await createInvoiceInTx(uow, ctx, {
    memberId: input.memberId,
    membershipId: input.membershipId,
    lines: [{ description: tier.name, unitCents: tier.priceCents }],
    sendEmail: false,
  });
  const row = await uow.tx.invoice.findUniqueOrThrow({
    where: { id: invoice.id },
    select: { payToken: true },
  });
  // The invoice still exists (allocation needs it); only the link is left out when `/pay` would not work.
  const online = await onlinePaymentsAvailable(ctx.tenant);
  return { amountDue, payUrl: online ? payUrlFor(ctx.tenant, row.payToken) : null };
}

// --- Sign-up form helpers -----------------------------------------------------

async function loadActiveForm(uow: UnitOfWork, slug: string) {
  const form = await uow.tx.signupForm.findFirst({
    where: { slug, active: true },
    select: {
      id: true,
      slug: true,
      tierId: true,
      customFieldIds: true,
      consents: true,
      requiresApproval: true,
      paymentOnSignup: true,
      mandateOnSignup: true,
    },
  });
  if (!form) throw new NotFoundError('Sign-up form', 'signup_form_not_found');
  return { ...form, consents: form.consents as unknown as SignupFormConsent[] };
}

/** Only the questions on the form are accepted, and its required ones must be answered. */
async function restrictToFormFields(
  uow: UnitOfWork,
  fieldIds: string[],
  answers: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const fields = await uow.tx.customFieldDefinition.findMany({
    where: { id: { in: fieldIds }, archivedAt: null },
    select: { key: true, label: true, required: true },
  });
  const allowed = new Set(fields.map((f) => f.key));
  const missing = fields.filter((f) => {
    const v = answers[f.key];
    return f.required && (v === undefined || v === null || v === '');
  });
  if (missing.length > 0) {
    throw new ValidationError(
      'Please answer all required questions',
      missing.map((f) => ({ path: `customFields.${f.key}`, message: `${f.label} is required` })),
    );
  }
  return Object.fromEntries(Object.entries(answers).filter(([key]) => allowed.has(key)));
}

/** Every answered purpose must exist on the form; required consents must be given. */
function resolveFormConsents(
  formConsents: SignupFormConsent[],
  answers: Array<{ purpose: string; given: boolean }>,
): Array<{ purpose: string; given: boolean; label: string; textVersion?: string | undefined }> {
  const given = new Map(answers.map((a) => [a.purpose, a.given]));
  for (const purpose of given.keys()) {
    if (!formConsents.some((c) => c.purpose === purpose)) {
      throw new ValidationError('Unknown consent', [
        { path: 'consents', message: `${purpose} is not asked on this form` },
      ]);
    }
  }
  const missing = formConsents.filter((c) => c.required && given.get(c.purpose) !== true);
  if (missing.length > 0) {
    throw new ValidationError(
      'Required consent is missing',
      missing.map((c) => ({ path: 'consents', message: `${c.purpose} must be accepted` })),
    );
  }
  return formConsents.map((c) => ({
    purpose: c.purpose,
    given: given.get(c.purpose) === true,
    label: c.label,
    textVersion: c.textVersion,
  }));
}

/**
 * Cursor-paginated member list with the filters the board actually uses:
 * free-text search, status, group, committee and "who still owes us money".
 */
export async function listMembers(
  ctx: ServiceContext,
  query: MemberListQuery,
): Promise<Page<MemberRecord>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const db = forTenant(ctx.tenant.id);

  // The trash is a separate view: trashed (not anonymised) members only, and
  // only for those who may restore them.
  if (query.trashed) assertPermission(ctx, PERMISSIONS.MEMBERS_DELETE);
  const savedFilter = query.savedFilterId
    ? await loadSavedFilterDefinition(ctx, query.savedFilterId)
    : null;
  // The simple params and the filter language share one compiler, so `?status=`
  // behaves exactly like the same condition inside `filter=` (including `as_of`).
  const where = await compileMemberWhere(ctx.tenant.id, {
    base: query.trashed ? { deletedAt: { not: null }, anonymizedAt: null } : { deletedAt: null },
    filters: [simpleParamsToFilter(query), query.filter, savedFilter],
    asOf: query.as_of,
  });

  const items = await db.member.findMany({
    where,
    select: memberSelect,
    // Tie-break on id: two members can share a surname, and a cursor needs a
    // total order to avoid skipping rows.
    orderBy: [{ [query.sort]: query.direction }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });

  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return {
    items: page.map(withDisplayName),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getMember(ctx: ServiceContext, memberId: string): Promise<MemberDetail> {
  assertSelfOrPermission(ctx, memberId, PERMISSIONS.MEMBERS_READ);
  return loadMemberDetail(ctx, memberId);
}

const detailSelect = {
  ...memberSelect,
  internalNotes: true,
  ibanEncrypted: true,
  bic: true,
  accountHolder: true,
  photoFile: { select: { storageKey: true } },
  roles: { select: { roleId: true } },
  groupMemberships: {
    select: {
      startedAt: true,
      endedAt: true,
      group: { select: { id: true, name: true, kind: true } },
    },
    orderBy: { startedAt: 'desc' },
  },
  committeeMemberships: {
    select: {
      role: true,
      startedAt: true,
      endedAt: true,
      committee: { select: { id: true, name: true } },
    },
    orderBy: { startedAt: 'desc' },
  },
  memberships: {
    select: {
      id: true,
      tierId: true,
      status: true,
      startsAt: true,
      endsAt: true,
      currentPeriodStart: true,
      currentPeriodEnd: true,
      tier: { select: { name: true } },
    },
    orderBy: { startsAt: 'desc' },
  },
  customFieldValues: {
    select: { value: true, field: { select: { key: true, archivedAt: true } } },
  },
  application: {
    select: {
      id: true,
      motivation: true,
      requestedTierId: true,
      decision: true,
      decisionReason: true,
      submittedAt: true,
      reviewedAt: true,
      mandateIbanEncrypted: true,
      mandateAccountHolder: true,
      mandateCreditorId: true,
      mandateSignedAt: true,
      paymentRequested: true,
    },
  },
} satisfies Prisma.MemberSelect;

/** Authorisation is the caller's job; this only shapes what each viewer may see. */
async function loadMemberDetail(
  ctx: ServiceContext,
  memberId: string,
  tx?: UnitOfWork['tx'],
): Promise<MemberDetail> {
  // The trash view links to the record (banner + restore), so anyone who may trash or
  // restore members can also open a trashed one; everyone else gets a 404.
  const includeTrashed = can(ctx.actor, PERMISSIONS.MEMBERS_DELETE);
  const args = {
    where: { id: memberId, ...(includeTrashed ? {} : { deletedAt: null }) },
    select: detailSelect,
  } as const;
  const member = await (tx
    ? tx.member.findFirst(args)
    : forTenant(ctx.tenant.id).member.findFirst(args));
  if (!member) throw new NotFoundError('Member');

  const self = isSelf(ctx.actor, memberId);
  const board = can(ctx.actor, PERMISSIONS.MEMBERS_WRITE);
  const canSeeIban = self || board || can(ctx.actor, PERMISSIONS.PAYMENTS_MANAGE);

  const iban = member.ibanEncrypted
    ? decryptSecret(Buffer.from(member.ibanEncrypted), loadEnv().ENCRYPTION_KEY)
    : null;

  const now = new Date();
  const isCurrent = (g: { startedAt: Date; endedAt: Date | null }) =>
    g.startedAt <= now && (!g.endedAt || g.endedAt > now);

  const {
    ibanEncrypted: _iban,
    photoFile,
    roles,
    groupMemberships,
    committeeMemberships,
    memberships,
    customFieldValues,
    internalNotes,
    application,
    ...base
  } = member;

  const applicationPayment =
    application && (board || can(ctx.actor, PERMISSIONS.MEMBERS_APPROVE))
      ? await getApplicationPayment(
          tx ?? forTenant(ctx.tenant.id),
          application.id,
          memberId,
          application.decision,
        )
      : null;

  return {
    ...base,
    displayName: displayName(member),
    photoUrl: photoFile ? ports.storage().publicUrl(photoFile.storageKey) : null,
    iban: canSeeIban ? iban : null,
    ibanMasked: iban ? maskIban(iban) : null,
    internalNotes: board ? internalNotes : null,
    roleIds: self || board ? roles.map((r) => r.roleId) : [],
    groupIds: groupMemberships.filter(isCurrent).map((g) => g.group.id),
    groups: groupMemberships.map((g) => ({
      groupId: g.group.id,
      name: g.group.name,
      kind: g.group.kind,
      startedAt: g.startedAt,
      endedAt: g.endedAt,
    })),
    committees: committeeMemberships.map((c) => ({
      committeeId: c.committee.id,
      name: c.committee.name,
      role: c.role,
      startedAt: c.startedAt,
      endedAt: c.endedAt,
    })),
    memberships: memberships.map((m) => ({
      id: m.id,
      tierId: m.tierId,
      tierName: m.tier.name,
      status: m.status,
      startsAt: m.startsAt,
      endsAt: m.endsAt,
      currentPeriodStart: m.currentPeriodStart,
      currentPeriodEnd: m.currentPeriodEnd,
    })),
    customFields: Object.fromEntries(
      customFieldValues.filter((v) => !v.field.archivedAt).map((v) => [v.field.key, v.value]),
    ),
    application:
      application && (self || board || can(ctx.actor, PERMISSIONS.MEMBERS_APPROVE))
        ? (({
            mandateIbanEncrypted,
            mandateAccountHolder,
            mandateCreditorId,
            mandateSignedAt,
            ...rest
          }) => ({
            ...rest,
            mandate: mandateSignedAt
              ? {
                  signedAt: mandateSignedAt,
                  // Dropped once the application is decided.
                  ibanMasked: mandateIbanEncrypted
                    ? maskIban(decryptIban(mandateIbanEncrypted))
                    : null,
                  accountHolder: mandateAccountHolder,
                  creditorId: mandateCreditorId,
                }
              : null,
            payment: applicationPayment
              ? {
                  status: applicationPayment.status,
                  amountCents: applicationPayment.amountCents,
                  currency: applicationPayment.currency,
                  paidAt: applicationPayment.paidAt,
                  refundNeeded: applicationPayment.refundNeeded,
                  refundStatus: applicationPayment.refundStatus,
                }
              : null,
          }))(application)
        : null,
  } as MemberDetail;
}

/** Self-service profile edit. The schema is the authorization boundary. */
export async function updateOwnProfile(
  ctx: ServiceContext,
  memberId: string,
  input: MemberSelfEditInput,
): Promise<MemberDetail> {
  assertSelfOrPermission(ctx, memberId, PERMISSIONS.MEMBERS_WRITE);
  const policy = await loadFieldPolicy(ctx.tenant.id);
  const { customFields, iban, ...rawFields } = input;
  const ibanData = ibanColumns(iban);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.member.findFirst({
      where: { id: memberId, deletedAt: null },
      select: editSelect,
    });
    if (!before) throw new NotFoundError('Member');
    const fields = enforceFieldPolicy(policy, 'edit', rawFields, before);

    await uow.tx.member.update({
      where: { id: memberId },
      data: { ...fields, ...ibanData },
    });
    if (customFields) await applyCustomFields(uow, ctx, memberId, customFields);
    // Photo consent is a consent record too; keep the history in step.
    if (fields.photoConsent !== undefined && fields.photoConsent !== before.photoConsent) {
      await recordConsent(uow, ctx, memberId, {
        purpose: 'PHOTO',
        given: fields.photoConsent,
        source: 'PROFILE',
      });
    }
    if (fields.locale !== undefined && fields.locale !== before.locale) {
      uow.afterCommit(() => refreshSessionCache(ctx, memberId));
    }

    const changes = withIbanMarker(diffFields(before, fields), iban);
    if (changes) {
      uow.publish({
        type: 'member.updated',
        payload: { memberId, fields: Object.keys(changes.after) },
      });
      await recordAudit(uow, ctx, {
        action: 'member.updated',
        entityType: 'Member',
        entityId: memberId,
        before: changes.before,
        after: changes.after,
      });
    }
    return loadMemberDetail(ctx, memberId, uow.tx);
  });
}

/** Board edit: everything above plus status, notes, groups and roles. */
export async function updateMemberAsBoard(
  ctx: ServiceContext,
  memberId: string,
  input: MemberAdminEditInput,
): Promise<MemberDetail> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  const policy = await loadFieldPolicy(ctx.tenant.id);
  const { customFields, groupIds, roleIds, iban, statusReason, statusEffectiveAt, ...rawFields } =
    input;
  const ibanData = ibanColumns(iban);

  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const before = await uow.tx.member.findFirst({
      where: { id: memberId, deletedAt: null },
      select: editSelect,
    });
    if (!before) throw new NotFoundError('Member');
    const fields = enforceFieldPolicy(policy, 'edit', rawFields, before);

    if (fields.status && fields.status !== before.status) {
      assertStatusTransition(before.status, fields.status);
    }

    await uow.tx.member.update({
      where: { id: memberId },
      data: {
        ...fields,
        ...ibanData,
        ...(fields.status === 'ALUMNUS' && !before.leftAt ? { leftAt: new Date() } : {}),
      },
    });
    if (fields.status && fields.status !== before.status) {
      await recordStatusChange(uow, ctx, {
        memberId,
        from: before.status,
        to: fields.status,
        reason: statusReason ?? null,
        effectiveAt: statusEffectiveAt,
      });
      // The board overrides an automatic deactivation: the membership comes back too.
      if (before.unpaidExpiredAt && before.status === 'INACTIVE' && fields.status === 'ACTIVE') {
        await uow.tx.membership.updateMany({
          where: { memberId, status: 'EXPIRED' },
          data: { status: 'ACTIVE' },
        });
      }
    }

    if (customFields) await applyCustomFields(uow, ctx, memberId, customFields);
    if (groupIds) await replaceGroups(uow, ctx, memberId, groupIds);
    if (roleIds) {
      assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);
      await replaceRoles(uow, ctx, memberId, roleIds);
    }

    const changes = withIbanMarker(diffFields(before, fields), iban);
    if (changes) {
      uow.publish({
        type: 'member.updated',
        payload: { memberId, fields: Object.keys(changes.after) },
      });
      await recordAudit(uow, ctx, {
        action: 'member.updated_by_board',
        entityType: 'Member',
        entityId: memberId,
        before: changes.before,
        after: changes.after,
      });
    }
    return loadMemberDetail(ctx, memberId, uow.tx);
  });
}

/** Board decision on a pending application. */
export async function decideApplication(
  ctx: ServiceContext,
  memberId: string,
  input: {
    decision: 'APPROVED' | 'REJECTED';
    reason?: string | undefined;
    tierId?: string | undefined;
  },
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_APPROVE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findFirst({
      where: { id: memberId, deletedAt: null },
      select: {
        id: true,
        email: true,
        firstName: true,
        status: true,
        application: {
          select: {
            id: true,
            requestedTierId: true,
            decision: true,
            paymentRequested: true,
            mandateIbanEncrypted: true,
            mandateAccountHolder: true,
            mandateConsentText: true,
            mandateConsentIp: true,
            mandateSignedAt: true,
          },
        },
      },
    });
    if (!member) throw new NotFoundError('Member');
    if (member.status !== 'PENDING_APPROVAL') {
      throw new ConflictError('member.not_pending', 'This member is not awaiting approval');
    }

    const approved = input.decision === 'APPROVED';
    await uow.tx.member.update({
      where: { id: memberId },
      data: {
        status: approved ? 'ACTIVE' : 'REJECTED',
        joinedAt: approved ? new Date() : null,
      },
    });
    await recordStatusChange(uow, ctx, {
      memberId,
      from: member.status,
      to: approved ? 'ACTIVE' : 'REJECTED',
      reason: input.reason ?? null,
    });

    if (member.application) {
      await uow.tx.membershipApplication.update({
        where: { id: member.application.id },
        data: {
          decision: input.decision,
          decisionReason: input.reason ?? null,
          reviewedById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
          reviewedAt: new Date(),
          // The IBAN is only kept inside the mandate (approval) or not at all (rejection).
          mandateIbanEncrypted: null,
          mandateIbanHash: null,
          ...(approved ? {} : { mandateAccountHolder: null, mandateConsentText: null }),
        },
      });
    }

    const app = member.application;
    let hasMandate = false;
    if (approved && app?.mandateIbanEncrypted && app.mandateSignedAt) {
      await createMandateInTx(uow, ctx, {
        memberId,
        iban: decryptIban(app.mandateIbanEncrypted),
        accountHolder: app.mandateAccountHolder ?? member.firstName,
        signedAt: app.mandateSignedAt,
        signedVia: 'APP',
        sequence: 'FRST',
        consentText: app.mandateConsentText ?? undefined,
        consentIp: app.mandateConsentIp,
      });
      hasMandate = true;
    }

    const tierId = input.tierId ?? member.application?.requestedTierId ?? null;
    let welcome: FirstCharge = { amountDue: null, payUrl: null };
    let alreadyPaid = false;
    if (approved && tierId) {
      alreadyPaid = await hasPaidSignupPayment(uow, memberId);
      const membership = await startMembership(uow, ctx, memberId, tierId);
      welcome = await openFirstCharge(uow, ctx, {
        memberId,
        membershipId: membership.id,
        tierId,
        // Paid on the form: the invoice is only the vehicle for allocating that money.
        wantsPayLink: ((app?.paymentRequested ?? false) && !hasMandate) || alreadyPaid,
      });
      if (alreadyPaid) {
        await allocateSignupPaymentsForMember(uow, memberId);
        welcome = { amountDue: null, payUrl: null };
      }
    }

    uow.publish({
      type: approved ? 'member.approved' : 'member.rejected',
      payload: { memberId, tierId },
    });
    await recordAudit(uow, ctx, {
      action: approved ? 'member.approved' : 'member.rejected',
      entityType: 'Member',
      entityId: memberId,
      after: { decision: input.decision, reason: input.reason ?? null },
    });

    await queueEmail(uow, ctx, {
      template: approved ? 'member.approved' : 'member.rejected',
      toEmail: member.email,
      memberId,
      vars: {
        firstName: member.firstName,
        url: tenantUrl(loadEnv(), ctx.tenant, '/dashboard'),
        amountDue: approved && !hasMandate ? welcome.amountDue : null,
        payUrl: approved ? welcome.payUrl : null,
        reason: approved ? null : (input.reason ?? null),
      },
    });
  });

  // Rejected after paying on the form: give the money back (flagged for the board if that fails).
  if (input.decision === 'REJECTED') {
    await refundSignupPayments(ctx, memberId, input.reason ?? 'Application was rejected');
  }
}

/**
 * Spam clean-up of the approval queue. Unlike `decideApplication` no email goes
 * out (it would only bounce or reach a stranger whose address was abused).
 * REJECT keeps the person as REJECTED; DELETE also moves them to the trash
 * (needs `members:delete`). Ids that are no longer pending are skipped.
 */
export async function dismissApplications(
  ctx: ServiceContext,
  input: { ids: string[]; action: 'REJECT' | 'DELETE' },
): Promise<{ dismissed: number; skipped: number }> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_APPROVE);
  if (input.action === 'DELETE') assertPermission(ctx, PERMISSIONS.MEMBERS_DELETE);
  const ids = [...new Set(input.ids)];
  const done: string[] = [];

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const members = await uow.tx.member.findMany({
      where: { id: { in: ids }, deletedAt: null, status: 'PENDING_APPROVAL' },
      select: { id: true, application: { select: { id: true } } },
    });
    for (const member of members) {
      await uow.tx.member.update({
        where: { id: member.id },
        data: { status: 'REJECTED', joinedAt: null },
      });
      await recordStatusChange(uow, ctx, {
        memberId: member.id,
        from: 'PENDING_APPROVAL',
        to: 'REJECTED',
        reason: 'Dismissed as spam',
      });
      if (member.application) {
        await uow.tx.membershipApplication.update({
          where: { id: member.application.id },
          data: {
            decision: 'REJECTED',
            decisionReason: 'Spam',
            reviewedById: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
            reviewedAt: new Date(),
            mandateIbanEncrypted: null,
            mandateIbanHash: null,
            mandateAccountHolder: null,
            mandateConsentText: null,
          },
        });
      }
      await recordAudit(uow, ctx, {
        action: 'member.rejected',
        entityType: 'Member',
        entityId: member.id,
        after: { decision: 'REJECTED', reason: 'Spam', silent: true },
      });
      if (input.action === 'DELETE') await trashMemberInTx(uow, ctx, member.id, 'Spam application');
      done.push(member.id);
    }
  });

  for (const id of done) await refundSignupPayments(ctx, id, 'Application was rejected');
  return { dismissed: done.length, skipped: ids.length - done.length };
}

/**
 * GDPR erasure. Financial records must be retained for the statutory period, so
 * the row survives with its personal fields blanked rather than being deleted.
 */
export async function anonymiseMember(ctx: ServiceContext, memberId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_DELETE);

  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findFirst({
      // Trashed members may be erased too: that is what the trash is for.
      where: { id: memberId, anonymizedAt: null },
      select: { id: true, status: true },
    });
    if (!member) throw new NotFoundError('Member');

    await uow.tx.member.update({
      where: { id: memberId },
      data: {
        email: `anonymised+${memberId}@invalid`,
        firstName: 'Verwijderd',
        namePrefix: null,
        lastName: 'lid',
        preferredName: null,
        pronouns: null,
        phone: null,
        dateOfBirth: null,
        addressLine1: null,
        addressLine2: null,
        postalCode: null,
        city: null,
        studentNumber: null,
        institution: null,
        photoFileId: null,
        internalNotes: null,
        ibanEncrypted: null,
        ibanHash: null,
        bic: null,
        accountHolder: null,
        emergencyContactName: null,
        emergencyContactPhone: null,
        status: 'ALUMNUS',
        deletedAt: new Date(),
        anonymizedAt: new Date(),
      },
    });
    await uow.tx.session.updateMany({ where: { memberId }, data: { revokedAt: new Date() } });
    // An erased member must never be collected from: the mandate record stays (retention), inactive.
    await uow.tx.sepaMandate.updateMany({
      where: { memberId, status: 'ACTIVE' },
      data: { status: 'REVOKED', revokedAt: new Date(), revokedReason: 'Member erased' },
    });
    await uow.tx.memberCredential.deleteMany({ where: { memberId } });
    await uow.tx.customFieldValue.deleteMany({ where: { memberId } });
    await uow.tx.memberNote.deleteMany({ where: { memberId } });
    if (member.status !== 'ALUMNUS') {
      await recordStatusChange(uow, ctx, {
        memberId,
        from: member.status,
        to: 'ALUMNUS',
        reason: 'Anonymised',
      });
    }

    uow.publish({ type: 'member.deleted', payload: { memberId } });
    await recordAudit(uow, ctx, {
      action: 'member.anonymised',
      entityType: 'Member',
      entityId: memberId,
    });
  });
}

// --- helpers ----------------------------------------------------------------

/**
 * Status is a small state machine. Enforcing it here stops a stray PATCH from
 * turning a rejected applicant into an active member without a board decision.
 */
export const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  PROSPECT: ['PENDING_APPROVAL', 'ACTIVE', 'BLOCKED'],
  PENDING_APPROVAL: ['ACTIVE', 'REJECTED', 'BLOCKED'],
  ACTIVE: ['INACTIVE', 'ALUMNUS', 'BLOCKED'],
  INACTIVE: ['ACTIVE', 'ALUMNUS', 'BLOCKED'],
  ALUMNUS: ['ACTIVE', 'BLOCKED'],
  REJECTED: ['PENDING_APPROVAL', 'PROSPECT'],
  BLOCKED: ['ACTIVE', 'INACTIVE', 'ALUMNUS'],
};

export function assertStatusTransition(from: string, to: string): void {
  if (!ALLOWED_TRANSITIONS[from]?.includes(to)) {
    throw new ConflictError('member.invalid_status_transition', `Cannot go from ${from} to ${to}`);
  }
}

export async function assignDefaultRole(
  uow: UnitOfWork,
  ctx: ServiceContext,
  memberId: string,
): Promise<void> {
  const role = await uow.tx.role.findFirst({
    where: { isDefault: true },
    select: { id: true },
  });
  if (!role) return;
  await uow.tx.memberRole.upsert({
    where: { tenantId_memberId_roleId: { tenantId: ctx.tenant.id, memberId, roleId: role.id } },
    create: { tenantId: ctx.tenant.id, memberId, roleId: role.id },
    update: {},
  });
}

export async function applyCustomFields(
  uow: UnitOfWork,
  ctx: ServiceContext,
  memberId: string,
  values: Record<string, unknown>,
): Promise<void> {
  const entries = Object.entries(values);
  if (entries.length === 0) return;

  const definitions = await uow.tx.customFieldDefinition.findMany({
    where: { key: { in: entries.map(([key]) => key) }, archivedAt: null },
    select: { id: true, key: true, type: true, options: true, required: true },
  });
  const byKey = new Map(definitions.map((definition) => [definition.key, definition]));

  for (const [key, value] of entries) {
    const definition = byKey.get(key);
    if (!definition) continue;
    assertCustomFieldValue(definition, value);
    await uow.tx.customFieldValue.upsert({
      where: {
        tenantId_fieldId_memberId: { tenantId: ctx.tenant.id, fieldId: definition.id, memberId },
      },
      create: {
        tenantId: ctx.tenant.id,
        fieldId: definition.id,
        memberId,
        value: value as Prisma.InputJsonValue,
      },
      update: { value: value as Prisma.InputJsonValue },
    });
  }
}

function assertCustomFieldValue(
  definition: { key: string; type: string; options: string[] },
  value: unknown,
): void {
  const fail = (message: string) => {
    throw new ValidationError(message, [{ path: `customFields.${definition.key}`, message }]);
  };
  switch (definition.type) {
    case 'NUMBER':
      if (typeof value !== 'number') fail('Must be a number');
      break;
    case 'BOOLEAN':
      if (typeof value !== 'boolean') fail('Must be true or false');
      break;
    case 'SELECT':
      if (typeof value !== 'string' || !definition.options.includes(value))
        fail('Not a valid choice');
      break;
    case 'MULTI_SELECT':
      if (!Array.isArray(value) || value.some((v) => !definition.options.includes(String(v)))) {
        fail('Contains an invalid choice');
      }
      break;
    default:
      if (typeof value !== 'string') fail('Must be text');
  }
}

/**
 * Makes `groupIds` the member's current groups. Groups that drop off are ended
 * rather than deleted, so "was in the committee pool in 2024" survives.
 */
export async function replaceGroups(
  uow: UnitOfWork,
  ctx: ServiceContext,
  memberId: string,
  groupIds: string[],
): Promise<void> {
  const now = new Date();
  await uow.tx.memberGroupMembership.updateMany({
    where: {
      memberId,
      ...(groupIds.length > 0 ? { groupId: { notIn: groupIds } } : {}),
      OR: [{ endedAt: null }, { endedAt: { gt: now } }],
    },
    data: { endedAt: now },
  });
  for (const groupId of groupIds) {
    const existing = await uow.tx.memberGroupMembership.findUnique({
      where: { tenantId_groupId_memberId: { tenantId: ctx.tenant.id, groupId, memberId } },
      select: { startedAt: true, endedAt: true },
    });
    if (!existing) {
      await uow.tx.memberGroupMembership.create({
        data: {
          tenantId: ctx.tenant.id,
          groupId,
          memberId,
          addedBy: actorId(ctx.actor),
        },
      });
    } else if (existing.endedAt && existing.endedAt <= now) {
      await uow.tx.memberGroupMembership.update({
        where: { tenantId_groupId_memberId: { tenantId: ctx.tenant.id, groupId, memberId } },
        data: { startedAt: now, endedAt: null },
      });
    }
  }
}

async function replaceRoles(
  uow: UnitOfWork,
  ctx: ServiceContext,
  memberId: string,
  roleIds: string[],
): Promise<void> {
  const before = await uow.tx.memberRole.findMany({
    where: { memberId },
    select: { roleId: true },
  });
  await uow.tx.memberRole.deleteMany({
    where: { memberId, ...(roleIds.length > 0 ? { roleId: { notIn: roleIds } } : {}) },
  });
  for (const roleId of roleIds) {
    await uow.tx.memberRole.upsert({
      where: { tenantId_memberId_roleId: { tenantId: ctx.tenant.id, memberId, roleId } },
      create: { tenantId: ctx.tenant.id, memberId, roleId },
      update: {},
    });
  }
  await recordAudit(uow, ctx, {
    action: 'member.roles_changed',
    entityType: 'Member',
    entityId: memberId,
    before: { roleIds: before.map((r) => r.roleId) },
    after: { roleIds },
  });
}

/**
 * Moves a member to a new status and records it in the history with the date it
 * took effect. Shared by bulk actions, resignations and the importer.
 * `enforceTransition` keeps the state machine for normal edits; the importer
 * sets it to false because a migration states facts, not requests.
 */
export async function applyStatusChange(
  uow: UnitOfWork,
  ctx: ServiceContext,
  member: { id: string; status: string; leftAt: Date | null; joinedAt: Date | null },
  to: string,
  options: {
    reason?: string | null | undefined;
    effectiveAt?: Date | undefined;
    enforceTransition?: boolean;
  } = {},
): Promise<void> {
  if (options.enforceTransition !== false) assertStatusTransition(member.status, to);
  const effectiveAt = options.effectiveAt ?? new Date();
  await uow.tx.member.update({
    where: { id: member.id },
    data: {
      status: to as never,
      ...(to === 'ALUMNUS' && !member.leftAt ? { leftAt: effectiveAt } : {}),
      ...(to === 'ACTIVE' && !member.joinedAt ? { joinedAt: effectiveAt } : {}),
    },
  });
  await recordStatusChange(uow, ctx, {
    memberId: member.id,
    from: member.status,
    to,
    reason: options.reason ?? null,
    effectiveAt: options.effectiveAt,
  });
  uow.publish({ type: 'member.updated', payload: { memberId: member.id, fields: ['status'] } });
}

/** Starts (or restarts) a group membership without touching the member's other groups. */
export async function addMemberToGroup(
  uow: UnitOfWork,
  ctx: ServiceContext,
  memberId: string,
  groupId: string,
  startedAt: Date = new Date(),
): Promise<'added' | 'already_member'> {
  const key = { tenantId_groupId_memberId: { tenantId: ctx.tenant.id, groupId, memberId } };
  const existing = await uow.tx.memberGroupMembership.findUnique({
    where: key,
    select: { endedAt: true },
  });
  const now = new Date();
  if (!existing) {
    await uow.tx.memberGroupMembership.create({
      data: { tenantId: ctx.tenant.id, groupId, memberId, startedAt, addedBy: actorId(ctx.actor) },
    });
    return 'added';
  }
  if (existing.endedAt && existing.endedAt <= now) {
    await uow.tx.memberGroupMembership.update({ where: key, data: { startedAt, endedAt: null } });
    return 'added';
  }
  return 'already_member';
}

/** Ends the member's current membership of a group; history is kept. */
export async function endMemberGroupMembership(
  uow: UnitOfWork,
  tenantId: string,
  memberId: string,
  groupId: string,
): Promise<'removed' | 'not_member'> {
  const now = new Date();
  const result = await uow.tx.memberGroupMembership.updateMany({
    where: { tenantId, memberId, groupId, OR: [{ endedAt: null }, { endedAt: { gt: now } }] },
    data: { endedAt: now },
  });
  return result.count > 0 ? 'removed' : 'not_member';
}

// --- Status history ---------------------------------------------------------

/** Appends to the status history. Call inside the transaction that changes the status. */
export async function recordStatusChange(
  uow: UnitOfWork,
  ctx: ServiceContext,
  input: {
    memberId: string;
    from: string | null;
    to: string;
    reason?: string | null | undefined;
    effectiveAt?: Date | undefined;
  },
): Promise<void> {
  await uow.tx.memberStatusChange.create({
    data: {
      tenantId: ctx.tenant.id,
      memberId: input.memberId,
      fromStatus: input.from as never,
      toStatus: input.to as never,
      effectiveAt: input.effectiveAt ?? new Date(),
      changedBy: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
      changedByLabel: ctx.actor.label,
      reason: input.reason ?? null,
    },
  });
  // Any status change ends the "deactivated for unpaid dues" mark; the expiry
  // job sets it again right after it makes its own change.
  await uow.tx.member.updateMany({
    where: { id: input.memberId, unpaidExpiredAt: { not: null } },
    data: { unpaidExpiredAt: null },
  });
}

/** Newest first, by the date the change took effect. */
export async function listStatusHistory(
  ctx: ServiceContext,
  memberId: string,
): Promise<MemberStatusChangeView[]> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const db = forTenant(ctx.tenant.id);
  const member = await db.member.findFirst({ where: { id: memberId }, select: { id: true } });
  if (!member) throw new NotFoundError('Member');
  return db.memberStatusChange.findMany({
    where: { memberId },
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      effectiveAt: true,
      changedBy: true,
      changedByLabel: true,
      reason: true,
    },
    orderBy: [{ effectiveAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
  });
}

// --- Notes log --------------------------------------------------------------

const noteSelect = { id: true, authorId: true, authorLabel: true, body: true, createdAt: true };

export async function listNotes(ctx: ServiceContext, memberId: string): Promise<MemberNoteView[]> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  const db = forTenant(ctx.tenant.id);
  const member = await db.member.findFirst({ where: { id: memberId }, select: { id: true } });
  if (!member) throw new NotFoundError('Member');
  return db.memberNote.findMany({
    where: { memberId },
    select: noteSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
}

export async function addNote(
  ctx: ServiceContext,
  memberId: string,
  input: CreateMemberNoteInput,
): Promise<MemberNoteView> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  return withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findFirst({
      where: { id: memberId, deletedAt: null },
      select: { id: true },
    });
    if (!member) throw new NotFoundError('Member');
    const note = await uow.tx.memberNote.create({
      data: {
        tenantId: ctx.tenant.id,
        memberId,
        authorId: ctx.actor.type === 'MEMBER' ? ctx.actor.memberId : null,
        authorLabel: ctx.actor.label,
        body: input.body,
      },
      select: noteSelect,
    });
    // The body stays out of the audit trail: it is free text about a person.
    await recordAudit(uow, ctx, {
      action: 'member.note_added',
      entityType: 'Member',
      entityId: memberId,
      after: { noteId: note.id },
    });
    return note;
  });
}

/** Authors can retract their own notes; nobody else's. */
export async function deleteNote(
  ctx: ServiceContext,
  memberId: string,
  noteId: string,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const note = await uow.tx.memberNote.findFirst({
      where: { id: noteId, memberId },
      select: { id: true, authorId: true },
    });
    if (!note) throw new NotFoundError('Note');
    if (!note.authorId || !isSelf(ctx.actor, note.authorId)) {
      throw new ForbiddenError('You can only delete your own notes', 'note.not_author');
    }
    await uow.tx.memberNote.delete({ where: { id: noteId } });
    await recordAudit(uow, ctx, {
      action: 'member.note_deleted',
      entityType: 'Member',
      entityId: memberId,
      before: { noteId },
    });
  });
}

// --- Admin creation ---------------------------------------------------------

/**
 * Board adds a member by hand (also the building block for the importer).
 * The board's say-so replaces the application flow, so the status is taken as
 * given. Starting a tier needs `memberships:manage`, assigning roles
 * `roles:manage`, exactly as when editing.
 */
export async function createMemberAsBoard(
  ctx: ServiceContext,
  input: MemberAdminCreateInput,
): Promise<MemberDetail> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  const { customFields, groupIds, roleIds, tierId, sendInvite, iban, statusReason, ...rawFields } =
    input;
  const fields = enforceFieldPolicy(await loadFieldPolicy(ctx.tenant.id), 'create', rawFields);
  if (roleIds) assertPermission(ctx, PERMISSIONS.ROLES_MANAGE);
  if (tierId) assertPermission(ctx, PERMISSIONS.MEMBERSHIPS_MANAGE);

  const memberId = await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const existing = await uow.tx.member.findUnique({
      where: { tenantId_email: { tenantId: ctx.tenant.id, email: input.email } },
      select: { id: true, deletedAt: true },
    });
    if (existing) {
      throw new ConflictError(
        existing.deletedAt ? 'member.email_trashed' : 'member.email_taken',
        existing.deletedAt
          ? 'A member with this email is in the trash; restore them instead'
          : 'A member with this email already exists',
      );
    }

    const active = ['ACTIVE', 'INACTIVE', 'ALUMNUS'].includes(fields.status);
    const member = await uow.tx.member.create({
      data: {
        ...fields,
        ...ibanColumns(iban),
        tenantId: ctx.tenant.id,
        joinedAt: fields.joinedAt ?? (active ? new Date() : null),
        termsAcceptedAt: null,
      },
      select: { id: true },
    });

    await uow.tx.notificationPreference.create({
      data: { memberId: member.id, tenantId: ctx.tenant.id },
    });
    await recordStatusChange(uow, ctx, {
      memberId: member.id,
      from: null,
      to: fields.status,
      reason: statusReason ?? 'Created by board',
    });
    if (customFields) await applyCustomFields(uow, ctx, member.id, customFields);
    if (groupIds) await replaceGroups(uow, ctx, member.id, groupIds);
    if (roleIds) await replaceRoles(uow, ctx, member.id, roleIds);
    else await assignDefaultRole(uow, ctx, member.id);
    if (tierId) {
      const membership = await startMembership(uow, ctx, member.id, tierId);
      await openMembershipCharge(uow, ctx, membership.id);
    }

    uow.publish({
      type: 'member.created',
      payload: { memberId: member.id, email: input.email, status: fields.status },
    });
    await recordAudit(uow, ctx, {
      action: 'member.created_by_board',
      entityType: 'Member',
      entityId: member.id,
      after: { email: input.email, status: fields.status, tierId: tierId ?? null },
    });
    return member.id;
  });

  if (sendInvite) await requestLoginLink(ctx, { email: input.email });
  return loadMemberDetail(ctx, memberId);
}

// --- Trash ------------------------------------------------------------------

/**
 * Soft delete. Reversible, unlike `anonymiseMember`: the row and its data stay
 * (the email address remains reserved) but the member disappears from every
 * listing and can no longer sign in.
 */
export async function trashMember(
  ctx: ServiceContext,
  memberId: string,
  reason?: string,
): Promise<void> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_DELETE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findFirst({
      where: { id: memberId, deletedAt: null },
      select: { id: true },
    });
    if (!member) throw new NotFoundError('Member');
    await trashMemberInTx(uow, ctx, memberId, reason);
  });
}

/** Caller has checked `members:delete` and that the member exists. */
export async function trashMemberInTx(
  uow: UnitOfWork,
  ctx: ServiceContext,
  memberId: string,
  reason?: string,
): Promise<void> {
  await uow.tx.member.update({ where: { id: memberId }, data: { deletedAt: new Date() } });
  await uow.tx.session.updateMany({
    where: { memberId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  uow.publish({ type: 'member.trashed', payload: { memberId } });
  await recordAudit(uow, ctx, {
    action: 'member.trashed',
    entityType: 'Member',
    entityId: memberId,
    after: { reason: reason ?? null },
  });
}

/** Brings a trashed member back. Anonymised members cannot be restored: the data is gone. */
export async function restoreMember(ctx: ServiceContext, memberId: string): Promise<void> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_DELETE);
  await withTenantTransaction(ctx.tenant.id, async (uow) => {
    const member = await uow.tx.member.findFirst({
      where: { id: memberId, deletedAt: { not: null } },
      select: { id: true, anonymizedAt: true },
    });
    if (!member) throw new NotFoundError('Member');
    if (member.anonymizedAt) {
      throw new ConflictError('member.anonymised', 'Anonymised members cannot be restored');
    }

    await uow.tx.member.update({ where: { id: memberId }, data: { deletedAt: null } });
    uow.publish({ type: 'member.restored', payload: { memberId } });
    await recordAudit(uow, ctx, {
      action: 'member.restored',
      entityType: 'Member',
      entityId: memberId,
    });
  });
}

// --- IBAN storage -----------------------------------------------------------

/**
 * Column values for an IBAN edit. `undefined` leaves the columns alone, `null`
 * clears them. Stored encrypted plus a keyed hash for statement matching.
 */
export function ibanColumns(
  iban: string | null | undefined,
  key?: string,
): { ibanEncrypted?: Uint8Array<ArrayBuffer> | null; ibanHash?: string | null } {
  if (iban === undefined) return {};
  if (iban === null) return { ibanEncrypted: null, ibanHash: null };
  const encryptionKey = key ?? loadEnv().ENCRYPTION_KEY;
  return {
    ibanEncrypted: new Uint8Array(encryptSecret(iban, encryptionKey)),
    ibanHash: blindIndex(iban, encryptionKey),
  };
}

/** The audit trail records that the IBAN changed, never its value. */
function withIbanMarker(
  changes: { before: Record<string, unknown>; after: Record<string, unknown> } | null,
  iban: string | null | undefined,
): { before: Record<string, unknown>; after: Record<string, unknown> } | null {
  if (iban === undefined) return changes;
  return {
    before: { ...(changes?.before ?? {}), iban: '[redacted]' },
    after: { ...(changes?.after ?? {}), iban: iban === null ? null : '[changed]' },
  };
}
