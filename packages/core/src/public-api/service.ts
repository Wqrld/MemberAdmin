import {
  PERMISSIONS,
  maskIban,
  type ApplicationDto,
  type ApplicationListQuery,
  type ConsentDto,
  type CreatePersonInput,
  type CreatePersonMembershipInput,
  type DecideApplicationInput,
  type GroupDto,
  type GroupMembershipDto,
  type InvoiceDto,
  type MandateDto,
  type MembershipDto,
  type MembershipTypeDto,
  type Page,
  type PaymentDto,
  type PersonDto,
  type PersonListQuery,
  type PublicGroupListQuery,
  type PublicGroupMemberListQuery,
  type PublicInvoiceListQuery,
  type PublicPaymentListQuery,
  type PublicTierListQuery,
  type UpdatePersonInput,
} from '@memberadmin/contracts';
import { Prisma, forTenant } from '@memberadmin/database';
import { assertPermission, can } from '../authz';
import { loadEnv } from '../config/env';
import type { ServiceContext } from '../context';
import { NotFoundError, ValidationError } from '../errors';
import { decryptSecret } from '../security/crypto';
import { displayName } from '../services/auth-service';
import { assignMembership } from '../services/billing-service';
import { currentGroupMembership } from '../services/group-membership';
import { compileMemberWhere, simpleParamsToFilter } from '../services/member-filter';
import {
  createMemberAsBoard,
  decideApplication,
  updateMemberAsBoard,
} from '../services/member-service';
import { applyFields, dateOnly, iso, isoOrNull, parseExpand } from './shape';

/**
 * Read/write model behind `/api/v1`. Reads go straight to the tenant-scoped
 * client (RLS applies) and map to stable DTOs; writes delegate to the same
 * services the internal API uses, so validation, audit and events are shared.
 *
 * Tier-limited keys: when the acting key carries `membershipTierIds`, every
 * person-derived resource is restricted to people holding a membership of one
 * of those tiers (applications: applied for one of them).
 */

// --- key restrictions --------------------------------------------------------

export function tierLimit(ctx: ServiceContext): string[] | null {
  if (ctx.actor.type !== 'API_KEY') return null;
  const tiers = ctx.actor.membershipTierIds ?? [];
  return tiers.length > 0 ? tiers : null;
}

function visiblePersons(ctx: ServiceContext): Prisma.MemberWhereInput {
  const tiers = tierLimit(ctx);
  return tiers ? { memberships: { some: { tierId: { in: tiers } } } } : {};
}

// --- persons --------------------------------------------------------------------

export const PERSON_KEYS = [
  'id',
  'email',
  'status',
  'firstName',
  'namePrefix',
  'lastName',
  'displayName',
  'preferredName',
  'pronouns',
  'phone',
  'dateOfBirth',
  'addressLine1',
  'addressLine2',
  'postalCode',
  'city',
  'country',
  'studentNumber',
  'institution',
  'locale',
  'photoConsent',
  'joinedAt',
  'leftAt',
  'createdAt',
  'updatedAt',
  'memberships',
  'groups',
  'consents',
  'mandates',
  'customFields',
] as const;
const PERSON_EXPANDS = ['memberships', 'groups', 'consents', 'mandates', 'customFields'] as const;
type PersonExpand = (typeof PERSON_EXPANDS)[number];

const personSelect = {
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
  locale: true,
  photoConsent: true,
  joinedAt: true,
  leftAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.MemberSelect;
type PersonRow = Prisma.MemberGetPayload<{ select: typeof personSelect }>;

function personBase(row: PersonRow): PersonDto {
  return {
    id: row.id,
    email: row.email,
    status: row.status,
    firstName: row.firstName,
    namePrefix: row.namePrefix,
    lastName: row.lastName,
    displayName: displayName(row),
    preferredName: row.preferredName,
    pronouns: row.pronouns,
    phone: row.phone,
    dateOfBirth: row.dateOfBirth ? dateOnly(row.dateOfBirth) : null,
    addressLine1: row.addressLine1,
    addressLine2: row.addressLine2,
    postalCode: row.postalCode,
    city: row.city,
    country: row.country,
    studentNumber: row.studentNumber,
    institution: row.institution,
    locale: row.locale,
    photoConsent: row.photoConsent,
    joinedAt: isoOrNull(row.joinedAt),
    leftAt: isoOrNull(row.leftAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/** Maps rows to DTOs, batch-loading the requested expansions. */
async function buildPersons(
  ctx: ServiceContext,
  rows: PersonRow[],
  expand: Set<PersonExpand>,
  fields: string[] | undefined,
): Promise<Array<Partial<PersonDto>>> {
  const ids = rows.map((row) => row.id);
  const db = forTenant(ctx.tenant.id);

  if (expand.has('consents')) assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  if (expand.has('mandates')) assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);

  const [memberships, groups, consents, mandates, custom] = await Promise.all([
    expand.has('memberships') ? loadMemberships(ctx, ids) : null,
    expand.has('groups') ? loadGroupMemberships(ctx, ids) : null,
    expand.has('consents') ? loadConsents(ctx, ids) : null,
    expand.has('mandates') ? loadMandates(ctx, ids) : null,
    expand.has('customFields')
      ? db.customFieldValue.findMany({
          where: { memberId: { in: ids }, field: { archivedAt: null } },
          select: { memberId: true, value: true, field: { select: { key: true } } },
        })
      : null,
  ]);

  return rows.map((row) => {
    const dto = personBase(row);
    if (memberships) dto.memberships = memberships.get(row.id) ?? [];
    if (groups) dto.groups = groups.get(row.id) ?? [];
    if (consents) dto.consents = consents.get(row.id) ?? [];
    if (mandates) dto.mandates = mandates.get(row.id) ?? [];
    if (custom) {
      dto.customFields = Object.fromEntries(
        custom.filter((v) => v.memberId === row.id).map((v) => [v.field.key, v.value]),
      );
    }
    return applyFields(dto, fields, PERSON_KEYS);
  });
}

function groupBy<T extends { personId: string }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(item.personId, [...(map.get(item.personId) ?? []), item]);
  return map;
}

async function loadMemberships(ctx: ServiceContext, ids: string[]) {
  const rows = await forTenant(ctx.tenant.id).membership.findMany({
    where: { memberId: { in: ids } },
    include: { tier: { select: { name: true } } },
    orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
  });
  return groupBy(rows.map(toMembershipDto));
}

function toMembershipDto(
  row: Prisma.MembershipGetPayload<{ include: { tier: { select: { name: true } } } }>,
): MembershipDto {
  return {
    id: row.id,
    personId: row.memberId,
    tierId: row.tierId,
    tierName: row.tier.name,
    status: row.status,
    startsAt: iso(row.startsAt),
    endsAt: isoOrNull(row.endsAt),
    currentPeriodStart: isoOrNull(row.currentPeriodStart),
    currentPeriodEnd: isoOrNull(row.currentPeriodEnd),
    cancelledAt: isoOrNull(row.cancelledAt),
  };
}

async function loadGroupMemberships(ctx: ServiceContext, ids: string[]) {
  const rows = await forTenant(ctx.tenant.id).memberGroupMembership.findMany({
    where: { memberId: { in: ids } },
    include: { group: { select: { name: true, kind: true } } },
    orderBy: [{ startedAt: 'desc' }, { groupId: 'asc' }],
  });
  const now = new Date();
  return groupBy(
    rows.map((row): GroupMembershipDto => ({
      personId: row.memberId,
      groupId: row.groupId,
      groupName: row.group.name,
      groupKind: row.group.kind,
      startedAt: iso(row.startedAt),
      endedAt: isoOrNull(row.endedAt),
      current: row.startedAt <= now && (!row.endedAt || row.endedAt > now),
    })),
  );
}

async function loadConsents(ctx: ServiceContext, ids: string[]) {
  const rows = await forTenant(ctx.tenant.id).consent.findMany({
    where: { memberId: { in: ids } },
    orderBy: [{ givenAt: 'desc' }, { id: 'asc' }],
  });
  return groupBy(
    rows.map((row): ConsentDto => ({
      id: row.id,
      personId: row.memberId,
      purpose: row.purpose,
      given: row.withdrawnAt === null,
      givenAt: iso(row.givenAt),
      withdrawnAt: isoOrNull(row.withdrawnAt),
      source: row.source,
      textVersion: row.textVersion,
    })),
  );
}

async function loadMandates(ctx: ServiceContext, ids: string[]) {
  const rows = await forTenant(ctx.tenant.id).sepaMandate.findMany({
    where: { memberId: { in: ids } },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  });
  // Full IBAN only with the payments:manage scope; everyone else gets the masked form.
  const full = can(ctx.actor, PERMISSIONS.PAYMENTS_MANAGE);
  const key = loadEnv().ENCRYPTION_KEY;
  return groupBy(
    rows.map((row): MandateDto => {
      const iban = decryptSecret(Buffer.from(row.ibanEncrypted), key);
      return {
        id: row.id,
        personId: row.memberId,
        reference: row.reference,
        status: row.status,
        sequence: row.sequence,
        signedAt: dateOnly(row.signedAt),
        signedVia: row.signedVia,
        revokedAt: isoOrNull(row.revokedAt),
        accountHolder: row.accountHolder,
        ibanMasked: maskIban(iban),
        iban: full ? iban : null,
        bic: row.bic,
        creditorId: row.creditorId,
        lastCollectedAt: isoOrNull(row.lastCollectedAt),
      };
    }),
  );
}

export async function listPersons(
  ctx: ServiceContext,
  query: PersonListQuery,
): Promise<Page<Partial<PersonDto>>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const expand = parseExpand(query.expand, PERSON_EXPANDS);
  applyFields({}, query.fields, PERSON_KEYS); // validates names early

  const where = await compileMemberWhere(ctx.tenant.id, {
    base: { deletedAt: null, anonymizedAt: null, ...visiblePersons(ctx) },
    filters: [
      simpleParamsToFilter(query),
      query.tierId ? { field: 'tierId', op: 'in', value: [query.tierId] } : null,
      query.filter,
    ],
    asOf: query.as_of,
  });
  const items = await forTenant(ctx.tenant.id).member.findMany({
    where,
    select: personSelect,
    orderBy: [{ [query.sort]: query.direction }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = items.length > query.limit;
  const page = hasMore ? items.slice(0, query.limit) : items;
  return {
    items: await buildPersons(ctx, page, expand, query.fields),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getPerson(
  ctx: ServiceContext,
  personId: string,
  options: { expand?: string[] | undefined; fields?: string[] | undefined } = {},
): Promise<Partial<PersonDto>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const expand = parseExpand(options.expand, PERSON_EXPANDS);
  applyFields({}, options.fields, PERSON_KEYS);
  const row = await forTenant(ctx.tenant.id).member.findFirst({
    where: { id: personId, deletedAt: null, anonymizedAt: null, ...visiblePersons(ctx) },
    select: personSelect,
  });
  if (!row) throw new NotFoundError('Person');
  const [dto] = await buildPersons(ctx, [row], expand, options.fields);
  return dto!;
}

/** 404 (not 403) for people outside the key's tier limit, so existence does not leak. */
export async function assertPersonVisible(ctx: ServiceContext, personId: string): Promise<void> {
  const row = await forTenant(ctx.tenant.id).member.findFirst({
    where: { id: personId, deletedAt: null, ...visiblePersons(ctx) },
    select: { id: true },
  });
  if (!row) throw new NotFoundError('Person');
}

export async function createPerson(
  ctx: ServiceContext,
  input: CreatePersonInput,
): Promise<Partial<PersonDto>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  const tiers = tierLimit(ctx);
  if (tiers && (!input.tierId || !tiers.includes(input.tierId))) {
    throw new ValidationError('This key may only create persons in its allowed membership types', [
      { path: 'tierId', message: `Must be one of: ${tiers.join(', ')}` },
    ]);
  }
  const created = await createMemberAsBoard(ctx, {
    ...input,
    status: input.status,
    sendInvite: false,
  });
  return getPerson(ctx, created.id, { expand: [] });
}

export async function updatePerson(
  ctx: ServiceContext,
  personId: string,
  input: UpdatePersonInput,
): Promise<Partial<PersonDto>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_WRITE);
  await assertPersonVisible(ctx, personId);
  await updateMemberAsBoard(ctx, personId, input);
  return getPerson(ctx, personId);
}

export async function listPersonSubresource(
  ctx: ServiceContext,
  personId: string,
  kind: 'memberships' | 'groups' | 'consents' | 'mandates',
): Promise<{ items: unknown[] }> {
  assertPermission(ctx, kind === 'mandates' ? PERMISSIONS.PAYMENTS_READ : PERMISSIONS.MEMBERS_READ);
  await assertPersonVisible(ctx, personId);
  const loader = {
    memberships: loadMemberships,
    groups: loadGroupMemberships,
    consents: loadConsents,
    mandates: loadMandates,
  }[kind];
  const map = await loader(ctx, [personId]);
  return { items: map.get(personId) ?? [] };
}

export async function createPersonMembership(
  ctx: ServiceContext,
  personId: string,
  input: CreatePersonMembershipInput,
): Promise<MembershipDto> {
  assertPermission(ctx, PERMISSIONS.MEMBERSHIPS_MANAGE);
  await assertPersonVisible(ctx, personId);
  const tiers = tierLimit(ctx);
  if (tiers && !tiers.includes(input.tierId)) {
    throw new ValidationError('This key may only assign its allowed membership types', [
      { path: 'tierId', message: `Must be one of: ${tiers.join(', ')}` },
    ]);
  }
  const { membershipId } = await assignMembership(ctx, personId, input);
  const row = await forTenant(ctx.tenant.id).membership.findFirstOrThrow({
    where: { id: membershipId },
    include: { tier: { select: { name: true } } },
  });
  return toMembershipDto(row);
}

// --- membership types ------------------------------------------------------------------

const TIER_KEYS = [
  'id',
  'name',
  'description',
  'priceCents',
  'currency',
  'billingInterval',
  'selfServe',
  'requiresApproval',
  'requiresStudentVerification',
  'grantsGroupId',
  'position',
  'archivedAt',
] as const;

function toTierDto(row: Prisma.MembershipTierGetPayload<object>): MembershipTypeDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    priceCents: row.priceCents,
    currency: row.currency,
    billingInterval: row.billingInterval,
    selfServe: row.selfServe,
    requiresApproval: row.requiresApproval,
    requiresStudentVerification: row.requiresStudentVerification,
    grantsGroupId: row.grantsGroupId,
    position: row.position,
    archivedAt: isoOrNull(row.archivedAt),
  };
}

export async function listMembershipTypes(
  ctx: ServiceContext,
  query: PublicTierListQuery,
): Promise<Page<Partial<MembershipTypeDto>>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  applyFields({}, query.fields, TIER_KEYS);
  const tiers = tierLimit(ctx);
  const rows = await forTenant(ctx.tenant.id).membershipTier.findMany({
    where: {
      ...(query.includeArchived ? {} : { archivedAt: null }),
      ...(tiers ? { id: { in: tiers } } : {}),
    },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return {
    items: page.map((row) => applyFields(toTierDto(row), query.fields, TIER_KEYS)),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getMembershipType(
  ctx: ServiceContext,
  tierId: string,
  fields?: string[],
): Promise<Partial<MembershipTypeDto>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const tiers = tierLimit(ctx);
  const row = await forTenant(ctx.tenant.id).membershipTier.findFirst({
    where: { id: tierId, ...(tiers ? { id: { in: tiers } } : {}) },
  });
  if (!row) throw new NotFoundError('Membership type');
  return applyFields(toTierDto(row), fields, TIER_KEYS);
}

// --- groups ----------------------------------------------------------------------------------

const GROUP_KEYS = [
  'id',
  'name',
  'slug',
  'kind',
  'color',
  'description',
  'memberCount',
  'createdAt',
] as const;

async function groupDtos(
  ctx: ServiceContext,
  rows: Array<Prisma.MemberGroupGetPayload<object>>,
): Promise<GroupDto[]> {
  const counts = await forTenant(ctx.tenant.id).memberGroupMembership.groupBy({
    by: ['groupId'],
    where: {
      groupId: { in: rows.map((row) => row.id) },
      member: { deletedAt: null, ...visiblePersons(ctx) },
      ...currentGroupMembership(),
    },
    _count: { _all: true },
  });
  const byGroup = new Map(counts.map((c) => [c.groupId, c._count._all]));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    slug: row.slug,
    kind: row.kind,
    color: row.color,
    description: row.description,
    memberCount: byGroup.get(row.id) ?? 0,
    createdAt: iso(row.createdAt),
  }));
}

export async function listPublicGroups(
  ctx: ServiceContext,
  query: PublicGroupListQuery,
): Promise<Page<Partial<GroupDto>>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  applyFields({}, query.fields, GROUP_KEYS);
  const rows = await forTenant(ctx.tenant.id).memberGroup.findMany({
    where: query.kind ? { kind: query.kind } : {},
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return {
    items: (await groupDtos(ctx, page)).map((g) => applyFields(g, query.fields, GROUP_KEYS)),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getPublicGroup(
  ctx: ServiceContext,
  groupId: string,
  fields?: string[],
): Promise<Partial<GroupDto>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const row = await forTenant(ctx.tenant.id).memberGroup.findFirst({ where: { id: groupId } });
  if (!row) throw new NotFoundError('Group');
  const [dto] = await groupDtos(ctx, [row]);
  return applyFields(dto!, fields, GROUP_KEYS);
}

/** Members of a group, as persons (so `fields` / `expand` work as on `/persons`). */
export async function listPublicGroupMembers(
  ctx: ServiceContext,
  groupId: string,
  query: PublicGroupMemberListQuery,
): Promise<Page<Partial<PersonDto>>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const group = await forTenant(ctx.tenant.id).memberGroup.findFirst({
    where: { id: groupId },
    select: { id: true },
  });
  if (!group) throw new NotFoundError('Group');
  const expand = parseExpand(query.expand, PERSON_EXPANDS);
  applyFields({}, query.fields, PERSON_KEYS);

  const rows = await forTenant(ctx.tenant.id).member.findMany({
    where: {
      deletedAt: null,
      anonymizedAt: null,
      ...visiblePersons(ctx),
      groupMemberships: {
        some: { groupId, ...(query.includeEnded ? {} : currentGroupMembership()) },
      },
    },
    select: personSelect,
    orderBy: [{ lastName: 'asc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return {
    items: await buildPersons(ctx, page, expand, query.fields),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

// --- applications ---------------------------------------------------------------------------------

const APPLICATION_KEYS = [
  'id',
  'personId',
  'status',
  'requestedTierId',
  'motivation',
  'answers',
  'decisionReason',
  'submittedAt',
  'reviewedAt',
  'person',
] as const;
const APPLICATION_EXPANDS = ['person'] as const;

type ApplicationRow = Prisma.MembershipApplicationGetPayload<{ include: { member: true } }>;

function applicationWhere(ctx: ServiceContext): Prisma.MembershipApplicationWhereInput {
  const tiers = tierLimit(ctx);
  return {
    member: { deletedAt: null },
    ...(tiers
      ? {
          OR: [
            { requestedTierId: { in: tiers } },
            { member: { memberships: { some: { tierId: { in: tiers } } } } },
          ],
        }
      : {}),
  };
}

async function applicationDtos(
  ctx: ServiceContext,
  rows: ApplicationRow[],
  expandNames: string[] | undefined,
  fields: string[] | undefined,
): Promise<Array<Partial<ApplicationDto>>> {
  const expand = parseExpand(expandNames, APPLICATION_EXPANDS);
  const persons = new Map<string, Partial<PersonDto>>();
  if (expand.has('person')) {
    const built = await buildPersons(
      ctx,
      rows.map((r) => r.member as PersonRow),
      new Set(),
      undefined,
    );
    for (const person of built) persons.set(person.id!, person);
  }
  return rows.map((row) => {
    const dto: ApplicationDto = {
      id: row.id,
      personId: row.memberId,
      status: row.decision,
      requestedTierId: row.requestedTierId,
      motivation: row.motivation,
      answers: (row.answers ?? {}) as Record<string, unknown>,
      decisionReason: row.decisionReason,
      submittedAt: iso(row.submittedAt),
      reviewedAt: isoOrNull(row.reviewedAt),
    };
    if (expand.has('person')) dto.person = persons.get(row.memberId) as PersonDto;
    return applyFields(dto, fields, APPLICATION_KEYS);
  });
}

export async function listApplications(
  ctx: ServiceContext,
  query: ApplicationListQuery,
): Promise<Page<Partial<ApplicationDto>>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  applyFields({}, query.fields, APPLICATION_KEYS);
  parseExpand(query.expand, APPLICATION_EXPANDS);
  const rows = await forTenant(ctx.tenant.id).membershipApplication.findMany({
    where: { decision: query.status, ...applicationWhere(ctx) },
    include: { member: true },
    orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return {
    items: await applicationDtos(ctx, page, query.expand, query.fields),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getApplication(
  ctx: ServiceContext,
  applicationId: string,
  options: { expand?: string[] | undefined; fields?: string[] | undefined } = {},
): Promise<Partial<ApplicationDto>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  applyFields({}, options.fields, APPLICATION_KEYS);
  const row = await forTenant(ctx.tenant.id).membershipApplication.findFirst({
    where: { id: applicationId, ...applicationWhere(ctx) },
    include: { member: true },
  });
  if (!row) throw new NotFoundError('Application');
  const [dto] = await applicationDtos(ctx, [row], options.expand, options.fields);
  return dto!;
}

export async function decidePublicApplication(
  ctx: ServiceContext,
  applicationId: string,
  decision: 'APPROVED' | 'REJECTED',
  input: DecideApplicationInput,
): Promise<Partial<ApplicationDto>> {
  assertPermission(ctx, PERMISSIONS.MEMBERS_APPROVE);
  const row = await forTenant(ctx.tenant.id).membershipApplication.findFirst({
    where: { id: applicationId, ...applicationWhere(ctx) },
    select: { id: true, memberId: true, decision: true },
  });
  if (!row) throw new NotFoundError('Application');
  if (decision === 'APPROVED') assertPermission(ctx, PERMISSIONS.MEMBERSHIPS_MANAGE);
  const tiers = tierLimit(ctx);
  if (tiers && input.tierId && !tiers.includes(input.tierId)) {
    throw new ValidationError('This key may only assign its allowed membership types', [
      { path: 'tierId', message: `Must be one of: ${tiers.join(', ')}` },
    ]);
  }
  await decideApplication(ctx, row.memberId, {
    decision,
    reason: input.reason,
    tierId: input.tierId,
  });
  return getApplication(ctx, applicationId);
}

// --- invoices ---------------------------------------------------------------------------------------

const INVOICE_KEYS = [
  'id',
  'number',
  'personId',
  'status',
  'issueDate',
  'dueAt',
  'currency',
  'totalCents',
  'paidCents',
  'description',
  'sentAt',
  'paidAt',
  'voidedAt',
  'createdAt',
  'lines',
  'person',
] as const;
const INVOICE_EXPANDS = ['lines', 'person'] as const;

type InvoiceRow = Prisma.InvoiceGetPayload<{ include: { lines: true; member: true } }>;

async function invoiceDtos(
  ctx: ServiceContext,
  rows: InvoiceRow[],
  expandNames: string[] | undefined,
  fields: string[] | undefined,
) {
  const expand = parseExpand(expandNames, INVOICE_EXPANDS);
  const persons = new Map<string, Partial<PersonDto>>();
  if (expand.has('person')) {
    const unique = [...new Map(rows.map((r) => [r.memberId, r.member as PersonRow])).values()];
    for (const person of await buildPersons(ctx, unique, new Set(), undefined)) {
      persons.set(person.id!, person);
    }
  }
  return rows.map((row) => {
    const dto: InvoiceDto = {
      id: row.id,
      number: row.number,
      personId: row.memberId,
      status: row.status,
      issueDate: dateOnly(row.issueDate),
      dueAt: iso(row.dueAt),
      currency: row.currency,
      totalCents: row.totalCents,
      paidCents: row.paidCents,
      description: row.description,
      sentAt: isoOrNull(row.sentAt),
      paidAt: isoOrNull(row.paidAt),
      voidedAt: isoOrNull(row.voidedAt),
      createdAt: iso(row.createdAt),
    };
    if (expand.has('lines')) {
      dto.lines = [...row.lines]
        .sort((a, b) => a.position - b.position)
        .map((l) => ({
          position: l.position,
          description: l.description,
          quantity: l.quantity,
          unitCents: l.unitCents,
          amountCents: l.amountCents,
        }));
    }
    if (expand.has('person')) dto.person = persons.get(row.memberId) as PersonDto;
    return applyFields(dto, fields, INVOICE_KEYS);
  });
}

export async function listPublicInvoices(
  ctx: ServiceContext,
  query: PublicInvoiceListQuery,
): Promise<Page<Partial<InvoiceDto>>> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  applyFields({}, query.fields, INVOICE_KEYS);
  parseExpand(query.expand, INVOICE_EXPANDS);
  if (query.expand?.includes('person')) assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const rows = await forTenant(ctx.tenant.id).invoice.findMany({
    where: {
      ...(query.status ? { status: query.status } : {}),
      ...(query.personId ? { memberId: query.personId } : {}),
      ...(query.overdue
        ? { status: { in: ['OPEN', 'PARTIALLY_PAID'] }, dueAt: { lt: new Date() } }
        : {}),
      member: { ...visiblePersons(ctx) },
    },
    include: { lines: true, member: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return {
    items: await invoiceDtos(ctx, page, query.expand, query.fields),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getPublicInvoice(
  ctx: ServiceContext,
  invoiceId: string,
  options: { expand?: string[] | undefined; fields?: string[] | undefined } = {},
): Promise<Partial<InvoiceDto>> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  applyFields({}, options.fields, INVOICE_KEYS);
  if (options.expand?.includes('person')) assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const row = await forTenant(ctx.tenant.id).invoice.findFirst({
    where: { id: invoiceId, member: { ...visiblePersons(ctx) } },
    include: { lines: true, member: true },
  });
  if (!row) throw new NotFoundError('Invoice');
  const [dto] = await invoiceDtos(ctx, [row], options.expand, options.fields);
  return dto!;
}

// --- payments ------------------------------------------------------------------------------------------

const PAYMENT_KEYS = [
  'id',
  'personId',
  'status',
  'provider',
  'method',
  'amountCents',
  'refundedCents',
  'currency',
  'description',
  'failureReason',
  'paidAt',
  'createdAt',
  'person',
] as const;
const PAYMENT_EXPANDS = ['person'] as const;
type PaymentRow = Prisma.PaymentGetPayload<{ include: { member: true } }>;

async function paymentDtos(
  ctx: ServiceContext,
  rows: PaymentRow[],
  expandNames: string[] | undefined,
  fields: string[] | undefined,
) {
  const expand = parseExpand(expandNames, PAYMENT_EXPANDS);
  const persons = new Map<string, Partial<PersonDto>>();
  if (expand.has('person')) {
    const unique = [
      ...new Map(
        rows.flatMap((r) => (r.member ? [[r.memberId, r.member as PersonRow]] : [])),
      ).values(),
    ];
    for (const person of await buildPersons(ctx, unique, new Set(), undefined)) {
      persons.set(person.id!, person);
    }
  }
  return rows.map((row) => {
    const dto: PaymentDto = {
      id: row.id,
      personId: row.memberId,
      status: row.status,
      provider: row.provider,
      method: row.providerMethod,
      amountCents: row.amountCents,
      refundedCents: row.refundedCents,
      currency: row.currency,
      description: row.description,
      failureReason: row.failureReason,
      paidAt: isoOrNull(row.paidAt),
      createdAt: iso(row.createdAt),
    };
    if (expand.has('person') && row.memberId) dto.person = persons.get(row.memberId) as PersonDto;
    return applyFields(dto, fields, PAYMENT_KEYS);
  });
}

export async function listPublicPayments(
  ctx: ServiceContext,
  query: PublicPaymentListQuery,
): Promise<Page<Partial<PaymentDto>>> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  applyFields({}, query.fields, PAYMENT_KEYS);
  parseExpand(query.expand, PAYMENT_EXPANDS);
  if (query.expand?.includes('person')) assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const tiers = tierLimit(ctx);
  const rows = await forTenant(ctx.tenant.id).payment.findMany({
    where: {
      ...(query.status ? { status: query.status as Prisma.EnumPaymentStatusFilter['equals'] } : {}),
      ...(query.personId ? { memberId: query.personId } : {}),
      // Payments without a person are invisible to tier-limited keys.
      ...(tiers ? { member: visiblePersons(ctx) } : {}),
    },
    include: { member: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: query.limit + 1,
    ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > query.limit;
  const page = hasMore ? rows.slice(0, query.limit) : rows;
  return {
    items: await paymentDtos(ctx, page, query.expand, query.fields),
    nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function getPublicPayment(
  ctx: ServiceContext,
  paymentId: string,
  options: { expand?: string[] | undefined; fields?: string[] | undefined } = {},
): Promise<Partial<PaymentDto>> {
  assertPermission(ctx, PERMISSIONS.PAYMENTS_READ);
  applyFields({}, options.fields, PAYMENT_KEYS);
  if (options.expand?.includes('person')) assertPermission(ctx, PERMISSIONS.MEMBERS_READ);
  const tiers = tierLimit(ctx);
  const row = await forTenant(ctx.tenant.id).payment.findFirst({
    where: { id: paymentId, ...(tiers ? { member: visiblePersons(ctx) } : {}) },
    include: { member: true },
  });
  if (!row) throw new NotFoundError('Payment');
  const [dto] = await paymentDtos(ctx, [row], options.expand, options.fields);
  return dto!;
}
