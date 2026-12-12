/**
 * Operator tool for production mode (docs/production-mode.md): which beta
 * modules and features an association may use.
 *
 *   npm run tenant:beta -- <slug> add <key...>      opt in, e.g. `add onlinePayments ticketing`
 *   npm run tenant:beta -- <slug> remove <key...>
 *   npm run tenant:beta -- <slug> list              effective modules and features in production
 *
 * Opting in to a module does not opt in to its prerequisites: `ticketing` needs
 * `onlinePayments` too. `list` flags keys that do nothing yet. Every change is
 * audit-logged (`tenant.beta_changed`) and visible at once.
 */
import {
  changeTenantBetaKeys,
  closeRedis,
  describeTenantRelease,
  type TenantReleaseView,
} from '@memberadmin/core';
import { disconnect } from '@memberadmin/database';

function print(view: TenantReleaseView): void {
  const on = (set: Record<string, boolean | undefined>) =>
    Object.entries(set)
      .filter(([, value]) => value)
      .map(([key]) => key);
  const off = (set: Record<string, boolean | undefined>) =>
    Object.entries(set)
      .filter(([, value]) => !value)
      .map(([key]) => key);
  console.log(`association: ${view.slug}`);
  console.log(`beta keys:   ${view.betaKeys.join(', ') || 'none'}`);
  console.log('with production mode on:');
  console.log(`  modules on:          ${on(view.modules).join(', ') || '-'}`);
  console.log(`  modules off (shown): ${off(view.modules).join(', ') || '-'}`);
  console.log(`  features on:         ${on(view.features).join(', ') || '-'}`);
  console.log(`  features off:        ${off(view.features).join(', ') || '-'}`);
  if (view.ineffective.length > 0) {
    console.log(
      `  no effect yet:       ${view.ineffective.join(', ')} (experimental, or a prerequisite is not opted in)`,
    );
  }
}

async function main(): Promise<void> {
  const [slug, command, ...keys] = process.argv.slice(2);
  if (!slug || !command || !['add', 'remove', 'list'].includes(command)) {
    throw new Error('usage: tenant:beta -- <slug> add|remove <key...> | <slug> list');
  }
  if (command === 'list') {
    print(await describeTenantRelease(slug));
    return;
  }
  const { before, after } = await changeTenantBetaKeys(
    slug,
    command as 'add' | 'remove',
    keys,
    `operator:${process.env.USER ?? 'cli'}`,
  );
  console.log(
    before.join(',') === after.join(',')
      ? `unchanged: ${after.join(', ') || 'none'}`
      : `beta keys: ${before.join(', ') || 'none'} -> ${after.join(', ') || 'none'}`,
  );
  print(await describeTenantRelease(slug));
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.allSettled([closeRedis(), disconnect()]);
  });
