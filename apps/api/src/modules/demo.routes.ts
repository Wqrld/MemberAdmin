import { demoStartSchema } from '@memberadmin/contracts';
import {
  NotFoundError,
  expireSandbox,
  getDemoMail,
  listDemoMailbox,
  startDemoSandbox,
} from '@memberadmin/core';
import { systemClient } from '@memberadmin/database';
import { Router } from 'express';
import { idParamSchema } from '@memberadmin/contracts';
import { handler, tenantOf } from '../http/types';
import { rateLimit } from '../middleware/rate-limit';
import { validateBody, validateParams } from '../middleware/validate';
import { loadEnv } from '@memberadmin/core';

/**
 * Public demo. `start` runs on the template host, `reset` and the mailbox on a
 * sandbox host. Nothing here touches the template's own data.
 */
export function demoRoutes(): Router {
  const router = Router();
  const startLimit = () =>
    rateLimit({
      name: 'demo-start',
      limit: loadEnv().DEMO_STARTS_PER_IP_PER_HOUR,
      windowSeconds: 3600,
      key: (req) => req.ip ?? 'unknown',
    });

  router.post(
    '/start',
    (req, res, next) => startLimit()(req, res, next),
    validateBody(demoStartSchema),
    handler(async (req, res) => {
      const tenant = tenantOf(req);
      if (tenant.demo?.kind !== 'TEMPLATE') throw new NotFoundError('Demo');
      const started = await startDemoSandbox({
        templateTenantId: tenant.id,
        role: req.body.role,
        ...(req.body.locale ? { locale: req.body.locale } : {}),
      });
      res.status(201).json({ url: started.url, expiresAt: started.expiresAt.toISOString() });
    }),
  );

  // "Opnieuw beginnen": a brand-new sandbox, the old one is ended immediately.
  router.post(
    '/reset',
    (req, res, next) => startLimit()(req, res, next),
    validateBody(demoStartSchema),
    handler(async (req, res) => {
      const tenant = tenantOf(req);
      if (tenant.demo?.kind !== 'SANDBOX') throw new NotFoundError('Demo');
      const row = await systemClient().tenant.findUnique({
        where: { id: tenant.id },
        select: { demoTemplateId: true },
      });
      if (!row?.demoTemplateId) throw new NotFoundError('Demo');
      const started = await startDemoSandbox({
        templateTenantId: row.demoTemplateId,
        role: req.body.role,
        locale: tenant.locale,
      });
      await expireSandbox(tenant.id);
      res.status(201).json({ url: started.url, expiresAt: started.expiresAt.toISOString() });
    }),
  );

  // The Demo-mailbox: everything this sandbox "sent". The sandbox host is
  // unguessable and holds only invented data, so no sign-in is needed (a visitor
  // who asks for a magic link has no session yet).
  router.get(
    '/mailbox',
    handler(async (req, res) => {
      const tenant = tenantOf(req);
      if (tenant.demo?.kind !== 'SANDBOX') throw new NotFoundError('Demo');
      res.setHeader('Cache-Control', 'no-store');
      res.json({ items: await listDemoMailbox(tenant.id) });
    }),
  );

  router.get(
    '/mailbox/:id',
    validateParams(idParamSchema),
    handler(async (req, res) => {
      const tenant = tenantOf(req);
      if (tenant.demo?.kind !== 'SANDBOX') throw new NotFoundError('Demo');
      res.setHeader('Cache-Control', 'no-store');
      res.json(await getDemoMail(tenant.id, String(req.params.id)));
    }),
  );

  return router;
}
