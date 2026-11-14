import { randomUUID } from 'node:crypto';
import { PERMISSIONS, type Permission } from '@memberadmin/contracts';
import { forTenant, systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import { encryptSecret } from '../src/security/crypto';
import { loadEnv } from '../src/config/env';
import {
  createPerson,
  createPersonMembership,
  decidePublicApplication,
  getPerson,
  listApplications,
  listMembershipTypes,
  listPersons,
  listPersonSubresource,
  listPublicGroups,
  listPublicInvoices,
} from '../src/public-api/service';
import { createTier } from '../src/services/tier-service';
import { signUp } from '../src/services/member-service';
import { createWebhookEndpoint, relayOutboxEvents } from '../src/services/webhook-service';
import {
  listWebhookDeliveries,
  redeliverWebhook,
} from '../src/services/webhook-management-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();

const P = PERMISSIONS;
const keyCtx = (
  t: TestTenant,
  permissions: Permission[],
  membershipTierIds: string[] = [],
): ServiceContext => ({
  tenant: t.tenant,
  requestId: 'test',
  actor: { type: 'API_KEY', apiKeyId: randomUUID(), label: 'key', permissions, membershipTierIds },
});

const list = { limit: 100, sort: 'lastName', direction: 'asc' } as const;

describe.skipIf(!available)('public API services', () => {
  let t: TestTenant;
  let tierA: string;
  let tierB: string;
  const stamp = Date.now();
  const email = (n: string) => `${n}-${stamp}@v1.test`;

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('v1');
    const mk = async (name: string) =>
      (
        await createTier(t.boardCtx, {
          name,
          priceCents: 1000,
          currency: 'EUR',
          billingInterval: 'YEARLY',
          selfServe: name === 'A',
          requiresApproval: true,
          requiresStudentVerification: false,
          position: 0,
        })
      ).id;
    tierA = await mk('A');
    tierB = await mk('B');
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  const reader = [P.MEMBERS_READ, P.PAYMENTS_READ];
  const writer = [P.MEMBERS_READ, P.MEMBERS_WRITE, P.MEMBERSHIPS_MANAGE, P.MEMBERS_APPROVE];

  it('creates persons, nests memberships, and hides internal fields', async () => {
    const ctx = keyCtx(t, writer);
    const created = await createPerson(ctx, {
      email: email('anna'),
      firstName: 'Anna',
      lastName: 'Aa',
      status: 'ACTIVE',
      tierId: tierA,
    });
    expect(created).toMatchObject({ email: email('anna'), status: 'ACTIVE' });
    expect(Object.keys(created)).not.toContain('internalNotes');
    expect(Object.keys(created)).not.toContain('iban');

    const full = await getPerson(ctx, created.id!, {
      expand: ['memberships', 'groups', 'consents', 'customFields'],
    });
    expect(full.memberships).toHaveLength(1);
    expect(full.memberships![0]).toMatchObject({
      tierId: tierA,
      tierName: 'A',
      personId: created.id,
    });
    expect(full.groups).toEqual([]);

    const sparse = await getPerson(ctx, created.id!, { fields: ['email'] });
    expect(sparse).toEqual({ id: created.id, email: email('anna') });
    await expect(getPerson(ctx, created.id!, { expand: ['nope'] })).rejects.toThrow(
      /Unknown expand/,
    );
    await expect(getPerson(ctx, created.id!, { fields: ['iban'] })).rejects.toThrow(
      /Unknown fields/,
    );
  });

  it('enforces permissions', async () => {
    const none = keyCtx(t, []);
    await expect(listPersons(none, { ...list })).rejects.toThrow(/members:read/);
    await expect(listPublicInvoices(keyCtx(t, [P.MEMBERS_READ]), { limit: 10 })).rejects.toThrow(
      /payments:read/,
    );
    await expect(
      createPerson(keyCtx(t, [P.MEMBERS_READ]), {
        email: email('x'),
        firstName: 'X',
        lastName: 'Y',
        status: 'ACTIVE',
      }),
    ).rejects.toThrow(/members:write/);
    // a tier needs memberships:manage on top of members:write
    await expect(
      createPerson(keyCtx(t, [P.MEMBERS_WRITE]), {
        email: email('y'),
        firstName: 'Y',
        lastName: 'Y',
        status: 'ACTIVE',
        tierId: tierA,
      }),
    ).rejects.toThrow(/memberships:manage/);
  });

  it('restricts tier-limited keys to persons of those tiers', async () => {
    const full = keyCtx(t, writer);
    const b = await createPerson(full, {
      email: email('bob'),
      firstName: 'Bob',
      lastName: 'Bb',
      status: 'ACTIVE',
      tierId: tierB,
    });
    const noTier = await createPerson(full, {
      email: email('cy'),
      firstName: 'Cy',
      lastName: 'Cc',
      status: 'ACTIVE',
    });

    const limited = keyCtx(t, writer, [tierA]);
    const seen = await listPersons(limited, { ...list });
    const emails = seen.items.map((p) => p.email);
    expect(emails).toContain(email('anna'));
    expect(emails).not.toContain(email('bob'));
    expect(emails).not.toContain(email('cy'));

    await expect(getPerson(limited, b.id!)).rejects.toThrow(/not found/i);
    await expect(getPerson(limited, noTier.id!)).rejects.toThrow(/not found/i);
    // may only create inside its tiers
    await expect(
      createPerson(limited, {
        email: email('dd'),
        firstName: 'D',
        lastName: 'D',
        status: 'ACTIVE',
        tierId: tierB,
      }),
    ).rejects.toThrow(/allowed membership types/);
    await expect(
      createPerson(limited, {
        email: email('ee'),
        firstName: 'E',
        lastName: 'E',
        status: 'ACTIVE',
      }),
    ).rejects.toThrow(/allowed membership types/);
    await expect(listPersonSubresource(limited, b.id!, 'memberships')).rejects.toThrow(
      /not found/i,
    );

    const tiers = await listMembershipTypes(limited, { limit: 50, includeArchived: false });
    expect(tiers.items.map((x) => x.id)).toEqual([tierA]);
    // unrestricted key sees non-public tier B too (selfServe false)
    const all = await listMembershipTypes(full, { limit: 50, includeArchived: false });
    expect(all.items.find((x) => x.id === tierB)).toMatchObject({ selfServe: false });

    await expect(
      createPersonMembership(limited, b.id!, { tierId: tierA, openCharge: false }),
    ).rejects.toThrow(/not found/i);
  });

  it('filters with the filter language, simple params and as_of', async () => {
    const ctx = keyCtx(t, writer);
    const a = await listPersons(ctx, {
      ...list,
      filter: { field: 'email', op: 'startsWith', value: 'bob-' },
    });
    expect(a.items.map((p) => p.email)).toEqual([email('bob')]);

    const byTier = await listPersons(ctx, { ...list, tierId: tierB });
    expect(byTier.items.map((p) => p.email)).toEqual([email('bob')]);

    const past = await listPersons(ctx, { ...list, as_of: new Date('2001-01-01') });
    expect(past.items).toHaveLength(0);

    const paged = await listPersons(ctx, { ...list, limit: 1, fields: ['email'] });
    expect(paged.items).toHaveLength(1);
    expect(paged.nextCursor).toBeTruthy();
    const next = await listPersons(ctx, {
      ...list,
      limit: 1,
      cursor: paged.nextCursor!,
      fields: ['email'],
    });
    expect(next.items[0]!.id).not.toBe(paged.items[0]!.id);
  });

  it('masks IBANs in mandates unless payments:manage', async () => {
    const full = keyCtx(t, writer);
    const p = await createPerson(full, {
      email: email('dora'),
      firstName: 'Dora',
      lastName: 'Dd',
      status: 'ACTIVE',
    });
    const iban = 'NL91ABNA0417164300';
    await systemClient().sepaMandate.create({
      data: {
        tenantId: t.tenant.id,
        memberId: p.id!,
        reference: `MNDT-${stamp}`,
        ibanEncrypted: new Uint8Array(encryptSecret(iban, loadEnv().ENCRYPTION_KEY)),
        ibanHash: `h-${stamp}`,
        accountHolder: 'D. Dd',
        signedAt: new Date(),
        signedVia: 'PAPER',
      },
    });
    const masked = (await listPersonSubresource(keyCtx(t, reader), p.id!, 'mandates'))
      .items as Array<{
      iban: string | null;
      ibanMasked: string;
    }>;
    expect(masked[0]!.iban).toBeNull();
    expect(masked[0]!.ibanMasked).not.toContain('0417164300');
    const clear = (
      await listPersonSubresource(keyCtx(t, [...reader, P.PAYMENTS_MANAGE]), p.id!, 'mandates')
    ).items as Array<{
      iban: string | null;
    }>;
    expect(clear[0]!.iban).toBe(iban);
    // expand=mandates needs payments:read
    await expect(
      getPerson(keyCtx(t, [P.MEMBERS_READ]), p.id!, { expand: ['mandates'] }),
    ).rejects.toThrow(/payments:read/);
    // no raw internals in the DTO
    expect(Object.keys(masked[0] as object)).not.toContain('ibanEncrypted');
  });

  it('lists and decides applications', async () => {
    const applicant = await signUp(
      { tenant: t.tenant, actor: { type: 'ANONYMOUS', label: 'anon' }, requestId: 'r' },
      {
        email: email('apply'),
        firstName: 'Apply',
        lastName: 'Er',
        tierId: tierA,
        motivation: 'because',
        acceptTerms: true,
      },
    );
    expect(applicant.status).toBe('PENDING_APPROVAL');
    const ctx = keyCtx(t, writer);
    const pending = await listApplications(ctx, {
      limit: 50,
      status: 'PENDING',
      expand: ['person'],
    });
    const app = pending.items.find((a) => a.personId === applicant.memberId)!;
    expect(app).toMatchObject({ status: 'PENDING', motivation: 'because', requestedTierId: tierA });
    expect(app.person?.email).toBe(email('apply'));

    // a key limited to the other tier cannot see or decide it
    const otherTier = keyCtx(t, writer, [tierB]);
    expect(
      (await listApplications(otherTier, { limit: 50, status: 'PENDING' })).items.some(
        (a) => a.id === app.id,
      ),
    ).toBe(false);
    await expect(decidePublicApplication(otherTier, app.id!, 'APPROVED', {})).rejects.toThrow(
      /not found/i,
    );

    await expect(
      decidePublicApplication(keyCtx(t, [P.MEMBERS_READ]), app.id!, 'APPROVED', {}),
    ).rejects.toThrow(/members:approve/);
    const decided = await decidePublicApplication(ctx, app.id!, 'APPROVED', {});
    expect(decided.status).toBe('APPROVED');
    const person = await getPerson(ctx, applicant.memberId, { expand: ['memberships'] });
    expect(person.status).toBe('ACTIVE');
    expect(person.memberships).toHaveLength(1);
    // deciding twice is a conflict, not a second membership
    await expect(decidePublicApplication(ctx, app.id!, 'APPROVED', {})).rejects.toThrow();
  });

  it('lists groups with member counts', async () => {
    const groups = await listPublicGroups(keyCtx(t, reader), { limit: 50 });
    expect(Array.isArray(groups.items)).toBe(true);
  });

  it('emits integration events through the outbox and keeps a delivery log with redelivery', async () => {
    const endpoint = await createWebhookEndpoint(t.boardCtx, {
      url: 'http://127.0.0.1:9/never',
      eventTypes: [
        'person.created',
        'application.submitted',
        'membership.changed',
        'consent.changed',
      ],
    });
    const full = keyCtx(t, writer);
    const p = await createPerson(full, {
      email: email('evt'),
      firstName: 'Evt',
      lastName: 'Ee',
      status: 'ACTIVE',
      tierId: tierA,
    });
    await signUp(
      { tenant: t.tenant, actor: { type: 'ANONYMOUS', label: 'anon' }, requestId: 'r' },
      { email: email('evt2'), firstName: 'Evt', lastName: 'Two', tierId: tierA, acceptTerms: true },
    );

    const relayed = await relayOutboxEvents(t.tenant.id);
    expect(relayed.deliveries).toBeGreaterThanOrEqual(3);
    const deliveries = await listWebhookDeliveries(t.boardCtx, endpoint.id, { limit: 50 });
    const types = deliveries.items.map((d) => d.eventType);
    expect(types).toContain('person.created');
    expect(types).toContain('membership.changed');
    expect(types).toContain('application.submitted');
    const changed = deliveries.items.find((d) => d.eventType === 'membership.changed')!;
    expect(changed.payloadExcerpt).toContain('"change":"started"');
    expect(changed).toMatchObject({ status: 'PENDING', attempts: 0, responseStatus: null });
    expect(deliveries.items.every((d) => d.endpointId === endpoint.id)).toBe(true);
    expect(p.id).toBeTruthy();

    // filter by status / event type
    const only = await listWebhookDeliveries(t.boardCtx, endpoint.id, {
      limit: 50,
      eventType: 'person.created',
    });
    expect(only.items.every((d) => d.eventType === 'person.created')).toBe(true);

    // redeliver resets the attempt budget (even for an exhausted delivery)
    await forTenant(t.tenant.id).webhookDelivery.update({
      where: { id: changed.id },
      data: { status: 'EXHAUSTED', attempt: 8, error: 'HTTP 500' },
    });
    const again = await redeliverWebhook(t.boardCtx, endpoint.id, changed.id);
    expect(again).toMatchObject({ status: 'PENDING', attempts: 0, error: null });
    // wrong endpoint -> not found; needs webhooks:manage
    await expect(redeliverWebhook(t.boardCtx, p.id!, changed.id)).rejects.toThrow(/not found/i);
    await expect(
      listWebhookDeliveries(keyCtx(t, writer), endpoint.id, { limit: 5 }),
    ).rejects.toThrow(/webhooks:manage/);
  });
});
