/**
 * Development seed: one association with enough shape to exercise every screen
 * — a board, trainers, plain members, a waiting list, open charges and a
 * recurring training.
 *
 * Idempotent: re-running replaces the demo tenant rather than duplicating it.
 * Runs with RLS lifted, which is the point of `withSystemTransaction`.
 */
import { SYSTEM_ROLES } from '@memberadmin/contracts';
import { getBaseClient, purgeTenant, systemClient, withSystemTransaction } from './index';

const SLUG = 'demo';
const ROOT_DOMAIN = process.env.ROOT_DOMAIN ?? 'localhost';

const FIRST_NAMES = [
  'Sanne',
  'Daan',
  'Femke',
  'Bram',
  'Lotte',
  'Thijs',
  'Anouk',
  'Jesse',
  'Iris',
  'Sem',
  'Noor',
  'Luuk',
  'Fleur',
  'Tim',
  'Julia',
  'Ruben',
];
const LAST_NAMES = [
  'Jansen',
  'de Vries',
  'Bakker',
  'van Dijk',
  'Visser',
  'Smit',
  'Meijer',
  'Mulder',
];

function pick<T>(items: T[], index: number): T {
  return items[index % items.length]!;
}

async function main(): Promise<void> {
  const db = systemClient();

  const existing = await db.tenant.findUnique({ where: { slug: SLUG }, select: { id: true } });
  if (existing) {
    await purgeTenant(existing.id);
    console.log('removed previous demo tenant');
  }

  const tenant = await db.tenant.create({
    data: {
      slug: SLUG,
      name: 'U.S.V. Demo',
      legalName: 'Utrechtse Studenten Vereniging Demo',
      contactEmail: 'bestuur@demo.test',
      status: 'ACTIVE',
      requiresApproval: true,
      domains: {
        create: {
          hostname: `${SLUG}.${ROOT_DOMAIN}`,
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
          welcomeText: 'Welkom bij de demo-vereniging.',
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

  await withSystemTransaction(tenant.id, async (uow) => {
    const tx = uow.tx;
    const roles = await tx.role.findMany({
      where: { tenantId: tenant.id },
      select: { id: true, key: true },
    });
    const roleId = (key: string) => roles.find((role) => role.key === key)!.id;

    const [competitive, recreational] = await Promise.all([
      tx.memberGroup.create({
        data: {
          tenantId: tenant.id,
          name: 'Sport level A',
          slug: 'level-a',
          kind: 'TAG',
          color: '#dc2626',
        },
        select: { id: true },
      }),
      tx.memberGroup.create({
        data: {
          tenantId: tenant.id,
          name: 'Recreatief',
          slug: 'recreatief',
          kind: 'GROUP',
          color: '#2563eb',
        },
        select: { id: true },
      }),
    ]);

    const committee = await tx.committee.create({
      data: {
        tenantId: tenant.id,
        name: 'Activiteitencommissie',
        slug: 'activiteiten',
        email: 'ac@demo.test',
      },
      select: { id: true },
    });

    const [fullTier, studentTier] = await Promise.all([
      tx.membershipTier.create({
        data: {
          tenantId: tenant.id,
          name: 'Volledig lidmaatschap',
          description: 'Toegang tot alle trainingen en activiteiten.',
          priceCents: 12_500,
          billingInterval: 'YEARLY',
          grantsGroupId: competitive.id,
          position: 0,
        },
        select: { id: true },
      }),
      tx.membershipTier.create({
        data: {
          tenantId: tenant.id,
          name: 'Recreatief lidmaatschap',
          priceCents: 6_500,
          billingInterval: 'YEARLY',
          requiresStudentVerification: true,
          grantsGroupId: recreational.id,
          position: 1,
        },
        select: { id: true },
      }),
    ]);

    await tx.customFieldDefinition.create({
      data: {
        tenantId: tenant.id,
        key: 'shirt_size',
        label: 'Shirtmaat',
        type: 'SELECT',
        options: ['XS', 'S', 'M', 'L', 'XL'],
        onSignupForm: true,
        position: 0,
      },
    });

    // --- people -------------------------------------------------------------

    const board = await tx.member.create({
      data: {
        tenantId: tenant.id,
        email: 'voorzitter@demo.test',
        firstName: 'Marieke',
        namePrefix: 'van der',
        lastName: 'Berg',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        joinedAt: new Date('2024-09-01'),
        termsAcceptedAt: new Date('2024-09-01'),
        roles: { create: { roleId: roleId('board') } },
        notificationPreference: { create: {} },
        committeeMemberships: {
          create: { committeeId: committee.id, role: 'CHAIR' },
        },
      },
      select: { id: true },
    });

    await tx.member.create({
      data: {
        tenantId: tenant.id,
        email: 'trainer@demo.test',
        firstName: 'Koen',
        lastName: 'Hendriks',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        joinedAt: new Date('2024-09-01'),
        roles: { create: { roleId: roleId('trainer') } },
        notificationPreference: { create: {} },
      },
    });

    const memberIds: string[] = [];
    for (let index = 0; index < 24; index += 1) {
      const firstName = pick(FIRST_NAMES, index);
      const lastName = pick(LAST_NAMES, index * 3);
      const status = index < 18 ? 'ACTIVE' : index < 21 ? 'PENDING_APPROVAL' : 'ALUMNUS';

      const member = await tx.member.create({
        data: {
          tenantId: tenant.id,
          email: `lid${index}@demo.test`,
          firstName,
          lastName,
          status,
          studentNumber: `${6_000_000 + index}`,
          institution: 'Universiteit Utrecht',
          emailVerifiedAt: status === 'ACTIVE' ? new Date() : null,
          joinedAt: status === 'ACTIVE' ? new Date('2025-09-01') : null,
          leftAt: status === 'ALUMNUS' ? new Date('2025-06-30') : null,
          roles: { create: { roleId: roleId('member') } },
          notificationPreference: { create: {} },
          groupMemberships: {
            create: {
              groupId: index % 2 === 0 ? competitive.id : recreational.id,
            },
          },
        },
        select: { id: true },
      });
      memberIds.push(member.id);

      if (status === 'PENDING_APPROVAL') {
        await tx.membershipApplication.create({
          data: {
            tenantId: tenant.id,
            memberId: member.id,
            requestedTierId: index % 2 === 0 ? fullTier.id : studentTier.id,
            motivation: 'Ik wil graag lid worden.',
            answers: { shirt_size: 'M' },
          },
        });
      }

      if (status === 'ACTIVE') {
        const membership = await tx.membership.create({
          data: {
            tenantId: tenant.id,
            memberId: member.id,
            tierId: index % 3 === 0 ? studentTier.id : fullTier.id,
            status: index % 4 === 0 ? 'PAST_DUE' : 'ACTIVE',
            startsAt: new Date('2025-09-01'),
            currentPeriodStart: new Date('2025-09-01'),
            currentPeriodEnd: new Date('2026-08-31'),
          },
          select: { id: true },
        });

        const amountCents = index % 3 === 0 ? 6_500 : 12_500;
        const unpaid = index % 4 === 0;
        await tx.charge.create({
          data: {
            tenantId: tenant.id,
            memberId: member.id,
            membershipId: membership.id,
            source: 'MEMBERSHIP',
            description: 'Contributie 2025/2026',
            amountCents,
            paidCents: unpaid ? 0 : amountCents,
            status: unpaid ? 'OPEN' : 'PAID',
            dueAt: new Date('2025-10-01'),
          },
        });
      }
    }

    // --- activities ---------------------------------------------------------

    const day = 86_400_000;
    const upcoming = await tx.activity.create({
      data: {
        tenantId: tenant.id,
        title: 'Introductieborrel',
        slug: 'introductieborrel',
        description: 'Maak kennis met de vereniging onder het genot van een drankje.',
        status: 'PUBLISHED',
        publishedAt: new Date(),
        startsAt: new Date(Date.now() + 7 * day),
        endsAt: new Date(Date.now() + 7 * day + 3 * 3_600_000),
        timezone: 'Europe/Amsterdam',
        locationName: 'Sociëteit',
        capacity: 4,
        waitlistEnabled: true,
        visibility: 'PUBLIC',
        committeeId: committee.id,
        createdByMemberId: board.id,
      },
      select: { id: true },
    });

    // Fill it, so the waiting list is visible in the UI from the first run.
    let registered = 0;
    for (const [index, memberId] of memberIds.slice(0, 7).entries()) {
      const waitlisted = registered >= 4;
      await tx.activitySignup.create({
        data: {
          tenantId: tenant.id,
          activityId: upcoming.id,
          memberId,
          status: waitlisted ? 'WAITLISTED' : 'REGISTERED',
          waitlistPosition: waitlisted ? index - 3 : null,
        },
      });
      if (!waitlisted) registered += 1;
    }
    await tx.activity.update({
      where: { id: upcoming.id },
      data: { registeredCount: 4, waitlistCount: 3 },
    });

    await tx.activity.create({
      data: {
        tenantId: tenant.id,
        title: 'Toernooi Amsterdam',
        slug: 'toernooi-amsterdam',
        status: 'PUBLISHED',
        publishedAt: new Date(),
        startsAt: new Date(Date.now() + 21 * day),
        endsAt: new Date(Date.now() + 21 * day + 8 * 3_600_000),
        timezone: 'Europe/Amsterdam',
        locationName: 'Sporthal Zuid',
        capacity: 20,
        priceCents: 1_500,
        requiresPayment: true,
        visibility: 'MEMBERS',
        collectAvailability: true,
        createdByMemberId: board.id,
      },
    });

    await tx.activitySeries.create({
      data: {
        tenantId: tenant.id,
        title: 'Wekelijkse training',
        rrule: 'FREQ=WEEKLY;BYDAY=TU',
        timezone: 'Europe/Amsterdam',
        startsAt: new Date(Date.now() + 2 * day),
        durationMinutes: 90,
        locationName: 'Sporthal, zaal 2',
        capacity: 24,
        visibility: 'MEMBERS',
        committeeId: committee.id,
      },
    });
  });

  console.log(`seeded tenant "${SLUG}" — sign in at http://${SLUG}.${ROOT_DOMAIN}:5173`);
  console.log('  board:   voorzitter@demo.test');
  console.log('  trainer: trainer@demo.test');
  console.log('  member:  lid0@demo.test');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => getBaseClient().$disconnect());
