import { forTenant, systemClient } from '@memberadmin/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getMember, listMembers } from '../src/services/member-service';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

/**
 * The isolation guarantee, tested from the outside.
 *
 * These assertions are the reason the application connects as an unprivileged
 * role: if someone reconnects it as the schema owner or a superuser, every
 * expectation below fails.
 */
const available = await databaseReachable();

describe.skipIf(!available)('tenant isolation', () => {
  let alpha: TestTenant;
  let beta: TestTenant;
  let betaMemberId: string;

  beforeAll(async () => {
    registerTestPorts();
    alpha = await createTestTenant('alpha');
    beta = await createTestTenant('beta');
    betaMemberId = await beta.createMember(`beta-${Date.now()}@t.test`);
    await alpha.createMember(`alpha-${Date.now()}@t.test`);
  });

  afterAll(async () => {
    await alpha?.cleanup();
    await beta?.cleanup();
  });

  it('lists only its own members', async () => {
    const page = await listMembers(alpha.boardCtx, {
      limit: 50,
      sort: 'lastName',
      direction: 'asc',
    });
    // The board member created by the fixture plus the one added below.
    expect(page.items).toHaveLength(2);
    expect(page.items.every((member) => member.email.includes('alpha'))).toBe(true);
  });

  it("cannot read another association's member by id, even knowing the id", async () => {
    // The id is a valid uuid that exists — only the tenant differs.
    await expect(getMember(alpha.boardCtx, betaMemberId)).rejects.toMatchObject({
      status: 404,
    });
  });

  it('hides the row at the database level, not just in the query filter', async () => {
    const asAlpha = forTenant(alpha.tenant.id);
    const found = await asAlpha.member.findUnique({
      where: { id: betaMemberId },
      select: { id: true },
    });
    // Prisma issued an unfiltered `findUnique`; RLS is what returns nothing.
    expect(found).toBeNull();
  });

  it('refuses to write a row belonging to another tenant', async () => {
    const asAlpha = forTenant(alpha.tenant.id);
    await expect(
      asAlpha.member.create({
        data: {
          tenantId: beta.tenant.id,
          email: `cross-${Date.now()}@t.test`,
          firstName: 'Cross',
          lastName: 'Tenant',
        },
      }),
    ).rejects.toThrow();
  });

  it("cannot update another tenant's row", async () => {
    const asAlpha = forTenant(alpha.tenant.id);
    const result = await asAlpha.member.updateMany({
      where: { id: betaMemberId },
      data: { lastName: 'Hacked' },
    });
    expect(result.count).toBe(0);

    const untouched = await systemClient().member.findUniqueOrThrow({
      where: { id: betaMemberId },
      select: { lastName: true },
    });
    expect(untouched.lastName).toBe('Tester');
  });

  it('sees everything again through the system client, which is the escape hatch jobs use', async () => {
    const both = await systemClient().member.findMany({
      where: { tenantId: { in: [alpha.tenant.id, beta.tenant.id] } },
      select: { id: true },
    });
    expect(both.length).toBe(4);
  });
});
