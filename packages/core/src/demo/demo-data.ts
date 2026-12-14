import { randomUUID } from 'node:crypto';
import type { Prisma, UnitOfWork } from '@memberadmin/database';
import { encryptIban } from '../finance/iban-store';
import { generateToken } from '../security/crypto';

/**
 * Realistic Dutch sample data for a demo sandbox.
 *
 * Generated from code (not copied row by row from the template): no FK
 * remapping to maintain, deterministic apart from dates (everything is
 * relative to "now" so the demo never looks stale), and fast enough for one
 * transaction. Visual identity (name, colours, welcome text) comes from the
 * template tenant.
 */

const DAY = 86_400_000;

const FIRST = [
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
  'Eva',
  'Milan',
  'Roos',
  'Finn',
  'Lisa',
  'Stijn',
  'Maud',
  'Joris',
  'Nina',
  'Wouter',
  'Emma',
  'Gijs',
  'Esmee',
  'Niels',
];
const LAST: Array<[string | null, string]> = [
  [null, 'Jansen'],
  ['de', 'Vries'],
  [null, 'Bakker'],
  ['van', 'Dijk'],
  [null, 'Visser'],
  [null, 'Smit'],
  [null, 'Meijer'],
  [null, 'Mulder'],
  ['de', 'Boer'],
  ['van den', 'Heuvel'],
  [null, 'Bos'],
  [null, 'Vos'],
  ['van', 'Leeuwen'],
  [null, 'Dekker'],
  ['van der', 'Meer'],
  [null, 'Hoekstra'],
  ['de', 'Groot'],
  [null, 'Peters'],
  ['van', 'Wijk'],
  [null, 'Kok'],
];
const CITIES: Array<[string, string, string]> = [
  ['Utrecht', '3511', 'Oudegracht'],
  ['Utrecht', '3572', 'Amsterdamsestraatweg'],
  ['Amsterdam', '1012', 'Nieuwezijds Voorburgwal'],
  ['Delft', '2611', 'Voorstraat'],
  ['Leiden', '2311', 'Breestraat'],
  ['Groningen', '9712', 'Herestraat'],
  ['Nijmegen', '6511', 'Molenstraat'],
  ['Wageningen', '6701', 'Hoogstraat'],
];
const BANKS = ['INGB', 'ABNA', 'RABO', 'SNSB', 'ASNB', 'TRIO'];

function ibanFor(index: number): string {
  const bank = BANKS[index % BANKS.length]!;
  const account = String(1_000_000_000 + index * 7_919 + 123_457).slice(-10);
  const bban = bank + account;
  const numeric = [...(bban + 'NL00')]
    .map((ch) => (/[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch))
    .join('');
  const check = 98 - Number(BigInt(numeric) % 97n);
  return `NL${String(check).padStart(2, '0')}${bban}`;
}

const diacritics = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '');

export type DemoRole = 'board' | 'treasurer' | 'member';

export interface DemoPersonas {
  board: string;
  treasurer: string;
  member: string;
}

export interface SeedTemplate {
  name: string;
  primaryColor: string | null;
  secondaryColor: string | null;
  accentColor: string | null;
  welcomeText: string | null;
}

/** Builds the sandbox content inside the caller's transaction. Returns the persona member ids. */
export async function seedDemoSandbox(
  uow: UnitOfWork,
  tenantId: string,
  now = new Date(),
): Promise<DemoPersonas> {
  const tx = uow.tx;
  const at = (days: number, hour = 0) => new Date(now.getTime() + days * DAY + hour * 3_600_000);
  const dateOnly = (days: number) => {
    const d = at(days);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  };
  const year = now.getUTCFullYear();

  // System transactions bypass RLS, so every read must name the tenant.
  const roles = await tx.role.findMany({ where: { tenantId }, select: { id: true, key: true } });
  const roleId = (key: string) => roles.find((r) => r.key === key)!.id;

  // --- structure ---------------------------------------------------------------

  const g = {
    noord: randomUUID(),
    zuid: randomUUID(),
    jaar1: randomUUID(),
    donateur: randomUUID(),
  };
  await tx.memberGroup.createMany({
    data: [
      {
        id: g.noord,
        tenantId,
        name: 'Dispuut Noord',
        slug: 'dispuut-noord',
        kind: 'GROUP',
        color: '#2563eb',
      },
      {
        id: g.zuid,
        tenantId,
        name: 'Dispuut Zuid',
        slug: 'dispuut-zuid',
        kind: 'GROUP',
        color: '#16a34a',
      },
      {
        id: g.jaar1,
        tenantId,
        name: 'Eerstejaars',
        slug: 'eerstejaars',
        kind: 'TAG',
        color: '#f59e0b',
      },
      {
        id: g.donateur,
        tenantId,
        name: 'Vrienden van de vereniging',
        slug: 'vrienden',
        kind: 'TAG',
        color: '#a855f7',
      },
    ],
  });

  const c = { ac: randomUUID(), kas: randomUUID(), feest: randomUUID() };
  await tx.committee.createMany({
    data: [
      {
        id: c.ac,
        tenantId,
        name: 'Activiteitencommissie',
        slug: 'activiteiten',
        email: 'ac@demo.example.org',
        description: 'Organiseert borrels, pubquizzen en het lustrumdiner.',
      },
      {
        id: c.kas,
        tenantId,
        name: 'Kascommissie',
        slug: 'kascommissie',
        description: 'Controleert de boeken van de penningmeester.',
      },
      {
        id: c.feest,
        tenantId,
        name: 'Feestcommissie',
        slug: 'feest',
        email: 'feest@demo.example.org',
      },
    ],
  });

  const t = { lid: randomUUID(), aspirant: randomUUID(), donateur: randomUUID() };
  await tx.membershipTier.createMany({
    data: [
      {
        id: t.lid,
        tenantId,
        name: 'Lid',
        description: 'Volledig lidmaatschap: alle activiteiten en stemrecht op de ALV.',
        priceCents: 4_500,
        billingInterval: 'YEARLY',
        position: 0,
      },
      {
        id: t.aspirant,
        tenantId,
        name: 'Aspirant-lid',
        description: 'Het eerste jaar tegen gereduceerd tarief.',
        priceCents: 2_500,
        billingInterval: 'YEARLY',
        position: 1,
        requiresStudentVerification: false,
      },
      {
        id: t.donateur,
        tenantId,
        name: 'Donateur',
        description: 'Steun de vereniging zonder lid te zijn.',
        priceCents: 1_500,
        billingInterval: 'YEARLY',
        position: 2,
        requiresApproval: false,
      },
    ],
  });
  await tx.duesRule.createMany({
    data: [
      {
        tenantId,
        tierId: t.lid,
        name: `Contributie ${year} Lid`,
        amountCents: 4_500,
        period: 'YEARLY',
      },
      {
        tenantId,
        tierId: t.aspirant,
        name: `Contributie ${year} Aspirant-lid`,
        amountCents: 2_500,
        period: 'YEARLY',
      },
    ],
  });

  const field = randomUUID();
  await tx.customFieldDefinition.create({
    data: {
      tenantId,
      id: field,
      key: 'studie',
      label: 'Studie',
      type: 'TEXT',
      onSignupForm: true,
      memberEditable: true,
      position: 0,
    },
  });

  const creditorIban = ibanFor(900);
  await tx.billingSettings.create({
    data: {
      tenantId,
      creditorId: 'NL98ZZZ123456780000',
      creditorName: 'Studentenvereniging Demo',
      creditorIbanEncrypted: encryptIban(creditorIban).encrypted,
      creditorBic: 'INGBNL2A',
      addressLine1: 'Oudegracht 100',
      postalCode: '3511 AE',
      city: 'Utrecht',
      country: 'NL',
      kvkNumber: '12345678',
      paymentTermDays: 14,
      invoiceFooter:
        'Betaal binnen 14 dagen o.v.v. het factuurnummer. Dit is een demo: er wordt niets echt afgeschreven.',
    },
  });

  // --- people ------------------------------------------------------------------

  type Draft = {
    id: string;
    first: string;
    prefix: string | null;
    last: string;
    status: 'ACTIVE' | 'PENDING_APPROVAL' | 'ALUMNUS' | 'INACTIVE';
    email: string;
    role: 'board' | 'treasurer' | 'member';
    index: number;
  };
  const drafts: Draft[] = [];
  const usedEmails = new Set<string>();
  for (let i = 0; i < 80; i += 1) {
    const persona =
      i === 0
        ? { first: 'Marieke', prefix: 'van der', last: 'Berg', role: 'board' as const }
        : i === 1
          ? { first: 'Joost', prefix: null, last: 'Penninga', role: 'treasurer' as const }
          : i === 2
            ? { first: 'Sanne', prefix: null, last: 'Jansen', role: 'member' as const }
            : null;
    const first = persona?.first ?? FIRST[(i * 7) % FIRST.length]!;
    const [prefix, last] = persona
      ? [persona.prefix, persona.last]
      : LAST[(i * 3 + 1) % LAST.length]!;
    let email = diacritics(
      `${first}.${(prefix ?? '').replace(/ /g, '')}${last}`.toLowerCase().replace(/[^a-z.]/g, ''),
    );
    email = `${email}@demo.example.org`;
    if (usedEmails.has(email)) email = email.replace('@', `${i}@`);
    usedEmails.add(email);
    const status =
      i < 3
        ? 'ACTIVE'
        : i >= 74
          ? 'PENDING_APPROVAL'
          : i >= 66
            ? 'ALUMNUS'
            : i >= 64
              ? 'INACTIVE'
              : 'ACTIVE';
    drafts.push({
      id: randomUUID(),
      first,
      prefix,
      last,
      status,
      email,
      role: persona?.role ?? 'member',
      index: i,
    });
  }

  await tx.member.createMany({
    data: drafts.map((d) => {
      const [city, zip, street] = CITIES[d.index % CITIES.length]!;
      const hasIban = d.status === 'ACTIVE' && d.index % 3 !== 2;
      const iban = hasIban ? encryptIban(ibanFor(d.index)) : null;
      const joined = d.status === 'PENDING_APPROVAL' ? null : at(-(40 + ((d.index * 17) % 700)));
      return {
        id: d.id,
        tenantId,
        email: d.email,
        emailVerifiedAt: d.status === 'PENDING_APPROVAL' ? null : at(-30),
        status: d.status,
        firstName: d.first,
        namePrefix: d.prefix,
        lastName: d.last,
        phone: `06${String(10_000_000 + d.index * 123_457).slice(-8)}`,
        dateOfBirth: new Date(Date.UTC(1999 + (d.index % 6), d.index % 12, 1 + (d.index % 27))),
        addressLine1: `${street} ${10 + ((d.index * 13) % 140)}`,
        postalCode: `${zip} ${String.fromCharCode(65 + (d.index % 26))}${String.fromCharCode(65 + ((d.index * 5) % 26))}`,
        city,
        country: 'NL',
        studentNumber: `${5_500_000 + d.index * 31}`,
        institution: 'Universiteit Utrecht',
        locale: 'nl-NL',
        ibanEncrypted: iban?.encrypted ?? null,
        ibanHash: iban?.hash ?? null,
        accountHolder: iban ? `${d.first} ${d.prefix ? d.prefix + ' ' : ''}${d.last}` : null,
        termsAcceptedAt: joined,
        joinedAt: joined,
        leftAt: d.status === 'ALUMNUS' ? at(-20 - d.index) : null,
        createdAt: joined ?? at(-d.index),
      };
    }),
  });

  await tx.memberRole.createMany({
    data: drafts.map((d) => ({ tenantId, memberId: d.id, roleId: roleId(d.role) })),
  });
  await tx.notificationPreference.createMany({
    data: drafts.map((d) => ({ tenantId, memberId: d.id })),
  });
  await tx.customFieldValue.createMany({
    data: drafts
      .filter((d) => d.status !== 'PENDING_APPROVAL')
      .map((d) => ({
        tenantId,
        fieldId: field,
        memberId: d.id,
        value: ['Rechten', 'Geneeskunde', 'Informatica', 'Psychologie', 'Biologie', 'Economie'][
          d.index % 6
        ]!,
      })),
  });

  // groups & committees
  await tx.memberGroupMembership.createMany({
    data: drafts
      .filter((d) => d.status === 'ACTIVE')
      .flatMap((d) => [
        {
          tenantId,
          groupId: d.index % 2 === 0 ? g.noord : g.zuid,
          memberId: d.id,
          startedAt: at(-200),
        },
        ...(d.index % 9 === 0
          ? [{ tenantId, groupId: g.jaar1, memberId: d.id, startedAt: at(-60) }]
          : []),
        ...(d.index % 13 === 5
          ? [{ tenantId, groupId: g.donateur, memberId: d.id, startedAt: at(-300) }]
          : []),
      ]),
  });
  const committeeSeats: Array<[string, number, 'CHAIR' | 'SECRETARY' | 'TREASURER' | 'MEMBER']> = [
    [c.ac, 0, 'CHAIR'],
    [c.ac, 3, 'SECRETARY'],
    [c.ac, 4, 'MEMBER'],
    [c.ac, 5, 'MEMBER'],
    [c.kas, 1, 'CHAIR'],
    [c.kas, 6, 'MEMBER'],
    [c.kas, 7, 'MEMBER'],
    [c.feest, 8, 'CHAIR'],
    [c.feest, 9, 'MEMBER'],
    [c.feest, 10, 'MEMBER'],
  ];
  await tx.committeeMembership.createMany({
    data: committeeSeats.map(([committeeId, idx, role]) => ({
      tenantId,
      committeeId,
      memberId: drafts[idx]!.id,
      role,
      startedAt: at(-180),
    })),
  });

  // --- memberships, invoices, payments -----------------------------------------

  const actives = drafts.filter((d) => d.status === 'ACTIVE');
  const tierOf = (d: Draft) =>
    d.index % 5 === 0 ? t.aspirant : d.index % 17 === 6 ? t.donateur : t.lid;
  const priceOf = (tier: string) =>
    tier === t.aspirant ? 2_500 : tier === t.donateur ? 1_500 : 4_500;
  const memberships = actives.map((d) => ({ id: randomUUID(), d, tier: tierOf(d) }));
  await tx.membership.createMany({
    data: [
      ...memberships.map(({ id, d, tier }) => ({
        id,
        tenantId,
        memberId: d.id,
        tierId: tier,
        status: 'ACTIVE' as const,
        startsAt: at(-90),
        currentPeriodStart: at(-90),
        currentPeriodEnd: at(275),
      })),
      ...drafts
        .filter((d) => d.status === 'ALUMNUS' || d.status === 'INACTIVE')
        .map((d) => ({
          id: randomUUID(),
          tenantId,
          memberId: d.id,
          tierId: t.lid,
          status: d.status === 'ALUMNUS' ? ('EXPIRED' as const) : ('ACTIVE' as const),
          startsAt: at(-500),
          endsAt: d.status === 'ALUMNUS' ? at(-20) : null,
        })),
    ],
  });

  // Billing run that produced this year's dues invoices.
  const runId = randomUUID();
  const invoiced = actives.filter((d) => d.index !== 0 && d.index !== 1 && d.index % 17 !== 6);
  await tx.billingRun.create({
    data: {
      id: runId,
      tenantId,
      periodKey: String(year),
      status: 'COMPLETED',
      params: {},
      candidates: invoiced.length,
      invoicedCount: invoiced.length,
      skippedCount: 0,
      totalCents: invoiced.reduce((n, d) => n + priceOf(tierOf(d)), 0),
      startedAt: at(-60),
      finishedAt: at(-60),
      createdAt: at(-60),
    },
  });

  type Plan =
    'PAID_DD' | 'PAID_BANK' | 'OPEN_FRESH' | 'OPEN_OVERDUE' | 'PARTIAL' | 'VOID' | 'CREDITED';
  const planOf = (n: number): Plan => {
    const r = n % 20;
    if (r < 7) return 'PAID_DD';
    if (r < 12) return 'PAID_BANK';
    if (r < 15) return 'OPEN_FRESH';
    if (r < 18) return 'OPEN_OVERDUE';
    if (r === 18) return 'PARTIAL';
    return n % 40 === 19 ? 'VOID' : 'CREDITED';
  };

  const invoices: Array<{
    id: string;
    chargeId: string;
    d: Draft;
    number: string;
    cents: number;
    plan: Plan;
    seq: number;
  }> = [];
  invoiced.forEach((d, n) => {
    const plan = planOf(n);
    // The very first invoices must be payable via a mandate-less member for the "open" demo, so
    // OPEN_* invoices go to members with a mandate where possible (collection preview shows items).
    invoices.push({
      id: randomUUID(),
      chargeId: randomUUID(),
      d,
      number: `${year}-${String(n + 1).padStart(4, '0')}`,
      cents: priceOf(tierOf(d)),
      plan,
      seq: n + 1,
    });
  });

  const issueFor = (plan: Plan) =>
    plan === 'OPEN_FRESH' ? -5 : plan === 'OPEN_OVERDUE' ? -45 : plan === 'PARTIAL' ? -30 : -58;
  await tx.invoice.createMany({
    data: invoices.map((inv) => {
      const issued = issueFor(inv.plan);
      const status = inv.plan.startsWith('PAID')
        ? 'PAID'
        : inv.plan === 'PARTIAL'
          ? 'PARTIALLY_PAID'
          : inv.plan === 'VOID'
            ? 'VOID'
            : inv.plan === 'CREDITED'
              ? 'CREDITED'
              : 'OPEN';
      const paidCents =
        status === 'PAID' ? inv.cents : status === 'PARTIALLY_PAID' ? Math.floor(inv.cents / 2) : 0;
      return {
        id: inv.id,
        tenantId,
        memberId: inv.d.id,
        number: inv.number,
        year,
        sequence: inv.seq,
        status: status as 'PAID' | 'PARTIALLY_PAID' | 'VOID' | 'CREDITED' | 'OPEN',
        issueDate: dateOnly(issued),
        dueAt: at(issued + 14),
        totalCents: inv.cents,
        paidCents,
        description: `Contributie ${year}`,
        billTo: {
          name: `${inv.d.first} ${inv.d.prefix ? inv.d.prefix + ' ' : ''}${inv.d.last}`,
          email: inv.d.email,
        },
        billingRunId: runId,
        tierId: tierOf(inv.d),
        periodKey: String(year),
        dedupeKey: `${tierOf(inv.d)}:${year}`,
        payToken: generateToken(24),
        sentAt: at(issued),
        paidAt: status === 'PAID' ? at(issued + 6) : null,
        voidedAt: status === 'VOID' || status === 'CREDITED' ? at(-3) : null,
        voidReason:
          status === 'VOID'
            ? 'Dubbel aangemaakt'
            : status === 'CREDITED'
              ? 'Lid heeft opgezegd, factuur gecrediteerd'
              : null,
        createdAt: at(issued),
      };
    }),
  });
  await tx.invoiceLine.createMany({
    data: invoices.map((inv) => ({
      tenantId,
      invoiceId: inv.id,
      position: 1,
      description: `Contributie ${year}`,
      quantity: 1,
      unitCents: inv.cents,
      amountCents: inv.cents,
    })),
  });
  await tx.charge.createMany({
    data: invoices.map((inv) => {
      const paid = inv.plan.startsWith('PAID');
      const closed = inv.plan === 'VOID' || inv.plan === 'CREDITED';
      return {
        id: inv.chargeId,
        tenantId,
        memberId: inv.d.id,
        invoiceId: inv.id,
        source: 'MEMBERSHIP' as const,
        status: (paid
          ? 'PAID'
          : inv.plan === 'PARTIAL'
            ? 'PARTIALLY_PAID'
            : closed
              ? 'VOID'
              : 'OPEN') as 'PAID' | 'PARTIALLY_PAID' | 'VOID' | 'OPEN',
        description: `${inv.number} Contributie ${year}`,
        amountCents: inv.cents,
        paidCents: paid ? inv.cents : inv.plan === 'PARTIAL' ? Math.floor(inv.cents / 2) : 0,
        dueAt: at(issueFor(inv.plan) + 14),
        voidedAt: closed ? at(-3) : null,
      };
    }),
  });
  const paying = invoices.filter((i) => i.plan.startsWith('PAID') || i.plan === 'PARTIAL');
  const payments = paying.map((inv) => ({
    id: randomUUID(),
    inv,
    amount: inv.plan === 'PARTIAL' ? Math.floor(inv.cents / 2) : inv.cents,
  }));
  await tx.payment.createMany({
    data: payments.map(({ id, inv, amount }) => ({
      id,
      tenantId,
      memberId: inv.d.id,
      provider:
        inv.plan === 'PAID_DD' ? ('SEPA_DIRECT_DEBIT' as const) : ('BANK_TRANSFER' as const),
      status: 'PAID' as const,
      amountCents: amount,
      description: `Factuur ${inv.number}`,
      paidAt: at(issueFor(inv.plan) + 6),
    })),
  });
  await tx.paymentAllocation.createMany({
    data: payments.map(({ id, inv, amount }) => ({
      tenantId,
      paymentId: id,
      chargeId: inv.chargeId,
      amountCents: amount,
    })),
  });
  await tx.billingCounter.createMany({
    data: [{ tenantId, key: `invoice:${year}`, value: invoices.length }],
  });

  // --- SEPA mandates -------------------------------------------------------------

  const withIban = actives.filter((d) => d.index % 3 !== 2 && d.index !== 2);
  const mandateMembers = withIban.slice(0, 34);
  await tx.sepaMandate.createMany({
    data: mandateMembers.map((d, n) => {
      const iban = encryptIban(ibanFor(d.index));
      const revoked = n === 33;
      return {
        id: randomUUID(),
        tenantId,
        memberId: d.id,
        reference: `MNDT-${String(n + 1).padStart(6, '0')}`,
        ibanEncrypted: iban.encrypted,
        ibanHash: iban.hash,
        bic: 'INGBNL2A',
        accountHolder: `${d.first} ${d.prefix ? d.prefix + ' ' : ''}${d.last}`,
        signedAt: dateOnly(-120 - n),
        signedVia: (n % 4 === 0 ? 'PAPER' : 'APP') as 'PAPER' | 'APP',
        sequence: (invoices.some((i) => i.d.id === d.id && i.plan === 'PAID_DD')
          ? 'RCUR'
          : 'FRST') as 'RCUR' | 'FRST',
        status: (revoked ? 'REVOKED' : 'ACTIVE') as 'REVOKED' | 'ACTIVE',
        revokedAt: revoked ? at(-10) : null,
        revokedReason: revoked ? 'Lid heeft de machtiging ingetrokken' : null,
        creditorId: 'NL98ZZZ123456780000',
        lastCollectedAt: invoices.some((i) => i.d.id === d.id && i.plan === 'PAID_DD')
          ? at(-52)
          : null,
      };
    }),
  });
  await tx.billingCounter.create({
    data: { tenantId, key: 'mandate', value: mandateMembers.length },
  });

  // --- bank statement to match ---------------------------------------------------

  const statementId = randomUUID();
  const overdue = invoices.filter((i) => i.plan === 'OPEN_OVERDUE' && i.d.index % 3 !== 2);
  const fresh = invoices.filter((i) => i.plan === 'OPEN_FRESH' && i.d.index % 3 !== 2);
  const paidBank = invoices.filter((i) => i.plan === 'PAID_BANK');
  const lines: Prisma.BankLineCreateManyInput[] = [];
  const lineFor = (
    inv: (typeof invoices)[number],
    status: 'MATCHED' | 'UNMATCHED',
    daysAgo: number,
    remittance: string,
  ) => {
    const iban = encryptIban(ibanFor(inv.d.index));
    lines.push({
      id: randomUUID(),
      tenantId,
      statementId,
      uniqueKey: randomUUID().replace(/-/g, ''),
      direction: 'CREDIT',
      amountCents: inv.cents,
      bookingDate: dateOnly(-daysAgo),
      valueDate: dateOnly(-daysAgo),
      counterpartyName:
        `${inv.d.first[0]}. ${inv.d.prefix ? inv.d.prefix + ' ' : ''}${inv.d.last}`.toUpperCase(),
      counterpartyIbanEncrypted: iban.encrypted,
      counterpartyIbanHash: iban.hash,
      remittance,
      status,
      matchMethod: status === 'MATCHED' ? 'REFERENCE' : null,
      matchedInvoiceId: status === 'MATCHED' ? inv.id : null,
      resolvedAt: status === 'MATCHED' ? at(-daysAgo) : null,
    });
  };
  paidBank
    .slice(0, 5)
    .forEach((inv, n) => lineFor(inv, 'MATCHED', 12 + n, `${inv.number} contributie`));
  overdue
    .slice(0, 3)
    .forEach((inv, n) => lineFor(inv, 'UNMATCHED', 2 + n, `Contributie ${year} ${inv.d.last}`));
  fresh.slice(0, 2).forEach((inv, n) => lineFor(inv, 'UNMATCHED', 1 + n, inv.number));
  const unmatched = lines.filter((l) => l.status === 'UNMATCHED').length;
  lines.push(
    {
      id: randomUUID(),
      tenantId,
      statementId,
      uniqueKey: randomUUID().replace(/-/g, ''),
      direction: 'DEBIT',
      amountCents: 2_950,
      bookingDate: dateOnly(-4),
      valueDate: dateOnly(-4),
      counterpartyName: 'KAMER VAN KOOPHANDEL',
      remittance: 'Uittreksel handelsregister',
      status: 'UNMATCHED',
    },
    {
      id: randomUUID(),
      tenantId,
      statementId,
      uniqueKey: randomUUID().replace(/-/g, ''),
      direction: 'CREDIT',
      amountCents: 5_000,
      bookingDate: dateOnly(-6),
      valueDate: dateOnly(-6),
      counterpartyName: 'STICHTING ALUMNI FONDS',
      remittance: 'Bijdrage lustrumdiner',
      status: 'UNMATCHED',
    },
  );
  await tx.bankStatement.create({
    data: {
      id: statementId,
      tenantId,
      filename: `camt053-${year}-oktober.xml`,
      fileHash: randomUUID().replace(/-/g, ''),
      accountIban: creditorIban,
      statementRef: `STMT-${year}-10`,
      fromDate: dateOnly(-30),
      toDate: dateOnly(-1),
      lineCount: lines.length,
      newCount: lines.length,
      duplicateCount: 0,
      matchedCount: lines.length - unmatched - 2,
      unmatchedCount: unmatched + 2,
      createdAt: at(-1),
    },
  });
  await tx.bankLine.createMany({ data: lines });

  // --- applications waiting for approval -------------------------------------------

  const pending = drafts.filter((d) => d.status === 'PENDING_APPROVAL');
  const motivations = [
    'Ik studeer pas sinds september in Utrecht en zoek een vereniging om nieuwe mensen te ontmoeten.',
    'Via een vriend hoorde ik over de pubquiz, dat leek me geweldig. Ik wil graag lid worden!',
    'Ik ben op zoek naar een leuke vereniging naast mijn studie en wil graag helpen met organiseren.',
    'Mijn zus is al lid en vertelde enthousiast over het lustrumdiner.',
    'Graag wil ik me aansluiten bij de vereniging; ik doe ook mee aan het kennismakingsweekend.',
    'Ik wil mijn netwerk uitbreiden en hou van borrels en spelletjesavonden.',
  ];
  await tx.membershipApplication.createMany({
    data: pending.map((d, n) => ({
      tenantId,
      memberId: d.id,
      requestedTierId: n % 3 === 0 ? t.aspirant : t.lid,
      motivation: motivations[n % motivations.length]!,
      answers: { studie: 'Rechten' },
      submittedAt: at(-(n + 1)),
    })),
  });
  const resigner = actives[20]!;
  await tx.resignationRequest.create({
    data: {
      tenantId,
      memberId: resigner.id,
      status: 'PENDING',
      desiredEndDate: at(30),
      reason: 'Ik ga volgend semester op uitwisseling naar Spanje.',
    },
  });

  // --- activities --------------------------------------------------------------------

  const board = drafts[0]!;
  const mk = (
    title: string,
    slug: string,
    startDays: number,
    hours: number,
    extra: Partial<Prisma.ActivityCreateManyInput> = {},
  ): Prisma.ActivityCreateManyInput & { id: string } => ({
    id: randomUUID(),
    tenantId,
    title,
    slug,
    status: 'PUBLISHED' as const,
    publishedAt: at(startDays - 14),
    startsAt: at(startDays, 20),
    endsAt: at(startDays, 20 + hours),
    timezone: 'Europe/Amsterdam',
    visibility: 'PUBLIC' as const,
    committeeId: c.ac,
    createdByMemberId: board.id,
    ...extra,
  });
  const acts = [
    mk('Introductieborrel', 'introductieborrel', 5, 3, {
      description: 'Maak kennis met de vereniging onder het genot van een drankje.',
      locationName: 'Sociëteit De Gouden Leeuw',
      locationAddress: 'Oudegracht 100, Utrecht',
      capacity: 40,
      category: 'Borrel',
    }),
    mk('Pubquiz', 'pubquiz', 9, 3, {
      description: 'Teams van maximaal vier personen. Wie weet het meeste van wereldcapitales?',
      locationName: 'Café Het Hoekje',
      capacity: 60,
      category: 'Spel',
    }),
    mk('Lustrumdiner', 'lustrumdiner', 20, 4, {
      description: 'Driegangendiner ter ere van ons lustrum.',
      locationName: 'Restaurant Domzicht',
      capacity: 20,
      waitlistEnabled: true,
      priceCents: 2_500,
      requiresPayment: true,
      visibility: 'MEMBERS' as const,
      category: 'Diner',
      collectAvailability: false,
      committeeId: c.feest,
    }),
    mk('Algemene Ledenvergadering', 'alv', 30, 2, {
      description: 'Stemmen over de begroting en de nieuwe kascommissie.',
      locationName: 'Collegezaal 4',
      visibility: 'MEMBERS' as const,
      category: 'Vergadering',
      collectAvailability: true,
    }),
    {
      ...mk('Kennismakingsweekend', 'kennismakingsweekend', 60, 40, {
        description: 'Concept: nog te plannen.',
        capacity: 30,
        category: 'Weekend',
      }),
      status: 'DRAFT' as const,
      publishedAt: null,
    },
    mk('Nieuwjaarsborrel', 'nieuwjaarsborrel', -25, 4, {
      status: 'COMPLETED' as const,
      locationName: 'Sociëteit De Gouden Leeuw',
      capacity: 50,
      category: 'Borrel',
    }),
    mk('Kroegentocht', 'kroegentocht', -10, 5, {
      status: 'COMPLETED' as const,
      capacity: 40,
      category: 'Borrel',
    }),
  ];
  await tx.activity.createMany({ data: acts });
  const signupRows: Prisma.ActivitySignupCreateManyInput[] = [];
  const counts = new Map<string, { reg: number; wait: number }>();
  const signupFor = (act: (typeof acts)[number], from: number, count: number, past = false) => {
    const people = actives.slice(from, from + count);
    let reg = 0;
    let wait = 0;
    people.forEach((p) => {
      const full = act.capacity != null && reg >= act.capacity;
      if (full) wait += 1;
      else reg += 1;
      signupRows.push({
        tenantId,
        activityId: act.id,
        memberId: p.id,
        status: full
          ? 'WAITLISTED'
          : past
            ? p.index % 7 === 0
              ? 'NO_SHOW'
              : 'ATTENDED'
            : 'REGISTERED',
        waitlistPosition: full ? wait : null,
        registeredAt: at(-(count - (people.indexOf(p) % 10))),
        attendedAt: past && p.index % 7 !== 0 ? act.startsAt : null,
      });
    });
    counts.set(act.id, { reg, wait });
  };
  signupFor(acts[0]!, 0, 24);
  signupFor(acts[1]!, 3, 18);
  signupFor(acts[2]!, 2, 24); // capacity 20 -> 4 on the waiting list
  signupFor(acts[3]!, 0, 15);
  signupFor(acts[5]!, 0, 30, true);
  signupFor(acts[6]!, 5, 22, true);
  await tx.activitySignup.createMany({ data: signupRows });
  for (const [id, { reg, wait }] of counts) {
    await tx.activity.update({
      where: { id },
      data: { registeredCount: reg, waitlistCount: wait },
    });
  }
  await tx.activitySeries.create({
    data: {
      tenantId,
      title: 'Wekelijkse donderdagborrel',
      rrule: 'FREQ=WEEKLY;BYDAY=TH',
      timezone: 'Europe/Amsterdam',
      startsAt: at(3, 20),
      durationMinutes: 180,
      locationName: 'Sociëteit De Gouden Leeuw',
      capacity: 80,
      visibility: 'MEMBERS',
      committeeId: c.ac,
      category: 'Borrel',
    },
  });

  await tx.signupForm.create({
    data: {
      tenantId,
      slug: 'lid-worden',
      title: 'Lid worden',
      introText: 'Meld je aan als lid. Betalen kan direct met iDEAL (in de demo gesimuleerd).',
      tierId: t.lid,
      customFieldIds: [field],
      paymentOnSignup: true,
      mandateOnSignup: false,
      active: true,
    },
  });

  await tx.auditLog.createMany({
    data: [
      ['member.created', 'Member', drafts[9]!.id, -9],
      ['invoice.created', 'Invoice', invoices[0]!.id, -58],
      ['billing.run_executed', 'BillingRun', runId, -60],
      ['bank.statement_uploaded', 'BankStatement', statementId, -1],
      ['activity.published', 'Activity', acts[0]!.id, -14],
    ].map(([action, entityType, entityId, days]) => ({
      tenantId,
      actorType: 'MEMBER' as const,
      actorId: board.id,
      actorLabel: 'Marieke van der Berg',
      action: action as string,
      entityType: entityType as string,
      entityId: entityId as string,
      createdAt: at(days as number),
    })),
  });

  return { board: drafts[0]!.id, treasurer: drafts[1]!.id, member: drafts[2]!.id };
}
