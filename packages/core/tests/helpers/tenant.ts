import { SYSTEM_ROLES, type Permission } from '@memberadmin/contracts';
import { getBaseClient, purgeTenant, systemClient } from '@memberadmin/database';
import { registerPorts } from '../../src/ports';
import type { Actor, ServiceContext, TenantContext } from '../../src/context';

/** Adapters that record instead of reaching out. */
export const sentEmails: Array<{ to: string; template?: string }> = [];

export function registerTestPorts(): void {
  registerPorts({
    email: {
      async send(message) {
        sentEmails.push({ to: message.to });
        return { providerMessageId: `test-${sentEmails.length}` };
      },
    },
    storage: {
      async put() {},
      async signedUrl(key) {
        return `/test/${key}`;
      },
      publicUrl(key) {
        return `/test/${key}`;
      },
      async delete() {},
      async get() {
        return Buffer.from('');
      },
    },
    payments: {
      async createPayment() {
        throw new Error('not used in these tests');
      },
      async getPayment() {
        throw new Error('not used in these tests');
      },
      async createCustomer() {
        throw new Error('not used in these tests');
      },
      async createRefund() {
        throw new Error('not used in these tests');
      },
      async listRefunds() {
        throw new Error('not used in these tests');
      },
    },
    verification: {
      async verify() {
        return { verified: true };
      },
    },
  });
}

export async function databaseReachable(): Promise<boolean> {
  try {
    await getBaseClient().$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

export interface TestTenant {
  tenant: TenantContext;
  boardMemberId: string;
  boardCtx: ServiceContext;
  memberCtx(memberId: string): ServiceContext;
  createMember(email: string): Promise<string>;
  cleanup(): Promise<void>;
}

/** Creates a throwaway association, isolated from every other test run. */
export async function createTestTenant(slug: string): Promise<TestTenant> {
  const db = systemClient();
  const unique = `${slug}-${Date.now().toString(36)}`;

  const created = await db.tenant.create({
    data: {
      slug: unique,
      name: `Test ${unique}`,
      contactEmail: `board@${unique}.test`,
      status: 'ACTIVE',
      requiresApproval: false,
      roles: {
        create: SYSTEM_ROLES.map((role) => ({
          key: role.key,
          name: role.name,
          permissions: role.permissions,
          isSystem: true,
          isDefault: role.isDefault ?? false,
        })),
      },
    },
    select: {
      id: true,
      slug: true,
      name: true,
      timezone: true,
      locale: true,
      currency: true,
      requiresApproval: true,
    },
  });

  const tenant: TenantContext = created;

  async function createMember(email: string): Promise<string> {
    const member = await systemClient().member.create({
      data: {
        tenantId: tenant.id,
        email,
        firstName: email.split('@')[0]!,
        lastName: 'Tester',
        status: 'ACTIVE',
        joinedAt: new Date(),
      },
      select: { id: true },
    });
    return member.id;
  }

  // A real row: activities record who created them, so a fictitious id would
  // trip the foreign key rather than test anything useful.
  const boardMemberId = await createMember(`board@${unique}.test`);
  const boardActor: Actor = {
    type: 'MEMBER',
    memberId: boardMemberId,
    label: 'Board',
    roles: ['board'],
    permissions: SYSTEM_ROLES.find((role) => role.key === 'board')!.permissions as Permission[],
    sessionId: 'test',
  };

  return {
    tenant,
    boardMemberId,
    boardCtx: { tenant, actor: boardActor, requestId: 'test' },
    memberCtx: (memberId: string) => ({
      tenant,
      requestId: 'test',
      actor: {
        type: 'MEMBER',
        memberId,
        label: 'Member',
        roles: ['member'],
        permissions: [],
        sessionId: 'test',
      },
    }),
    createMember,
    cleanup: () => purgeTenant(tenant.id),
  };
}
