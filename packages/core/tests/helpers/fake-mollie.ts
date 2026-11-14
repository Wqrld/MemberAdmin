import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';

/**
 * A small fake of the Mollie v2 API for development and tests. It implements
 * only what the MollieAdapter uses (payments create/get, refunds, customers)
 * with response shapes copied from the real API, plus a hosted "checkout"
 * page on which a human (or Playwright) picks the outcome. Finishing a
 * checkout POSTs `id=tr_...` to the payment's `webhookUrl` (form encoded, like
 * Mollie) and then redirects to its `redirectUrl`.
 *
 * Start it standalone with `npx tsx scripts/fake-mollie.ts`, and point the app
 * at it with `MOLLIE_API_BASE=http://127.0.0.1:<port>/v2`. Dev/test only.
 */

export type FakeStatus =
  'open' | 'pending' | 'authorized' | 'paid' | 'failed' | 'canceled' | 'expired';

export interface FakePayment {
  id: string;
  status: FakeStatus;
  amount: { currency: string; value: string };
  description: string;
  redirectUrl: string;
  webhookUrl: string | null;
  metadata: unknown;
  sequenceType: string;
  method: string | null;
  createdAt: string;
  paidAt?: string;
  canceledAt?: string;
  expiredAt?: string;
  failedAt?: string;
  amountRefunded?: { currency: string; value: string };
  refunds: Array<{
    id: string;
    amount: { currency: string; value: string };
    status: string;
    description?: string;
    createdAt: string;
  }>;
}

export interface FakeMollieOptions {
  port?: number;
  host?: string;
  /** Expected API key; any `Bearer` token is accepted when unset. */
  apiKey?: string;
  /** Deliver webhooks automatically when a checkout is finished (default true). */
  autoWebhook?: boolean;
}

export interface FakeMollie {
  baseUrl: string;
  origin: string;
  payments: Map<string, FakePayment>;
  /** Every webhook delivery we attempted: `{id, url, status}` (status: HTTP code or error text). */
  webhookLog: Array<{ id: string; url: string; result: number | string }>;
  /** Moves a payment to a final state and delivers the webhook (like a checkout would). */
  finish(id: string, status: Exclude<FakeStatus, 'open'>): Promise<void>;
  /** Re-delivers the webhook for a payment (Mollie retries, duplicate notifications). */
  sendWebhook(id: string): Promise<void>;
  /**
   * Moves the open refunds of a payment on and delivers the payment webhook, like
   * Mollie does when a refund changes. Without `to` each refund takes one step
   * (queued -> pending -> refunded); with `to` they jump there (e.g. 'failed').
   */
  advanceRefunds(
    paymentId: string,
    to?: 'queued' | 'pending' | 'processing' | 'refunded' | 'failed' | 'canceled',
  ): Promise<void>;
  /** Make the next refund call fail with 422, e.g. to test the "refund needed" fallback. */
  failNextRefund(): void;
  close(): Promise<void>;
}

const token = (n = 10) => randomBytes(n).toString('base64url').replace(/[-_]/g, 'x').slice(0, n);
const money = (value: string, currency: string) => ({ currency, value });

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/hal+json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

const docs = {
  href: 'https://docs.mollie.com/reference/v2/payments-api/get-payment',
  type: 'text/html',
};

function error(
  res: ServerResponse,
  status: number,
  title: string,
  detail: string,
  field?: string,
): void {
  json(res, status, {
    status,
    title,
    detail,
    ...(field ? { field } : {}),
    _links: {
      documentation: {
        href: 'https://docs.mollie.com/overview/handling-errors',
        type: 'text/html',
      },
    },
  });
}

export async function startFakeMollie(options: FakeMollieOptions = {}): Promise<FakeMollie> {
  const host = options.host ?? '127.0.0.1';
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    throw new Error('fake Mollie only binds to loopback');
  }
  const payments = new Map<string, FakePayment>();
  const webhookLog: FakeMollie['webhookLog'] = [];
  let failRefund = false;
  let origin = '';

  const view = (p: FakePayment) => ({
    resource: 'payment',
    id: p.id,
    mode: 'test',
    createdAt: p.createdAt,
    amount: p.amount,
    description: p.description,
    method: p.method,
    metadata: p.metadata,
    status: p.status,
    isCancelable: p.status === 'open',
    expiresAt: new Date(Date.parse(p.createdAt) + 15 * 60_000)
      .toISOString()
      .replace(/\.\d+Z$/, '+00:00'),
    ...(p.paidAt ? { paidAt: p.paidAt } : {}),
    ...(p.canceledAt ? { canceledAt: p.canceledAt } : {}),
    ...(p.expiredAt ? { expiredAt: p.expiredAt } : {}),
    ...(p.failedAt ? { failedAt: p.failedAt } : {}),
    ...(p.amountRefunded ? { amountRefunded: p.amountRefunded } : {}),
    ...(p.status === 'paid'
      ? {
          details: {
            consumerName: 'T. TEST',
            consumerAccount: 'NL53INGB0654422370',
            consumerBic: 'INGBNL2A',
          },
        }
      : {}),
    locale: 'nl_NL',
    profileId: 'pfl_fake',
    sequenceType: p.sequenceType,
    redirectUrl: p.redirectUrl,
    ...(p.webhookUrl ? { webhookUrl: p.webhookUrl } : {}),
    settlementAmount: p.status === 'paid' ? p.amount : undefined,
    _links: {
      self: { href: `${origin}/v2/payments/${p.id}`, type: 'application/hal+json' },
      ...(p.status === 'open'
        ? { checkout: { href: `${origin}/checkout/${p.id}`, type: 'text/html' } }
        : {}),
      dashboard: {
        href: `https://my.mollie.com/dashboard/org_fake/payments/${p.id}`,
        type: 'text/html',
      },
      documentation: docs,
    },
  });

  const sendWebhook = async (id: string): Promise<void> => {
    const p = payments.get(id);
    if (!p?.webhookUrl) return;
    try {
      const response = await fetch(p.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ id }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
      webhookLog.push({ id, url: p.webhookUrl, result: response.status });
    } catch (err) {
      webhookLog.push({
        id,
        url: p.webhookUrl,
        result: err instanceof Error ? err.message : 'error',
      });
    }
  };

  const finish = async (id: string, status: Exclude<FakeStatus, 'open'>): Promise<void> => {
    const p = payments.get(id);
    if (!p) throw new Error(`unknown payment ${id}`);
    const now = new Date().toISOString().replace(/\.\d+Z$/, '+00:00');
    p.status = status;
    if (status === 'paid') {
      p.paidAt = now;
      p.method = 'ideal';
    }
    if (status === 'canceled') p.canceledAt = now;
    if (status === 'expired') p.expiredAt = now;
    if (status === 'failed') p.failedAt = now;
    if (options.autoWebhook !== false) await sendWebhook(id);
  };

  const OPEN = ['queued', 'pending', 'processing'];
  const advanceRefunds: FakeMollie['advanceRefunds'] = async (paymentId, to) => {
    const p = payments.get(paymentId);
    if (!p) throw new Error(`unknown payment ${paymentId}`);
    for (const refund of p.refunds) {
      if (!OPEN.includes(refund.status)) continue;
      refund.status =
        to ?? (refund.status === 'queued' ? 'pending' : 'refunded');
    }
    const live = p.refunds
      .filter((r) => r.status !== 'failed' && r.status !== 'canceled')
      .reduce((sum, r) => sum + Number.parseFloat(r.amount.value), 0);
    if (live > 0) p.amountRefunded = money(live.toFixed(2), p.amount.currency);
    else delete p.amountRefunded;
    if (options.autoWebhook !== false) await sendWebhook(paymentId);
  };

  const authorized = (req: IncomingMessage): boolean => {
    const auth = req.headers.authorization ?? '';
    if (!auth.startsWith('Bearer ') || auth.length < 8) return false;
    return !options.apiKey || auth === `Bearer ${options.apiKey}`;
  };

  const page = (
    p: FakePayment,
  ): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fake Mollie checkout</title>
<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:system-ui;max-width:28rem;margin:3rem auto;padding:0 1rem}button{display:block;width:100%;margin:.5rem 0;padding:.75rem;font-size:1rem;cursor:pointer}</style></head>
<body><h1>Fake Mollie iDEAL</h1><p data-testid="description">${escapeHtml(p.description)}</p>
<p data-testid="amount"><strong>${p.amount.currency} ${p.amount.value}</strong></p><p>Payment <code>${p.id}</code> (status ${p.status})</p>
<form method="post" action="/checkout/${p.id}">
<button name="status" value="paid" data-testid="paid">Paid</button>
<button name="status" value="failed" data-testid="failed">Failed</button>
<button name="status" value="canceled" data-testid="canceled">Canceled</button>
<button name="status" value="expired" data-testid="expired">Expired</button></form></body></html>`;

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', origin || 'http://localhost');
      const path = url.pathname;
      try {
        // Hosted checkout (no API key; this is what the payer sees).
        const checkout = /^\/checkout\/(tr_[A-Za-z0-9]+)$/.exec(path);
        if (checkout) {
          const p = payments.get(checkout[1]!);
          if (!p) return void (res.writeHead(404), res.end('Unknown payment'));
          if (req.method === 'GET') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            return void res.end(page(p));
          }
          const form = new URLSearchParams(await readBody(req));
          const status = form.get('status') as Exclude<FakeStatus, 'open'> | null;
          if (
            p.status === 'open' &&
            status &&
            ['paid', 'failed', 'canceled', 'expired'].includes(status)
          ) {
            await finish(p.id, status);
          }
          res.writeHead(303, { Location: p.redirectUrl });
          return void res.end();
        }

        // Inspection and control for browser tests (loopback only, like everything here).
        if (path === '/__fake/state') {
          return void json(res, 200, { payments: [...payments.values()], webhookLog });
        }
        if (path === '/__fake/fail-next-refund' && req.method === 'POST') {
          failRefund = true;
          return void json(res, 200, { ok: true });
        }
        const refundControl =
          /^\/__fake\/refunds\/(tr_[A-Za-z0-9]+)(?:\/(queued|pending|processing|refunded|failed|canceled))?$/.exec(
            path,
          );
        if (refundControl && req.method === 'POST') {
          if (!payments.has(refundControl[1]!))
            return void error(res, 404, 'Not Found', 'unknown payment');
          await advanceRefunds(refundControl[1]!, refundControl[2] as 'refunded' | undefined);
          return void json(res, 200, { ok: true });
        }
        const control = /^\/__fake\/(finish|webhook)\/(tr_[A-Za-z0-9]+)(?:\/(\w+))?$/.exec(path);
        if (control && req.method === 'POST') {
          if (!payments.has(control[2]!))
            return void error(res, 404, 'Not Found', 'unknown payment');
          if (control[1] === 'finish')
            await finish(control[2]!, control[3] as Exclude<FakeStatus, 'open'>);
          else await sendWebhook(control[2]!);
          return void json(res, 200, { ok: true });
        }

        if (!path.startsWith('/v2/')) return void error(res, 404, 'Not Found', 'No such route');
        if (!authorized(req)) {
          return void error(
            res,
            401,
            'Unauthorized Request',
            'Missing authentication, or failed to authenticate',
          );
        }
        const api = path.slice('/v2'.length);

        if (req.method === 'POST' && api === '/payments') {
          const body = JSON.parse((await readBody(req)) || '{}') as Record<string, any>;
          const amount = body.amount as { currency?: string; value?: string } | undefined;
          if (!amount?.currency || !amount.value || !/^\d+\.\d{2}$/.test(amount.value)) {
            return void error(res, 422, 'Unprocessable Entity', 'The amount is invalid', 'amount');
          }
          if (Number.parseFloat(amount.value) <= 0) {
            return void error(
              res,
              422,
              'Unprocessable Entity',
              'The amount contains an invalid value',
              'amount',
            );
          }
          if (!body.description)
            return void error(
              res,
              422,
              'Unprocessable Entity',
              'The description is invalid',
              'description',
            );
          if (!body.redirectUrl)
            return void error(
              res,
              422,
              'Unprocessable Entity',
              'The redirect URL is invalid',
              'redirectUrl',
            );
          const p: FakePayment = {
            id: `tr_${token(10)}`,
            status: 'open',
            amount: money(amount.value, amount.currency),
            description: String(body.description),
            redirectUrl: String(body.redirectUrl),
            webhookUrl: body.webhookUrl ? String(body.webhookUrl) : null,
            metadata: body.metadata ?? null,
            sequenceType: body.sequenceType ?? 'oneoff',
            method: null,
            createdAt: new Date().toISOString().replace(/\.\d+Z$/, '+00:00'),
            refunds: [],
          };
          payments.set(p.id, p);
          return void json(res, 201, view(p));
        }

        const one = /^\/payments\/(tr_[A-Za-z0-9]+)$/.exec(api);
        if (req.method === 'GET' && one) {
          const p = payments.get(one[1]!);
          if (!p)
            return void error(res, 404, 'Not Found', `No payment exists with token ${one[1]}.`);
          return void json(res, 200, view(p));
        }

        const refunds = /^\/payments\/(tr_[A-Za-z0-9]+)\/refunds$/.exec(api);
        if (req.method === 'POST' && refunds) {
          const p = payments.get(refunds[1]!);
          if (!p)
            return void error(res, 404, 'Not Found', `No payment exists with token ${refunds[1]}.`);
          const body = JSON.parse((await readBody(req)) || '{}') as Record<string, any>;
          if (failRefund) {
            failRefund = false;
            return void error(
              res,
              422,
              'Unprocessable Entity',
              'The payment method does not support refunds',
            );
          }
          if (p.status !== 'paid') {
            return void error(
              res,
              422,
              'Unprocessable Entity',
              'The payment is not paid, so it cannot be refunded',
            );
          }
          const already = p.refunds
            .filter((r) => r.status !== 'failed' && r.status !== 'canceled')
            .reduce((sum, r) => sum + Number.parseFloat(r.amount.value), 0);
          const asked = Number.parseFloat(body.amount?.value ?? '0');
          if (!(asked > 0) || already + asked > Number.parseFloat(p.amount.value) + 1e-9) {
            return void error(
              res,
              422,
              'Unprocessable Entity',
              'The amount is higher than the maximum refundable amount',
              'amount',
            );
          }
          const refund = {
            id: `re_${token(10)}`,
            amount: money(body.amount.value, body.amount.currency),
            status: 'queued',
            description: body.description as string | undefined,
            createdAt: new Date().toISOString().replace(/\.\d+Z$/, '+00:00'),
          };
          p.refunds.push(refund);
          p.amountRefunded = money((already + asked).toFixed(2), p.amount.currency);
          return void json(res, 201, {
            resource: 'refund',
            ...refund,
            paymentId: p.id,
            settlementAmount: { ...refund.amount, value: `-${refund.amount.value}` },
            _links: {
              self: {
                href: `${origin}/v2/payments/${p.id}/refunds/${refund.id}`,
                type: 'application/hal+json',
              },
              payment: { href: `${origin}/v2/payments/${p.id}`, type: 'application/hal+json' },
              documentation: docs,
            },
          });
        }

        if (req.method === 'GET' && refunds) {
          const p = payments.get(refunds[1]!);
          if (!p)
            return void error(res, 404, 'Not Found', `No payment exists with token ${refunds[1]}.`);
          return void json(res, 200, {
            count: p.refunds.length,
            _embedded: {
              refunds: p.refunds.map((r) => ({
                resource: 'refund',
                ...r,
                paymentId: p.id,
                _links: {
                  self: {
                    href: `${origin}/v2/payments/${p.id}/refunds/${r.id}`,
                    type: 'application/hal+json',
                  },
                },
              })),
            },
            _links: { self: { href: `${origin}${path}`, type: 'application/hal+json' } },
          });
        }

        if (req.method === 'POST' && api === '/customers') {
          const body = JSON.parse((await readBody(req)) || '{}') as Record<string, any>;
          return void json(res, 201, {
            resource: 'customer',
            id: `cst_${token(8)}`,
            mode: 'test',
            name: body.name,
            email: body.email,
            createdAt: new Date().toISOString(),
          });
        }
        return void error(res, 404, 'Not Found', 'No such Mollie API route in the fake');
      } catch (err) {
        error(res, 500, 'Internal Server Error', err instanceof Error ? err.message : 'error');
      }
    })();
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, host, resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no address');
  origin = `http://${host === '::1' ? '[::1]' : host}:${address.port}`;

  return {
    baseUrl: `${origin}/v2`,
    origin,
    payments,
    webhookLog,
    finish,
    sendWebhook,
    advanceRefunds,
    failNextRefund: () => {
      failRefund = true;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}
