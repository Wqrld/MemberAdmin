import { z } from 'zod';
import { isModuleAvailable, type ModuleKey } from './modules';
import type { Release } from './release';

/**
 * The domain event catalogue.
 *
 * These names are a public contract twice over: they are the webhook event
 * types third parties subscribe to, and they are the routing keys of the
 * internal queue. Adding is safe; renaming is a breaking change.
 */
export const EVENT_TYPES = [
  'member.created',
  'member.updated',
  'member.approved',
  'member.rejected',
  'member.deleted',
  'member.trashed',
  'member.restored',
  'resignation.requested',
  'resignation.decided',
  'consent.given',
  'consent.withdrawn',

  'activity.created',
  'activity.updated',
  'activity.published',
  'activity.cancelled',

  'signup.created',
  'signup.waitlisted',
  'signup.promoted',
  'signup.cancelled',

  'charge.created',
  'payment.received',
  'payment.failed',
  'payment.refunded',
  'payment.reversed',

  'invoice.created',
  'invoice.paid',
  'invoice.voided',
  'invoice.credited',
  'billing_run.completed',
  'mandate.signed',
  'mandate.revoked',
  'collection.created',
  'collection.submitted',
  'bank_line.matched',

  'membership.started',
  'membership.renewed',
  'membership.expired',
  'membership.cancelled',

  'committee.created',
  'committee.updated',
  'committee.deleted',

  // Integration-facing events (B5). Emitted next to the internal events above:
  // see EVENT_ALIASES and docs/public-api.md for the mapping.
  'person.created',
  'person.updated',
  'person.deleted',
  'application.submitted',
  'application.decided',
  'consent.changed',
  'membership.changed',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

/**
 * Integration-facing events fan out from internal ones: when a service
 * publishes the key, a subscriber to any of the values also receives it (an
 * endpoint subscribed to several names for one occurrence gets one delivery,
 * typed by the first name in this list that it subscribed to).
 * `payload.event` states what happened for the coarser names.
 */
export const EVENT_ALIASES: Partial<Record<EventType, EventType[]>> = {
  'member.created': ['person.created'],
  'member.updated': ['person.updated'],
  'member.deleted': ['person.deleted'],
  'member.approved': ['application.decided'],
  'member.rejected': ['application.decided'],
  'consent.given': ['consent.changed'],
  'consent.withdrawn': ['consent.changed'],
  'membership.started': ['membership.changed'],
  'membership.renewed': ['membership.changed'],
  'membership.expired': ['membership.changed'],
  'membership.cancelled': ['membership.changed'],
};

/**
 * The names an internal event is deliverable under (itself first), each with
 * the payload it carries under that name. Aliases add a discriminator:
 * `decision` (application.decided), `given` (consent.changed),
 * `change` (membership.changed).
 */
export function expandEvent(
  type: string,
  payload: Record<string, unknown>,
): Array<{ type: string; data: Record<string, unknown> }> {
  const out = [{ type, data: payload }];
  for (const alias of EVENT_ALIASES[type as EventType] ?? []) {
    let extra: Record<string, unknown> = {};
    if (alias === 'application.decided') {
      extra = { decision: type === 'member.approved' ? 'APPROVED' : 'REJECTED' };
    } else if (alias === 'consent.changed') {
      extra = { given: type === 'consent.given' };
    } else if (alias === 'membership.changed') {
      extra = { change: type.slice('membership.'.length) };
    }
    out.push({ type: alias, data: { ...payload, ...extra } });
  }
  return out;
}

/** Human description of every event type: the catalogue surfaced in docs and the OpenAPI document. */
export const EVENT_DESCRIPTIONS: Record<EventType, string> = {
  'member.created': 'A person was created (sign-up, import or by hand).',
  'member.updated': 'A person record changed; `payload.fields` lists which.',
  'member.approved': 'An application was approved.',
  'member.rejected': 'An application was rejected.',
  'member.deleted': 'A person was anonymised (GDPR erasure).',
  'member.trashed': 'A person was moved to the trash.',
  'member.restored': 'A person was restored from the trash.',
  'resignation.requested': 'A member asked to resign.',
  'resignation.decided': 'A resignation request was approved or rejected.',
  'consent.given': 'A consent was given.',
  'consent.withdrawn': 'A consent was withdrawn.',
  'activity.created': 'An activity was created.',
  'activity.updated': 'An activity changed.',
  'activity.published': 'An activity was published.',
  'activity.cancelled': 'An activity was cancelled.',
  'signup.created': 'A member signed up for an activity.',
  'signup.waitlisted': 'A sign-up landed on the waitlist.',
  'signup.promoted': 'A waitlisted sign-up was promoted.',
  'signup.cancelled': 'A sign-up was cancelled.',
  'charge.created': 'A charge was raised.',
  'payment.received': 'A payment was received.',
  'payment.failed': 'A payment failed.',
  'payment.refunded': 'A payment was refunded.',
  'payment.reversed': 'A payment was reversed (chargeback, storno).',
  'invoice.created': 'An invoice was issued.',
  'invoice.paid': 'An invoice was paid in full.',
  'invoice.voided': 'An invoice was voided.',
  'invoice.credited': 'An invoice was credited.',
  'billing_run.completed': 'A billing run finished.',
  'mandate.signed': 'A SEPA mandate was signed.',
  'mandate.revoked': 'A SEPA mandate was revoked.',
  'collection.created': 'A direct-debit collection batch was created.',
  'collection.submitted': 'A direct-debit collection batch was marked submitted.',
  'bank_line.matched': 'A bank line was matched to an invoice.',
  'membership.started': 'A membership started.',
  'membership.renewed': 'A membership was renewed.',
  'membership.expired': 'A membership expired.',
  'membership.cancelled': 'A membership was cancelled.',
  'committee.created': 'A committee was created.',
  'committee.updated': 'A committee changed.',
  'committee.deleted': 'A committee was archived.',
  'person.created': 'Alias of member.created.',
  'person.updated': 'Alias of member.updated.',
  'person.deleted': 'Alias of member.deleted.',
  'application.submitted': 'A membership application was submitted and awaits a decision.',
  'application.decided': 'An application was approved or rejected (`payload.decision`).',
  'consent.changed': 'A consent was given or withdrawn (`payload.given`).',
  'membership.changed':
    'A membership started, was renewed, cancelled or expired (`payload.change`).',
};
/**
 * The module an event belongs to. Events of a module production mode hides
 * are neither offered for subscription nor delivered. Unlisted events are core.
 */
export const EVENT_MODULES: Partial<Record<EventType, ModuleKey>> = {
  'resignation.requested': 'resignations',
  'resignation.decided': 'resignations',
  'activity.created': 'activities',
  'activity.updated': 'activities',
  'activity.published': 'activities',
  'activity.cancelled': 'activities',
  'signup.created': 'activities',
  'signup.waitlisted': 'activities',
  'signup.promoted': 'activities',
  'signup.cancelled': 'activities',
  'charge.created': 'invoicing',
  'payment.received': 'invoicing',
  'payment.failed': 'invoicing',
  'payment.refunded': 'invoicing',
  'payment.reversed': 'invoicing',
  'invoice.created': 'invoicing',
  'invoice.paid': 'invoicing',
  'invoice.voided': 'invoicing',
  'invoice.credited': 'invoicing',
  'billing_run.completed': 'dues',
  'mandate.signed': 'sepa',
  'mandate.revoked': 'sepa',
  'collection.created': 'sepa',
  'collection.submitted': 'sepa',
  'bank_line.matched': 'bank',
  'committee.created': 'committees',
  'committee.updated': 'committees',
  'committee.deleted': 'committees',
};

/** Whether production mode lets this association see an event (by name). */
export function isEventAvailable(type: string, release: Release): boolean {
  const module = EVENT_MODULES[type as EventType];
  return !module || isModuleAvailable(module, release);
}

/** Events a tenant may subscribe a webhook endpoint to. */
export const webhookEventTypeSchema = z.enum(EVENT_TYPES);

/**
 * Envelope delivered to webhook endpoints. Signed with HMAC-SHA256 over the
 * raw body using the endpoint secret; the signature travels in
 * `X-MemberAdmin-Signature` as `t=<unix>,v1=<hex>`.
 */
export interface WebhookEnvelope<T = Record<string, unknown>> {
  id: string;
  type: EventType;
  /** Association the event belongs to. */
  tenantId: string;
  occurredAt: string;
  data: T;
}

export const eventPayloadSchemas = {
  'member.created': z.object({ memberId: z.string().uuid(), email: z.string() }),
  'member.approved': z.object({
    memberId: z.string().uuid(),
    tierId: z.string().uuid().nullable(),
  }),
  'signup.created': z.object({
    signupId: z.string().uuid(),
    activityId: z.string().uuid(),
    memberId: z.string().uuid(),
    status: z.enum(['REGISTERED', 'WAITLISTED']),
  }),
  'signup.promoted': z.object({
    signupId: z.string().uuid(),
    activityId: z.string().uuid(),
    memberId: z.string().uuid(),
  }),
  'payment.received': z.object({
    paymentId: z.string().uuid(),
    memberId: z.string().uuid().nullable(),
    amountCents: z.number().int(),
    currency: z.string(),
  }),
} as const;
