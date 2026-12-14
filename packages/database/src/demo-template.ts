/**
 * Operator tool for the public demo (docs/deploy.md "Public demo").
 *
 *   npm run demo:template -- create <slug> ["Vereniging naam"]   new, empty template tenant
 *   npm run demo:template -- mark <slug> [--force]                flag an existing tenant as template
 *   npm run demo:template -- unmark <slug>
 *   npm run demo:template -- status
 *
 * A template is only a face (name, colours, welcome text, hostname). Visitors
 * never modify it: each visit clones a sandbox with generated sample data.
 * Marking makes the tenant read-only for everybody, so it refuses a tenant that
 * already has members unless --force is given.
 */
import { SYSTEM_ROLES } from '@memberadmin/contracts';
import { getBaseClient, systemClient } from './index';

const ROOT_DOMAIN = process.env.ROOT_DOMAIN ?? 'localhost';

async function main(): Promise<void> {
  const [command, slug, ...rest] = process.argv.slice(2);
  const db = systemClient();
  const force = rest.includes('--force');

  if (command === 'status') {
    const templates = await db.tenant.findMany({
      where: { isDemo: true },
      select: { slug: true, name: true },
    });
    const sandboxes = await db.tenant.count({
      where: { demoTemplateId: { not: null }, demoExpiresAt: { gt: new Date() } },
    });
    console.log(`templates: ${templates.map((t) => `${t.slug} (${t.name})`).join(', ') || 'none'}`);
    console.log(`active sandboxes: ${sandboxes}`);
    return;
  }
  if (!slug) throw new Error('usage: demo:template -- create|mark|unmark <slug>');

  if (command === 'create') {
    const name = rest.find((r) => !r.startsWith('--')) ?? 'Studentenvereniging Demo';
    const tenant = await db.tenant.create({
      data: {
        slug,
        name,
        legalName: name,
        contactEmail: 'bestuur@demo.example.org',
        status: 'ACTIVE',
        isDemo: true,
        domains: {
          create: {
            hostname: `${slug}.${ROOT_DOMAIN}`,
            isPrimary: true,
            verificationStatus: 'VERIFIED',
            verifiedAt: new Date(),
          },
        },
        branding: {
          create: {
            primaryColor: '#c2410c',
            secondaryColor: '#1c1917',
            accentColor: '#0d9488',
            welcomeText:
              'Welkom bij de demo van de ledenadministratie. Kies hieronder hoe je rond wilt kijken.',
          },
        },
        roles: {
          create: SYSTEM_ROLES.map((role) => ({
            key: role.key,
            name: role.name,
            description: role.description,
            permissions: role.permissions,
            isSystem: true,
            isDefault: role.isDefault ?? false,
          })),
        },
      },
      select: { id: true },
    });
    console.log(`created demo template ${slug} (${tenant.id}); host ${slug}.${ROOT_DOMAIN}`);
    return;
  }

  const tenant = await db.tenant.findUnique({
    where: { slug },
    select: { id: true, isDemo: true, demoTemplateId: true, _count: { select: { members: true } } },
  });
  if (!tenant) throw new Error(`no tenant with slug "${slug}"`);
  if (tenant.demoTemplateId) throw new Error('that is a sandbox, not a template');

  if (command === 'mark') {
    if (tenant._count.members > 0 && !force) {
      throw new Error(
        `"${slug}" has ${tenant._count.members} members. A template is read-only for everyone; pass --force if you mean it.`,
      );
    }
    await db.tenant.update({ where: { id: tenant.id }, data: { isDemo: true } });
    console.log(`${slug} is now a demo template (read-only; visitors get sandboxes)`);
  } else if (command === 'unmark') {
    await db.tenant.update({ where: { id: tenant.id }, data: { isDemo: false } });
    console.log(`${slug} is no longer a demo template (cached host data expires within 60 s)`);
  } else {
    throw new Error(`unknown command "${command}"`);
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  })
  .finally(() => getBaseClient().$disconnect());
