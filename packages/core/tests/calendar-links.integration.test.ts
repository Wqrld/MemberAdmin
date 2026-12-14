import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotFoundError } from '../src/errors';
import {
  getOwnCalendarLinks,
  renderCalendarFeed,
  resetOwnCalendarLink,
} from '../src/services/calendar-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();

const tokenOf = (url: string) => /\/api\/calendar\/(.+)\.ics$/.exec(url)![1]!;

describe.skipIf(!available)('calendar links', () => {
  let t: TestTenant;
  let memberId: string;

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('callinks');
    memberId = await t.createMember('cal@example.test');
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('issues two stable links on first use and shows the same ones again', async () => {
    const ctx = t.memberCtx(memberId);
    const first = await getOwnCalendarLinks(ctx);
    expect(first.mine.url).not.toBe(first.all.url);
    expect(await getOwnCalendarLinks(ctx)).toEqual(first);
  });

  it('serves the feed for either link', async () => {
    const links = await getOwnCalendarLinks(t.memberCtx(memberId));
    for (const link of [links.mine, links.all]) {
      expect(await renderCalendarFeed(t.tenant, tokenOf(link.url))).toContain('BEGIN:VCALENDAR');
    }
  });

  it('reset replaces one link and kills the old URL, leaving the other alone', async () => {
    const ctx = t.memberCtx(memberId);
    const before = await getOwnCalendarLinks(ctx);
    const fresh = await resetOwnCalendarLink(ctx, 'mine');

    expect(fresh.url).not.toBe(before.mine.url);
    const after = await getOwnCalendarLinks(ctx);
    expect(after.mine.url).toBe(fresh.url);
    expect(after.all.url).toBe(before.all.url);

    await expect(renderCalendarFeed(t.tenant, tokenOf(before.mine.url))).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(await renderCalendarFeed(t.tenant, tokenOf(fresh.url))).toContain('BEGIN:VCALENDAR');
  });

  it('keeps members separate', async () => {
    const other = await t.createMember('other@example.test');
    const mine = await getOwnCalendarLinks(t.memberCtx(memberId));
    const theirs = await getOwnCalendarLinks(t.memberCtx(other));
    expect(theirs.mine.url).not.toBe(mine.mine.url);
  });
});
