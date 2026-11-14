import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServiceContext } from '../src/context';
import {
  getSettings,
  getTenantBootstrap,
  loginWithPassword,
  requestPasswordReset,
  setPassword,
  updateSettings,
} from '../src';
import {
  createTestTenant,
  databaseReachable,
  registerTestPorts,
  type TestTenant,
} from './helpers/tenant';

const available = await databaseReachable();

describe.skipIf(!available)('password sign-in setting', () => {
  let t: TestTenant;
  let anon: ServiceContext;
  let email: string;

  beforeAll(async () => {
    registerTestPorts();
    t = await createTestTenant('pwlogin');
    anon = { ...t.boardCtx, actor: { type: 'ANONYMOUS', label: 'anonymous' } } as ServiceContext;
    email = `pw@${t.tenant.slug}.test`;
    const memberId = await t.createMember(email);
    await setPassword(t.boardCtx, memberId, 'correct horse battery');
  });
  afterAll(async () => {
    await t?.cleanup();
  });

  it('is on by default', async () => {
    expect((await getSettings(t.boardCtx)).passwordLoginEnabled).toBe(true);
    expect((await getTenantBootstrap(t.tenant)).features.passwordLogin).toBe(true);
    await expect(
      loginWithPassword(anon, { email, password: 'correct horse battery' }),
    ).resolves.toHaveProperty('sessionToken');
  });

  it('refuses sign-in and resets while off, without touching the password', async () => {
    await updateSettings(t.boardCtx, { passwordLoginEnabled: false });
    expect((await getTenantBootstrap(t.tenant)).features.passwordLogin).toBe(false);
    await expect(
      loginWithPassword(anon, { email, password: 'correct horse battery' }),
    ).rejects.toMatchObject({ status: 403, code: 'password_login_disabled' });
    await expect(requestPasswordReset(anon, { email })).rejects.toMatchObject({
      code: 'password_login_disabled',
    });
  });

  it('restores the stored password when switched back on', async () => {
    await updateSettings(t.boardCtx, { passwordLoginEnabled: true });
    await expect(
      loginWithPassword(anon, { email, password: 'correct horse battery' }),
    ).resolves.toHaveProperty('sessionToken');
  });
});
