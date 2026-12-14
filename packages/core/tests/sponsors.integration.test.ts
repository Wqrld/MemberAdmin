import { sponsorSchema, sponsorUpdateSchema } from '@memberadmin/contracts';
import { systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ForbiddenError } from '../src/errors';
import { getTenantBootstrap } from '../src/services/tenant-service';
import {
  createSponsor,
  deleteSponsor,
  listSponsors,
  updateSponsor,
} from '../src/services/sponsor-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

describe('sponsor contract', () => {
  const base = { name: 'Bakkerij Bloem' };

  it('accepts web links only', () => {
    expect(sponsorSchema.safeParse({ ...base, targetUrl: 'https://bloem.nl' }).success).toBe(true);
    for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://x.nl', 'bloem.nl']) {
      expect(sponsorSchema.safeParse({ ...base, targetUrl: bad }).success, bad).toBe(false);
    }
  });

  it('rejects an end date before the start date, on create and on update', () => {
    const window = { startsAt: '2027-02-01', endsAt: '2027-01-01' };
    expect(sponsorSchema.safeParse({ ...base, ...window }).success).toBe(false);
    expect(sponsorUpdateSchema.safeParse(window).success).toBe(false);
    expect(
      sponsorUpdateSchema.safeParse({ startsAt: '2027-01-01', endsAt: '2027-01-01' }).success,
    ).toBe(true);
  });

  it('defaults to the footer and rejects unknown placements', () => {
    expect(sponsorSchema.parse(base).placement).toBe('footer');
    expect(sponsorSchema.safeParse({ ...base, placement: 'popup' }).success).toBe(false);
  });
});

const available = await databaseReachable();

describe.skipIf(!available)('sponsor service', () => {
  let t: TestTenant;
  let other: TestTenant;
  let memberId: string;

  const upload = async (tenant: TestTenant, overrides: Record<string, unknown> = {}) =>
    (
      await systemClient().fileObject.create({
        data: {
          tenantId: tenant.tenant.id,
          purpose: 'SPONSOR',
          storageKey: `sponsor/${Math.random().toString(36).slice(2)}/logo.png`,
          filename: 'logo.png',
          contentType: 'image/png',
          sizeBytes: 10,
          checksum: 'x',
          isPublic: true,
          ...overrides,
        },
      })
    ).id;

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('sponsors');
    other = await createTestTenant('sponsors-other');
    memberId = await t.createMember('lid@sponsors.test');
  });
  afterAll(async () => {
    await t?.cleanup();
    await other?.cleanup();
  });

  it('creates a sponsor with a resolved image URL and lists it', async () => {
    const imageFileId = await upload(t);
    const created = await createSponsor(
      t.boardCtx,
      sponsorSchema.parse({ name: 'Bloem', imageFileId, weight: 100 }),
    );
    expect(created.imageUrl).toMatch(/^\/test\/sponsor\//);
    expect(created.placement).toBe('footer');

    const page = await listSponsors(t.boardCtx, { limit: 10 });
    expect(page.items.map((s) => s.id)).toContain(created.id);
  });

  it('requires settings:manage', async () => {
    await expect(listSponsors(t.memberCtx(memberId), { limit: 10 })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      createSponsor(t.memberCtx(memberId), sponsorSchema.parse({ name: 'X' })),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuses images that are not this tenant's live public SPONSOR upload of a raster type", async () => {
    const make = (imageFileId: string) =>
      createSponsor(t.boardCtx, sponsorSchema.parse({ name: 'Bad', imageFileId }));
    await expect(make(await upload(other))).rejects.toMatchObject({ code: 'validation_failed' }); // other tenant
    await expect(make(await upload(t, { purpose: 'LOGO' }))).rejects.toMatchObject({
      code: 'validation_failed',
    });
    await expect(make(await upload(t, { contentType: 'image/svg+xml' }))).rejects.toMatchObject({
      code: 'validation_failed',
    });
    await expect(make(await upload(t, { deletedAt: new Date() }))).rejects.toMatchObject({
      code: 'validation_failed',
    });
  });

  it('checks the merged window on a partial update', async () => {
    const s = await createSponsor(
      t.boardCtx,
      sponsorSchema.parse({ name: 'Window', startsAt: '2027-03-01', endsAt: '2027-04-01' }),
    );
    await expect(
      updateSponsor(t.boardCtx, s.id, { endsAt: new Date('2027-02-01') }),
    ).rejects.toMatchObject({
      code: 'validation_failed',
    });
    const ok = await updateSponsor(
      t.boardCtx,
      s.id,
      sponsorUpdateSchema.parse({ endsAt: '2027-05-01' }),
    );
    expect(ok.endsAt).toMatch(/^2027-05-01/);
  });

  it('removes the old image when it is replaced or the sponsor is deleted', async () => {
    const db = systemClient();
    const first = await upload(t);
    const second = await upload(t);
    const s = await createSponsor(
      t.boardCtx,
      sponsorSchema.parse({ name: 'Images', imageFileId: first }),
    );

    await updateSponsor(t.boardCtx, s.id, { imageFileId: second });
    expect((await db.fileObject.findUnique({ where: { id: first } }))?.deletedAt).not.toBeNull();
    expect((await db.fileObject.findUnique({ where: { id: second } }))?.deletedAt).toBeNull();

    await updateSponsor(t.boardCtx, s.id, { name: 'Images 2' }); // untouched image survives
    expect((await db.fileObject.findUnique({ where: { id: second } }))?.deletedAt).toBeNull();

    await deleteSponsor(t.boardCtx, s.id);
    expect((await db.fileObject.findUnique({ where: { id: second } }))?.deletedAt).not.toBeNull();
    await expect(deleteSponsor(t.boardCtx, s.id)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('shows only sponsors inside their window on the public bootstrap', async () => {
    const day = 86_400_000;
    const at = (offset: number) => new Date(Date.now() + offset * day);
    await createSponsor(
      t.boardCtx,
      sponsorSchema.parse({ name: 'Live-now', startsAt: at(-1), endsAt: at(1) }),
    );
    await createSponsor(t.boardCtx, sponsorSchema.parse({ name: 'Future', startsAt: at(5) }));
    await createSponsor(t.boardCtx, sponsorSchema.parse({ name: 'Past', endsAt: at(-5) }));

    const names = (await getTenantBootstrap(t.tenant)).sponsors.map((s) => s.name);
    expect(names).toContain('Live-now');
    expect(names).not.toContain('Future');
    expect(names).not.toContain('Past');
  });
});
