import { ALL_MODULES_ON } from '@memberadmin/contracts';
import { ModuleDisabledError, type TenantContext } from '@memberadmin/core';
import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { moduleGuard } from '../src/middleware/modules';

const tenant = (modules = ALL_MODULES_ON) =>
  ({ id: '00000000-0000-0000-0000-000000000000', modules }) as unknown as TenantContext;

function run(path: string, t: TenantContext): Promise<unknown> {
  return new Promise((resolve) => {
    moduleGuard()({ path, tenant: t } as unknown as Request, {} as never, (err?: unknown) =>
      resolve(err),
    );
  });
}

describe('moduleGuard', () => {
  it('lets core routes through regardless of modules', async () => {
    expect(await run('/members/me', tenant({ ...ALL_MODULES_ON, teams: false }))).toBeUndefined();
  });

  it('lets a route of an enabled module through', async () => {
    expect(await run('/teams', tenant())).toBeUndefined();
  });

  it('refuses a route of a disabled module with 404 module_disabled', async () => {
    const err = await run('/teams/abc/roster', tenant({ ...ALL_MODULES_ON, teams: false }));
    expect(err).toBeInstanceOf(ModuleDisabledError);
    expect(err).toMatchObject({ status: 404, code: 'module_disabled' });
  });

  it('picks the most specific module for a shared prefix', async () => {
    const t = tenant({ ...ALL_MODULES_ON, bank: false });
    expect(await run('/finance/bank/lines', t)).toBeInstanceOf(ModuleDisabledError);
    expect(await run('/finance/debtors', t)).toBeUndefined();
  });
});
