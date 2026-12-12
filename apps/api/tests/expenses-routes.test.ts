import { ALL_MODULES_ON } from '@memberadmin/contracts';
import { ModuleDisabledError, type TenantContext } from '@memberadmin/core';
import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { moduleGuard } from '../src/middleware/modules';

const tenant = (expenses: boolean) =>
  ({
    id: '00000000-0000-0000-0000-000000000000',
    modules: { ...ALL_MODULES_ON, expenses },
  }) as unknown as TenantContext;

function run(path: string, t: TenantContext): Promise<unknown> {
  return new Promise((resolve) => {
    moduleGuard()({ path, tenant: t } as unknown as Request, {} as never, (err?: unknown) =>
      resolve(err),
    );
  });
}

describe('expenses routes and the module guard', () => {
  const paths = [
    '/expenses/claims/me',
    '/expenses/claims',
    '/expenses/claims/0190a8f4-0000-7000-8000-000000000000/approve',
    '/expenses/categories',
  ];

  it('are a 404 module_disabled while the module is off', async () => {
    for (const path of paths) {
      const err = await run(path, tenant(false));
      expect(err, path).toBeInstanceOf(ModuleDisabledError);
      expect(err).toMatchObject({ status: 404, code: 'module_disabled' });
    }
  });

  it('pass once the module is on', async () => {
    for (const path of paths) expect(await run(path, tenant(true)), path).toBeUndefined();
  });
});
