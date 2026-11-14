import {
  PERMISSIONS,
  activityListQuerySchema,
  applicationDtoSchema,
  applicationGetQuerySchema,
  applicationListQuerySchema,
  consentDtoSchema,
  createPersonMembershipSchema,
  createPersonSchema,
  createSignupSchema,
  decideApplicationSchema,
  groupDtoSchema,
  groupListQuerySchema,
  groupMembershipDtoSchema,
  idParamSchema,
  invoiceDtoSchema,
  mandateDtoSchema,
  memberListQuerySchema,
  memberSignupSchema,
  membershipDtoSchema,
  membershipTypeDtoSchema,
  paymentDtoSchema,
  personDtoSchema,
  personGetQuerySchema,
  personListQuerySchema,
  publicGroupMemberListQuerySchema,
  publicInvoiceListQuerySchema,
  publicPaymentListQuerySchema,
  sparseGetQuerySchema,
  tierListQuerySchema,
  updatePersonSchema,
  type Permission,
} from '@memberadmin/contracts';
import {
  createPerson,
  createPersonMembership,
  createSignup,
  decidePublicApplication,
  getActivity,
  getApplication,
  getMember,
  getMembershipType,
  getPerson,
  getPublicGroup,
  getPublicInvoice,
  getPublicPayment,
  listActivities,
  listApplications,
  listMembers,
  listMembershipTypes,
  listPersonSubresource,
  listPersons,
  listPublicGroupMembers,
  listPublicGroups,
  listPublicInvoices,
  listPublicPayments,
  listSignups,
  signUp,
  updatePerson,
  assertPersonVisible,
  tierLimit,
  ForbiddenError,
} from '@memberadmin/core';
import type { Request } from 'express';
import { z, type ZodTypeAny } from 'zod';
import { query } from '../middleware/validate';

/**
 * The public API as data: one entry per operation. The router is built from
 * this list and so is the OpenAPI document, which keeps the two from drifting.
 */
export type IdempotencyMode = 'none' | 'optional' | 'required' | 'required-if-tier';

export interface PublicOperation {
  /** Express-style path below `/api/v1`, e.g. `/persons/:id`. */
  path: string;
  method: 'get' | 'post' | 'patch';
  operationId: string;
  tag: string;
  summary: string;
  description?: string;
  /** Permission (API key scope or role permission) the call needs. */
  permission: Permission;
  deprecated?: boolean;
  params?: ZodTypeAny;
  query?: ZodTypeAny;
  body?: ZodTypeAny;
  idempotency: IdempotencyMode;
  status: number;
  response: ZodTypeAny;
  run: (req: Request) => Promise<unknown>;
}

const P = PERMISSIONS;
const ctx = (req: Request) => req.ctx!;
const id = (req: Request) => req.params.id!;

export const pageOf = (item: ZodTypeAny) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });
const listOf = (item: ZodTypeAny) => z.object({ items: z.array(item) });
const loose = z.object({}).passthrough();

const personParams = idParamSchema;

export const PUBLIC_OPERATIONS: PublicOperation[] = [
  // --- persons ---------------------------------------------------------------
  {
    path: '/persons',
    method: 'get',
    operationId: 'listPersons',
    tag: 'Persons',
    summary: 'List persons',
    description:
      'Cursor-paginated. `filter` takes the member filter language (docs/filter-language.md) as url-encoded JSON; `as_of` evaluates status, group and membership-type membership as they were on that date. Keys limited to membership types only see persons holding one of them.',
    permission: P.MEMBERS_READ,
    query: personListQuerySchema,
    idempotency: 'none',
    status: 200,
    response: pageOf(personDtoSchema),
    run: (req) => listPersons(ctx(req), query(req)),
  },
  {
    path: '/persons',
    method: 'post',
    operationId: 'createPerson',
    tag: 'Persons',
    summary: 'Create a person',
    description:
      'Without `tierId` this only creates the record. With `tierId` it also starts a membership and opens its first charge (needs `memberships:manage`), and then `Idempotency-Key` is mandatory.',
    permission: P.MEMBERS_WRITE,
    body: createPersonSchema,
    idempotency: 'required-if-tier',
    status: 201,
    response: personDtoSchema,
    run: (req) => createPerson(ctx(req), req.body),
  },
  {
    path: '/persons/:id',
    method: 'get',
    operationId: 'getPerson',
    tag: 'Persons',
    summary: 'Get a person',
    permission: P.MEMBERS_READ,
    params: personParams,
    query: personGetQuerySchema,
    idempotency: 'none',
    status: 200,
    response: personDtoSchema,
    run: (req) => getPerson(ctx(req), id(req), query(req)),
  },
  {
    path: '/persons/:id',
    method: 'patch',
    operationId: 'updatePerson',
    tag: 'Persons',
    summary: 'Update a person',
    permission: P.MEMBERS_WRITE,
    params: personParams,
    body: updatePersonSchema,
    idempotency: 'optional',
    status: 200,
    response: personDtoSchema,
    run: (req) => updatePerson(ctx(req), id(req), req.body),
  },
  {
    path: '/persons/:id/memberships',
    method: 'get',
    operationId: 'listPersonMemberships',
    tag: 'Persons',
    summary: "List a person's memberships",
    permission: P.MEMBERS_READ,
    params: personParams,
    idempotency: 'none',
    status: 200,
    response: listOf(membershipDtoSchema),
    run: (req) => listPersonSubresource(ctx(req), id(req), 'memberships'),
  },
  {
    path: '/persons/:id/memberships',
    method: 'post',
    operationId: 'createPersonMembership',
    tag: 'Persons',
    summary: 'Start or renew a membership',
    description:
      'Closes the open membership (renewal) and starts the new one; opens the first charge unless `openCharge` is false. `Idempotency-Key` is mandatory.',
    permission: P.MEMBERSHIPS_MANAGE,
    params: personParams,
    body: createPersonMembershipSchema,
    idempotency: 'required',
    status: 201,
    response: membershipDtoSchema,
    run: (req) => createPersonMembership(ctx(req), id(req), req.body),
  },
  {
    path: '/persons/:id/group-memberships',
    method: 'get',
    operationId: 'listPersonGroupMemberships',
    tag: 'Persons',
    summary: "List a person's group memberships",
    permission: P.MEMBERS_READ,
    params: personParams,
    idempotency: 'none',
    status: 200,
    response: listOf(groupMembershipDtoSchema),
    run: (req) => listPersonSubresource(ctx(req), id(req), 'groups'),
  },
  {
    path: '/persons/:id/consents',
    method: 'get',
    operationId: 'listPersonConsents',
    tag: 'Persons',
    summary: "List a person's consents (history, newest first)",
    permission: P.MEMBERS_READ,
    params: personParams,
    idempotency: 'none',
    status: 200,
    response: listOf(consentDtoSchema),
    run: (req) => listPersonSubresource(ctx(req), id(req), 'consents'),
  },
  {
    path: '/persons/:id/mandates',
    method: 'get',
    operationId: 'listPersonMandates',
    tag: 'Persons',
    summary: "List a person's SEPA mandates",
    description: 'IBANs are masked unless the key holds `payments:manage`.',
    permission: P.PAYMENTS_READ,
    params: personParams,
    idempotency: 'none',
    status: 200,
    response: listOf(mandateDtoSchema),
    run: (req) => listPersonSubresource(ctx(req), id(req), 'mandates'),
  },

  // --- membership types ------------------------------------------------------------
  {
    path: '/membership-types',
    method: 'get',
    operationId: 'listMembershipTypes',
    tag: 'Membership types',
    summary: 'List membership types (tiers)',
    description:
      'Includes types that are not offered on the public join form (`selfServe: false`).',
    permission: P.MEMBERS_READ,
    query: tierListQuerySchema,
    idempotency: 'none',
    status: 200,
    response: pageOf(membershipTypeDtoSchema),
    run: (req) => listMembershipTypes(ctx(req), query(req)),
  },
  {
    path: '/membership-types/:id',
    method: 'get',
    operationId: 'getMembershipType',
    tag: 'Membership types',
    summary: 'Get a membership type',
    permission: P.MEMBERS_READ,
    params: idParamSchema,
    query: sparseGetQuerySchema,
    idempotency: 'none',
    status: 200,
    response: membershipTypeDtoSchema,
    run: (req) => getMembershipType(ctx(req), id(req), query<{ fields?: string[] }>(req).fields),
  },

  // --- groups ----------------------------------------------------------------------------
  {
    path: '/groups',
    method: 'get',
    operationId: 'listGroups',
    tag: 'Groups',
    summary: 'List groups and tags',
    permission: P.MEMBERS_READ,
    query: groupListQuerySchema,
    idempotency: 'none',
    status: 200,
    response: pageOf(groupDtoSchema),
    run: (req) => listPublicGroups(ctx(req), query(req)),
  },
  {
    path: '/groups/:id',
    method: 'get',
    operationId: 'getGroup',
    tag: 'Groups',
    summary: 'Get a group',
    permission: P.MEMBERS_READ,
    params: idParamSchema,
    query: sparseGetQuerySchema,
    idempotency: 'none',
    status: 200,
    response: groupDtoSchema,
    run: (req) => getPublicGroup(ctx(req), id(req), query<{ fields?: string[] }>(req).fields),
  },
  {
    path: '/groups/:id/members',
    method: 'get',
    operationId: 'listGroupMembers',
    tag: 'Groups',
    summary: 'List the persons in a group',
    permission: P.MEMBERS_READ,
    params: idParamSchema,
    query: publicGroupMemberListQuerySchema,
    idempotency: 'none',
    status: 200,
    response: pageOf(personDtoSchema),
    run: (req) => listPublicGroupMembers(ctx(req), id(req), query(req)),
  },

  // --- applications --------------------------------------------------------------------------
  {
    path: '/applications',
    method: 'get',
    operationId: 'listApplications',
    tag: 'Applications',
    summary: 'List membership applications',
    description: 'Pending members awaiting a decision (default) or decided ones via `status`.',
    permission: P.MEMBERS_READ,
    query: applicationListQuerySchema,
    idempotency: 'none',
    status: 200,
    response: pageOf(applicationDtoSchema),
    run: (req) => listApplications(ctx(req), query(req)),
  },
  {
    path: '/applications/:id',
    method: 'get',
    operationId: 'getApplication',
    tag: 'Applications',
    summary: 'Get an application',
    permission: P.MEMBERS_READ,
    params: idParamSchema,
    query: applicationGetQuerySchema,
    idempotency: 'none',
    status: 200,
    response: applicationDtoSchema,
    run: (req) => getApplication(ctx(req), id(req), query(req)),
  },
  {
    path: '/applications/:id/approve',
    method: 'post',
    operationId: 'approveApplication',
    tag: 'Applications',
    summary: 'Approve an application',
    description:
      'Activates the person and starts the requested (or overridden) membership, opening its first charge. Needs `members:approve` and `memberships:manage`; `Idempotency-Key` is mandatory.',
    permission: P.MEMBERS_APPROVE,
    params: idParamSchema,
    body: decideApplicationSchema,
    idempotency: 'required',
    status: 200,
    response: applicationDtoSchema,
    run: (req) => decidePublicApplication(ctx(req), id(req), 'APPROVED', req.body),
  },
  {
    path: '/applications/:id/reject',
    method: 'post',
    operationId: 'rejectApplication',
    tag: 'Applications',
    summary: 'Reject an application',
    permission: P.MEMBERS_APPROVE,
    params: idParamSchema,
    body: decideApplicationSchema.pick({ reason: true }),
    idempotency: 'optional',
    status: 200,
    response: applicationDtoSchema,
    run: (req) => decidePublicApplication(ctx(req), id(req), 'REJECTED', req.body),
  },

  // --- invoices & payments (read-only) ---------------------------------------------------------
  {
    path: '/invoices',
    method: 'get',
    operationId: 'listInvoices',
    tag: 'Invoices',
    summary: 'List invoices',
    permission: P.PAYMENTS_READ,
    query: publicInvoiceListQuerySchema,
    idempotency: 'none',
    status: 200,
    response: pageOf(invoiceDtoSchema),
    run: (req) => listPublicInvoices(ctx(req), query(req)),
  },
  {
    path: '/invoices/:id',
    method: 'get',
    operationId: 'getInvoice',
    tag: 'Invoices',
    summary: 'Get an invoice',
    permission: P.PAYMENTS_READ,
    params: idParamSchema,
    query: z.object({
      expand: publicInvoiceListQuerySchema.shape.expand,
      fields: publicInvoiceListQuerySchema.shape.fields,
    }),
    idempotency: 'none',
    status: 200,
    response: invoiceDtoSchema,
    run: (req) => getPublicInvoice(ctx(req), id(req), query(req)),
  },
  {
    path: '/payments',
    method: 'get',
    operationId: 'listPayments',
    tag: 'Payments',
    summary: 'List payments',
    permission: P.PAYMENTS_READ,
    query: publicPaymentListQuerySchema,
    idempotency: 'none',
    status: 200,
    response: pageOf(paymentDtoSchema),
    run: (req) => listPublicPayments(ctx(req), query(req)),
  },
  {
    path: '/payments/:id',
    method: 'get',
    operationId: 'getPayment',
    tag: 'Payments',
    summary: 'Get a payment',
    permission: P.PAYMENTS_READ,
    params: idParamSchema,
    query: z.object({
      expand: publicPaymentListQuerySchema.shape.expand,
      fields: publicPaymentListQuerySchema.shape.fields,
    }),
    idempotency: 'none',
    status: 200,
    response: paymentDtoSchema,
    run: (req) => getPublicPayment(ctx(req), id(req), query(req)),
  },

  // --- activities (unchanged) ----------------------------------------------------------------------
  {
    path: '/activities',
    method: 'get',
    operationId: 'listActivities',
    tag: 'Activities',
    summary: 'List activities',
    permission: P.ACTIVITIES_READ,
    query: activityListQuerySchema,
    idempotency: 'none',
    status: 200,
    response: pageOf(loose),
    run: (req) => listActivities(ctx(req), query(req)),
  },
  {
    path: '/activities/:id',
    method: 'get',
    operationId: 'getActivity',
    tag: 'Activities',
    summary: 'Get an activity',
    permission: P.ACTIVITIES_READ,
    params: idParamSchema,
    idempotency: 'none',
    status: 200,
    response: loose,
    run: (req) => getActivity(ctx(req), id(req)),
  },
  {
    path: '/activities/:id/signups',
    method: 'get',
    operationId: 'listActivitySignups',
    tag: 'Activities',
    summary: 'List the sign-ups of an activity',
    permission: P.SIGNUPS_READ,
    params: idParamSchema,
    idempotency: 'none',
    status: 200,
    response: listOf(loose),
    run: async (req) => ({ items: await listSignups(ctx(req), id(req)) }),
  },
  {
    path: '/activities/:id/signups',
    method: 'post',
    operationId: 'createActivitySignup',
    tag: 'Activities',
    summary: 'Sign a person up for an activity',
    description: 'Paid activities raise a charge; send an `Idempotency-Key` to make retries safe.',
    permission: P.SIGNUPS_MANAGE,
    params: idParamSchema,
    body: createSignupSchema,
    idempotency: 'optional',
    status: 201,
    response: loose,
    run: (req) => createSignup(ctx(req), id(req), req.body),
  },

  // --- legacy member endpoints (kept for existing integrations) ----------------------------------------
  {
    path: '/members',
    method: 'get',
    operationId: 'listMembers',
    tag: 'Legacy',
    summary: 'List members (legacy; use /persons)',
    permission: P.MEMBERS_READ,
    deprecated: true,
    query: memberListQuerySchema,
    idempotency: 'none',
    status: 200,
    response: pageOf(loose),
    run: (req) => {
      const q = query<Parameters<typeof listMembers>[1]>(req);
      const tiers = tierLimit(ctx(req));
      if (!tiers) return listMembers(ctx(req), q);
      const limit = { field: 'tierId' as const, op: 'in' as const, value: tiers };
      return listMembers(ctx(req), { ...q, filter: q.filter ? { and: [q.filter, limit] } : limit });
    },
  },
  {
    path: '/members/:id',
    method: 'get',
    operationId: 'getMember',
    tag: 'Legacy',
    summary: 'Get a member (legacy; use /persons/{id})',
    permission: P.MEMBERS_READ,
    deprecated: true,
    params: idParamSchema,
    idempotency: 'none',
    status: 200,
    response: loose,
    run: async (req) => {
      await assertPersonVisible(ctx(req), id(req));
      return getMember(ctx(req), id(req));
    },
  },
  {
    path: '/members',
    method: 'post',
    operationId: 'createMember',
    tag: 'Legacy',
    summary: 'Submit a membership application (legacy)',
    permission: P.MEMBERS_WRITE,
    deprecated: true,
    body: memberSignupSchema,
    idempotency: 'optional',
    status: 201,
    response: loose,
    run: (req) => {
      if (tierLimit(ctx(req))) {
        throw new ForbiddenError('Keys limited to membership types must use POST /persons');
      }
      return signUp(ctx(req), req.body);
    },
  },
];
