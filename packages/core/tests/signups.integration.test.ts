import { forTenant } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createActivity, publishActivity } from '../src/services/activity-service';
import { cancelSignup, createSignup } from '../src/services/signup-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

/**
 * Integration tests for the one piece of genuinely concurrent logic in the
 * system: who gets the last seat. They need PostgreSQL and Redis, and skip
 * themselves when those are not running so `npm test` stays useful without
 * Docker.
 */
const available = await databaseReachable();

describe.skipIf(!available)('activity capacity and waiting list', () => {
  let ctx: TestTenant;

  beforeAll(async () => {
    registerTestPorts();
    ctx = await createTestTenant('signups');
  });

  afterAll(async () => {
    await ctx?.cleanup();
  });

  async function publishedActivity(capacity: number | null, waitlistEnabled = true) {
    const activity = await createActivity(ctx.boardCtx, {
      title: 'Test training',
      startsAt: new Date(Date.now() + 86_400_000),
      endsAt: new Date(Date.now() + 86_400_000 + 3_600_000),
      timezone: 'Europe/Amsterdam',
      allDay: false,
      capacity,
      waitlistEnabled,
      requiresPayment: false,
      visibility: 'MEMBERS',
      collectAvailability: false,
    } as never);
    await publishActivity(ctx.boardCtx, activity.id);
    return activity.id;
  }

  it('gives the last seat to exactly one of two simultaneous signups', async () => {
    const activityId = await publishedActivity(1);
    const [a, b] = await Promise.all([
      ctx.createMember(`a-${Date.now()}@t.test`),
      ctx.createMember(`b-${Date.now()}@t.test`),
    ]);

    // The real race: both requests read the counter before either writes.
    const results = await Promise.all([
      createSignup(ctx.memberCtx(a), activityId, { guestCount: 0 }),
      createSignup(ctx.memberCtx(b), activityId, { guestCount: 0 }),
    ]);

    const statuses = results.map((result) => result.status).sort();
    expect(statuses).toEqual(['REGISTERED', 'WAITLISTED']);

    const activity = await forTenant(ctx.tenant.id).activity.findUniqueOrThrow({
      where: { id: activityId },
      select: { registeredCount: true, waitlistCount: true },
    });
    expect(activity.registeredCount).toBe(1);
    expect(activity.waitlistCount).toBe(1);
  });

  it('promotes the first person on the list when a seat frees up', async () => {
    const activityId = await publishedActivity(1);
    const first = await ctx.createMember(`first-${Date.now()}@t.test`);
    const second = await ctx.createMember(`second-${Date.now()}@t.test`);
    const third = await ctx.createMember(`third-${Date.now()}@t.test`);

    await createSignup(ctx.memberCtx(first), activityId, { guestCount: 0 });
    const secondResult = await createSignup(ctx.memberCtx(second), activityId, { guestCount: 0 });
    const thirdResult = await createSignup(ctx.memberCtx(third), activityId, { guestCount: 0 });
    expect(secondResult.waitlistPosition).toBe(1);
    expect(thirdResult.waitlistPosition).toBe(2);

    await cancelSignup(ctx.memberCtx(first), activityId, first);

    const db = forTenant(ctx.tenant.id);
    const signups = await db.activitySignup.findMany({
      where: { activityId },
      select: { memberId: true, status: true, waitlistPosition: true },
    });
    const byMember = new Map(signups.map((signup) => [signup.memberId, signup]));

    expect(byMember.get(first)!.status).toBe('CANCELLED');
    expect(byMember.get(second)!.status).toBe('REGISTERED');
    // Positions stay contiguous, so the third person is now next in line.
    expect(byMember.get(third)!.waitlistPosition).toBe(1);

    const activity = await db.activity.findUniqueOrThrow({
      where: { id: activityId },
      select: { registeredCount: true, waitlistCount: true },
    });
    expect(activity).toEqual({ registeredCount: 1, waitlistCount: 1 });
  });

  it('counts guests against capacity', async () => {
    const activityId = await publishedActivity(3);
    const host = await ctx.createMember(`host-${Date.now()}@t.test`);
    const late = await ctx.createMember(`late-${Date.now()}@t.test`);

    await createSignup(ctx.memberCtx(host), activityId, { guestCount: 2 });
    const result = await createSignup(ctx.memberCtx(late), activityId, { guestCount: 0 });

    expect(result.status).toBe('WAITLISTED');
  });

  it('refuses the signup outright when there is no waiting list', async () => {
    const activityId = await publishedActivity(1, false);
    const taken = await ctx.createMember(`taken-${Date.now()}@t.test`);
    const late = await ctx.createMember(`late2-${Date.now()}@t.test`);

    await createSignup(ctx.memberCtx(taken), activityId, { guestCount: 0 });
    await expect(
      createSignup(ctx.memberCtx(late), activityId, { guestCount: 0 }),
    ).rejects.toMatchObject({ code: 'activity.capacity_reached' });
  });

  it('rejects a second signup from the same member', async () => {
    const activityId = await publishedActivity(null);
    const member = await ctx.createMember(`dup-${Date.now()}@t.test`);

    await createSignup(ctx.memberCtx(member), activityId, { guestCount: 0 });
    await expect(
      createSignup(ctx.memberCtx(member), activityId, { guestCount: 0 }),
    ).rejects.toMatchObject({ code: 'signup.already_registered' });
  });

  it('will not sign anyone up for a draft activity', async () => {
    const activity = await createActivity(ctx.boardCtx, {
      title: 'Unpublished',
      startsAt: new Date(Date.now() + 86_400_000),
      endsAt: new Date(Date.now() + 90_000_000),
      timezone: 'Europe/Amsterdam',
      allDay: false,
      capacity: null,
      waitlistEnabled: true,
      requiresPayment: false,
      visibility: 'MEMBERS',
      collectAvailability: false,
    } as never);
    const member = await ctx.createMember(`draft-${Date.now()}@t.test`);

    await expect(
      createSignup(ctx.memberCtx(member), activity.id, { guestCount: 0 }),
    ).rejects.toMatchObject({ code: 'activity.not_open' });
  });
});
