import { getRedis, loadEnv } from '@memberadmin/core';
import { getBaseClient } from '@memberadmin/database';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import { handler } from './http/types';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { loadSession } from './middleware/auth';
import { accessLog, requestContext } from './middleware/request-context';
import { moduleGuard } from './middleware/modules';
import { demoGuard } from './middleware/demo';
import { resolveTenant } from './middleware/tenant';
import { sameOriginGuard } from './middleware/same-origin';
import { activityRoutes } from './modules/activities.routes';
import { notificationRoutes } from './modules/account.routes';
import { auditRoutes } from './modules/audit.routes';
import { authRoutes } from './modules/auth.routes';
import { billingRoutes, providerWebhookRoutes } from './modules/billing.routes';
import {
  billingFinanceRoutes,
  billingSettingsRoutes,
  financeRoutes,
  memberMandateRoutes,
  payLinkRoutes,
} from './modules/finance.routes';
import { adminRoutes, dpaRoutes, handoverRoutes, inviteRoutes } from './modules/board.routes';
import { campaignRoutes } from './modules/campaigns.routes';
import { emailEventsWebhookRoutes, emailRoutes, emailTemplateRoutes } from './modules/email.routes';
import { exportRoutes } from './modules/exports.routes';
import { fileRoutes } from './modules/files.routes';
import { importRoutes } from './modules/imports.routes';
import { memberRoutes, signupPaymentRoutes } from './modules/members.routes';
import { resignationRoutes } from './modules/resignations.routes';
import { savedFilterRoutes } from './modules/saved-filters.routes';
import { signupFormRoutes } from './modules/signup-forms.routes';
import { checkInRoutes } from './modules/checkin.routes';
import { ticketRoutes } from './modules/tickets.routes';
import { openApiHandler, publicApiRoutes } from './modules/public-api.routes';
import { provisioningRoutes } from './modules/provisioning.routes';
import { apiKeyRoutes, settingsRoutes, webhookEndpointRoutes } from './modules/settings.routes';
import {
  committeeRoutes,
  customFieldRoutes,
  groupRoutes,
  roleRoutes,
  sponsorRoutes,
  tierRoutes,
} from './modules/structure.routes';
import { internalRoutes } from './modules/internal.routes';
import { pwaRoutes } from './modules/pwa.routes';
import { teamRoutes } from './modules/teams.routes';
import { journalRoutes, tabRoutes } from './modules/tab.routes';
import { calendarRoutes, platformBootstrap, tenantRoutes } from './modules/tenant.routes';
import { demoRoutes } from './modules/demo.routes';
import { expensePayoutRoutes } from './modules/expenses-payouts.routes';
import { expenseRoutes } from './modules/expenses.routes';

export function createApp(): Express {
  const env = loadEnv();
  const app = express();

  // Behind the cluster ingress: needed for correct req.ip and req.hostname,
  // which tenant resolution and rate limiting both depend on.
  app.set('trust proxy', true);
  app.disable('x-powered-by');

  app.use(
    helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }),
  );
  app.use(requestContext());
  app.use(accessLog());

  /**
   * The SPA is served from the same hostname family as the API, so CORS only
   * has to allow the association's own origins. Anything else is rejected
   * rather than reflected, and credentials are required for the session cookie.
   */
  app.use(
    cors({
      credentials: true,
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        try {
          const { hostname } = new URL(origin);
          const allowed =
            hostname === env.ROOT_DOMAIN ||
            hostname.endsWith(`.${env.ROOT_DOMAIN}`) ||
            !env.isProduction;
          callback(null, allowed);
        } catch {
          callback(null, false);
        }
      },
    }),
  );

  app.use(cookieParser());

  // --- infrastructure endpoints (no tenant) ---------------------------------

  app.get('/healthz', (_req, res) => res.json({ status: 'ok' }));
  app.get(
    '/readyz',
    handler(async (_req, res) => {
      const [db, redis] = await Promise.allSettled([
        getBaseClient().$queryRaw`SELECT 1`,
        getRedis().ping(),
      ]);
      const ready = db.status === 'fulfilled' && redis.status === 'fulfilled';
      res.status(ready ? 200 : 503).json({
        status: ready ? 'ready' : 'degraded',
        database: db.status,
        redis: redis.status,
      });
    }),
  );

  // Reverse-proxy hooks (on-demand TLS check); secret-guarded, not proxied by the SPA's nginx.
  app.use('/internal', internalRoutes());

  // Mail provider bounce/complaint events: JSON, shared-secret authenticated.
  app.use('/webhooks/email-events', express.json({ limit: '1mb' }), emailEventsWebhookRoutes());

  // Mollie posts `id=tr_...` as a form body to one global URL.
  app.use(
    '/webhooks',
    express.urlencoded({ extended: false, limit: '16kb' }),
    providerWebhookRoutes(),
  );

  /**
   * Self-service association creation. Lives on the root domain, not a
   * tenant subdomain, so it is mounted here rather than under `/api` — there
   * is no tenant to resolve yet.
   */
  app.use('/provisioning', express.json({ limit: '16kb' }), provisioningRoutes());

  // --- tenant-scoped API ----------------------------------------------------

  const api = Router();
  api.use(express.json({ limit: '1mb' }));
  // Public, tenant-independent API description.
  api.get('/v1/openapi.json', openApiHandler);
  // The root domain has no association to resolve; every other host falls through.
  api.get('/tenant/bootstrap', platformBootstrap());
  api.use(resolveTenant());
  api.use(demoGuard());
  api.use(moduleGuard());

  // The public API authenticates with a key and gets its own context.
  api.use('/v1', publicApiRoutes());

  // Manifest, icons and the link-preview shell: no session, so nothing here varies by user.
  api.use('/pwa', pwaRoutes());

  // Cookie-authenticated routes below: refuse cross-origin state changes.
  api.use(sameOriginGuard());
  api.use(loadSession());
  api.use('/demo', demoRoutes());
  api.use('/tenant', tenantRoutes());
  api.use('/auth', authRoutes());
  api.use('/pay', payLinkRoutes());
  api.use('/signup-payment', signupPaymentRoutes());
  api.use('/members/me/mandate', memberMandateRoutes());
  api.use('/members', memberRoutes());
  api.use('/saved-filters', savedFilterRoutes());
  api.use('/resignations', resignationRoutes());
  api.use('/signup-forms', signupFormRoutes());
  api.use('/imports', importRoutes());
  api.use('/activities', activityRoutes());
  api.use('/checkin', checkInRoutes());
  api.use('/tickets', ticketRoutes());
  api.use('/billing/tab', tabRoutes());
  api.use('/billing/journal', journalRoutes());
  api.use('/billing', billingRoutes());
  api.use('/billing', billingFinanceRoutes());
  api.use('/finance', financeRoutes());
  api.use('/expenses/payouts', expensePayoutRoutes());
  api.use('/expenses', expenseRoutes());
  api.use('/calendar', calendarRoutes());
  api.use('/committees', committeeRoutes());
  api.use('/groups', groupRoutes());
  api.use('/teams', teamRoutes());
  api.use('/tiers', tierRoutes());
  api.use('/roles', roleRoutes());
  api.use('/custom-fields', customFieldRoutes());
  api.use('/sponsors', sponsorRoutes());
  api.use('/settings/billing', billingSettingsRoutes());
  api.use('/settings/email-templates', emailTemplateRoutes());
  api.use('/settings/dpa', dpaRoutes());
  api.use('/settings', settingsRoutes());
  api.use('/api-keys', apiKeyRoutes());
  api.use('/webhooks', webhookEndpointRoutes());
  api.use('/files', fileRoutes());
  api.use('/exports', exportRoutes());
  api.use('/campaigns', campaignRoutes());
  api.use('/email', emailRoutes());
  api.use('/invites', inviteRoutes());
  api.use('/handovers', handoverRoutes());
  api.use('/admin', adminRoutes());
  api.use('/audit', auditRoutes());
  api.use('/me/notifications', notificationRoutes());

  app.use('/api', api);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
