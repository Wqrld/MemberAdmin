/**
 * Dev tool: fake Mollie API on loopback. Usage:
 *   npx tsx scripts/fake-mollie.ts [port]        (default 58080)
 * then run API and worker with
 *   MOLLIE_API_BASE=http://127.0.0.1:58080/v2 MOLLIE_WEBHOOK_URL=http://127.0.0.1:3000/webhooks/mollie
 * Checkout pages live at /checkout/<tr_id>. Never use in production.
 */
import { startFakeMollie } from '../packages/core/tests/helpers/fake-mollie';

const port = Number(process.argv[2] ?? process.env.FAKE_MOLLIE_PORT ?? 58080);
void startFakeMollie({ port }).then((fake) => {
  console.log(`fake Mollie listening on ${fake.origin} (API base ${fake.baseUrl})`);
  process.on('SIGINT', () => void fake.close().then(() => process.exit(0)));
});
