import {
  DEFAULT_FIELD_POLICY,
  emailSchema,
  bicSchema,
  isColumnAsked,
  missingRequiredColumns,
  type FieldPolicy,
  isValidIban,
  normalizeIban,
  type ImportOptions,
  type ImportReport,
  type ImportRowIssue,
} from '@memberadmin/contracts';
import { forTenant } from '@memberadmin/database';
import { loadFieldPolicy } from '../services/field-policy-service';
import type { ParsedSheet } from './parse';

/** Per-field maximum lengths, matching the member columns. */
const TEXT_LIMITS: Record<string, number> = {
  firstName: 100,
  namePrefix: 40,
  lastName: 100,
  preferredName: 100,
  phone: 32,
  addressLine1: 200,
  addressLine2: 200,
  postalCode: 16,
  city: 120,
  studentNumber: 64,
  institution: 200,
  accountHolder: 200,
  emergencyContactName: 200,
  emergencyContactPhone: 32,
};

/** Targets where several source columns are concatenated instead of first-non-empty. */
const JOIN_WITH: Record<string, string> = { addressLine1: ' ', fullName: ' ', notes: '\n' };

const STATUS_WORDS: Record<string, string> = {
  prospect: 'PROSPECT',
  aspirant: 'PROSPECT',
  'aspirant lid': 'PROSPECT',
  'pending approval': 'PENDING_APPROVAL',
  'in behandeling': 'PENDING_APPROVAL',
  aangemeld: 'PENDING_APPROVAL',
  active: 'ACTIVE',
  actief: 'ACTIVE',
  lid: 'ACTIVE',
  inactive: 'INACTIVE',
  inactief: 'INACTIVE',
  slapend: 'INACTIVE',
  alumnus: 'ALUMNUS',
  alumni: 'ALUMNUS',
  'oud lid': 'ALUMNUS',
  'oud-lid': 'ALUMNUS',
  'ex lid': 'ALUMNUS',
  'ex-lid': 'ALUMNUS',
  opgezegd: 'ALUMNUS',
  uitgeschreven: 'ALUMNUS',
  rejected: 'REJECTED',
  afgewezen: 'REJECTED',
  blocked: 'BLOCKED',
  geblokkeerd: 'BLOCKED',
};

const COUNTRIES: Record<string, string> = {
  nederland: 'NL',
  netherlands: 'NL',
  holland: 'NL',
  belgie: 'BE',
  belgium: 'BE',
  duitsland: 'DE',
  germany: 'DE',
  frankrijk: 'FR',
  france: 'FR',
  'verenigd koninkrijk': 'GB',
  'united kingdom': 'GB',
  spanje: 'ES',
  spain: 'ES',
  italie: 'IT',
  italy: 'IT',
};

const PREFIXES = new Set([
  'van',
  'de',
  'der',
  'den',
  'ten',
  'ter',
  'het',
  "'t",
  'te',
  'op',
  'in',
  'von',
]);

const fold = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// --- Value parsers (exported for tests) ---------------------------------------

/** `YYYY-MM-DD`, `DD-MM-YYYY`, `DD/MM/YYYY`, `DD.MM.YYYY` or an Excel serial. UTC midnight. */
export function parseImportDate(raw: string): Date | 'invalid' | null {
  const value = raw.trim();
  if (!value) return null;
  let y: number, m: number, d: number;
  let match: RegExpMatchArray | null;
  if ((match = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/))) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])] as [number, number, number];
  } else if ((match = value.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) {
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])] as [number, number, number];
  } else if (/^\d{5}$/.test(value)) {
    // Excel serial (days since 1899-12-30).
    return new Date(Date.UTC(1899, 11, 30) + Number(value) * 86_400_000);
  } else return 'invalid';
  const date = new Date(Date.UTC(y, m - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== m - 1 ||
    date.getUTCDate() !== d ||
    y < 1900
  ) {
    return 'invalid';
  }
  return date;
}

/** Normalised Dutch postcode (`1234 AB`) or null when it is not one. */
export function normaliseDutchPostcode(raw: string): string | null {
  const match = raw.trim().match(/^([1-9]\d{3})\s?([A-Za-z]{2})$/);
  if (!match) return null;
  const letters = match[2]!.toUpperCase();
  if (['SA', 'SD', 'SS'].includes(letters)) return null;
  return `${match[1]} ${letters}`;
}

/** "Jan van der Berg" -> Jan / van der / Berg; "Berg, Jan van der" -> Jan / van der / Berg. */
export function splitFullName(full: string): {
  firstName: string;
  namePrefix: string;
  lastName: string;
} {
  const text = full.trim().replace(/\s+/g, ' ');
  if (text.includes(',')) {
    const [last = '', rest = ''] = text.split(',', 2).map((s) => s.trim());
    const tokens = rest.split(' ');
    const prefix: string[] = [];
    while (tokens.length > 1 && PREFIXES.has(tokens[tokens.length - 1]!.toLowerCase())) {
      prefix.unshift(tokens.pop()!);
    }
    return { firstName: tokens.join(' '), namePrefix: prefix.join(' '), lastName: last };
  }
  const tokens = text.split(' ');
  if (tokens.length === 1) return { firstName: '', namePrefix: '', lastName: text };
  const first = tokens.shift()!;
  const prefix: string[] = [];
  while (tokens.length > 1 && PREFIXES.has(tokens[0]!.toLowerCase())) prefix.push(tokens.shift()!);
  return { firstName: first, namePrefix: prefix.join(' '), lastName: tokens.join(' ') };
}

export function parseBooleanCell(raw: string): boolean | null {
  const v = fold(raw);
  if (['ja', 'yes', 'y', 'true', '1', 'x', 'waar', 'j'].includes(v)) return true;
  if (['nee', 'no', 'n', 'false', '0', 'onwaar'].includes(v)) return false;
  return null;
}

// --- Preparation ---------------------------------------------------------------

export interface PreparedRow {
  row: number;
  email: string;
  action: 'create' | 'update' | 'skip' | 'error';
  existingId: string | null;
  data: Record<string, string | Date | null>;
  iban: string | null;
  status: string | null;
  statusExplicit: boolean;
  joinedAt: Date | null;
  leftAt: Date | null;
  customFields: Record<string, unknown>;
  tierId: string | null;
  groupNames: string[];
  note: string | null;
}

export interface PreparedImport {
  rows: PreparedRow[];
  report: ImportReport;
}

export interface ImportLookups {
  tiers: Map<string, string>;
  groups: Map<string, string>;
  customFields: Map<string, { key: string; type: string; options: string[]; required: boolean }>;
  existing: Map<string, { id: string; deletedAt: Date | null }>;
  /** The association's field policy; absent means the defaults. */
  policy?: FieldPolicy;
}

const MAX_REPORTED_ISSUES = 500;

export async function loadLookups(tenantId: string, emails: string[]): Promise<ImportLookups> {
  const db = forTenant(tenantId);
  const [tiers, groups, fields, policy] = await Promise.all([
    db.membershipTier.findMany({ where: { archivedAt: null }, select: { id: true, name: true } }),
    db.memberGroup.findMany({ select: { id: true, name: true, slug: true } }),
    db.customFieldDefinition.findMany({
      where: { archivedAt: null },
      select: { key: true, type: true, options: true, required: true },
    }),
    loadFieldPolicy(tenantId),
  ]);
  const existing = new Map<string, { id: string; deletedAt: Date | null }>();
  for (let i = 0; i < emails.length; i += 1000) {
    const found = await db.member.findMany({
      where: { email: { in: emails.slice(i, i + 1000) } },
      select: { id: true, email: true, deletedAt: true },
    });
    for (const m of found) existing.set(m.email, { id: m.id, deletedAt: m.deletedAt });
  }
  return {
    tiers: new Map(tiers.map((t) => [fold(t.name), t.id])),
    groups: new Map(
      groups.flatMap((g) => [[fold(g.name), g.id] as const, [fold(g.slug), g.id] as const]),
    ),
    customFields: new Map(fields.map((f) => [f.key.toLowerCase(), f])),
    existing,
    policy,
  };
}

/** Resolves mapped values of one row: target -> raw string. */
function collect(
  row: string[],
  columns: Array<{ index: number; target: string }>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const { index, target } of columns) {
    const value = (row[index] ?? '').trim();
    if (!value) continue;
    const joiner = JOIN_WITH[target];
    const prev = out.get(target);
    if (prev === undefined) out.set(target, value);
    else if (joiner !== undefined) out.set(target, `${prev}${joiner}${value}`);
  }
  return out;
}

export function emailsOf(sheet: ParsedSheet, mapping: Record<string, string | null>): string[] {
  const idx = sheet.headers.findIndex((h) => mapping[h] === 'email');
  if (idx < 0) return [];
  return sheet.rows.map((r) => (r[idx] ?? '').trim().toLowerCase()).filter(Boolean);
}

export function prepareRows(
  sheet: ParsedSheet,
  mapping: Record<string, string | null>,
  options: ImportOptions,
  lookups: ImportLookups,
): PreparedImport {
  const columns = sheet.headers
    .map((h, index) => ({ index, target: mapping[h] ?? null }))
    .filter((c): c is { index: number; target: string } => c.target !== null);
  const targets = new Set(columns.map((c) => c.target));

  const issues: ImportRowIssue[] = [];
  let issuesTruncated = false;
  const unmatched = {
    tiers: new Set<string>(),
    groups: new Set<string>(),
    customFields: new Set<string>(),
  };
  const groupsToCreate = new Map<string, string>();

  const addIssue = (issue: ImportRowIssue) => {
    if (issues.length < MAX_REPORTED_ISSUES) issues.push(issue);
    else issuesTruncated = true;
  };

  // Mapping-level problems are reported once, on row 1 (the header).
  for (const target of targets) {
    if (target.startsWith('custom:') && !lookups.customFields.has(target.slice(7).toLowerCase())) {
      unmatched.customFields.add(target.slice(7));
      addIssue({
        row: 1,
        level: 'warning',
        field: target,
        code: 'custom_field_unknown',
        message: `No custom field "${target.slice(7)}"; the column is ignored`,
      });
    }
  }
  const policy = lookups.policy ?? DEFAULT_FIELD_POLICY;
  for (const target of targets) {
    if (!target.startsWith('custom:') && !isColumnAsked(policy, target, 'create')) {
      addIssue({
        row: 1,
        level: 'warning',
        field: target,
        code: 'field_off',
        message: `"${target}" is switched off for this association; the column is ignored`,
      });
    }
  }
  if (!targets.has('email')) {
    addIssue({
      row: 1,
      level: 'error',
      field: 'email',
      code: 'email_unmapped',
      message: 'No column is mapped to email',
    });
  }
  if (!targets.has('fullName') && !(targets.has('firstName') && targets.has('lastName'))) {
    addIssue({
      row: 1,
      level: 'error',
      field: 'lastName',
      code: 'name_unmapped',
      message: 'Map first and last name columns, or a single full-name column',
    });
  }

  const rows: PreparedRow[] = [];
  const seen = new Map<string, number>();
  let create = 0,
    update = 0,
    skip = 0,
    errorRows = 0,
    warningRows = 0;
  const mappingBroken = issues.some((i) => i.level === 'error');

  sheet.rows.forEach((cells, i) => {
    const rowNumber = i + 2;
    const rowIssues: ImportRowIssue[] = [];
    const err = (field: string | null, code: string, message: string) =>
      rowIssues.push({ row: rowNumber, level: 'error', field, code, message });
    const warn = (field: string | null, code: string, message: string) =>
      rowIssues.push({ row: rowNumber, level: 'warning', field, code, message });

    const values = collect(cells, columns);
    const data: PreparedRow['data'] = {};
    const customFields: Record<string, unknown> = {};

    // email
    let email = '';
    const rawEmail = values.get('email');
    if (!rawEmail) err('email', 'email_missing', 'Email is required');
    else {
      const parsed = emailSchema.safeParse(rawEmail);
      if (!parsed.success)
        err('email', 'email_invalid', `"${rawEmail}" is not a valid email address`);
      else email = parsed.data;
    }

    // names
    const full = values.get('fullName');
    let firstName = values.get('firstName') ?? '';
    let namePrefix = values.get('namePrefix') ?? '';
    let lastName = values.get('lastName') ?? '';
    if (full && (!firstName || !lastName)) {
      const split = splitFullName(full);
      firstName ||= split.firstName;
      namePrefix ||= split.namePrefix;
      lastName ||= split.lastName;
      warn('fullName', 'name_split', `Split "${full}" into first and last name; check the result`);
    }
    if (!lastName) err('lastName', 'last_name_missing', 'Last name is required');
    if (!firstName) {
      if (lastName && full && !firstName) {
        firstName = lastName;
        warn('firstName', 'first_name_missing', 'No first name found; the last name was used');
      } else err('firstName', 'first_name_missing', 'First name is required');
    }
    data.firstName = firstName;
    data.lastName = lastName;
    if (namePrefix) data.namePrefix = namePrefix;

    for (const field of Object.keys(TEXT_LIMITS)) {
      if (field === 'firstName' || field === 'lastName' || field === 'namePrefix') continue;
      const v = values.get(field);
      if (v !== undefined) data[field] = v;
    }
    for (const [field, limit] of Object.entries(TEXT_LIMITS)) {
      const v = data[field];
      if (typeof v === 'string' && v.length > limit)
        err(field, 'too_long', `${field} is longer than ${limit} characters`);
    }

    // country + postcode
    const rawCountry = values.get('country');
    let country: string | null = null;
    if (rawCountry) {
      const v = rawCountry.trim();
      country = /^[A-Za-z]{2}$/.test(v) ? v.toUpperCase() : (COUNTRIES[fold(v)] ?? null);
      if (!country) warn('country', 'country_unknown', `Unknown country "${v}"; left empty`);
      else data.country = country;
    }
    if (typeof data.postalCode === 'string' && (!country || country === 'NL')) {
      const pc = normaliseDutchPostcode(data.postalCode);
      if (pc) data.postalCode = pc;
      else
        warn(
          'postalCode',
          'postcode_invalid',
          `"${data.postalCode}" is not a Dutch postcode (kept as is)`,
        );
    }
    if (typeof data.phone === 'string' && !/\d/.test(data.phone)) {
      warn('phone', 'phone_invalid', `"${data.phone}" does not look like a phone number`);
    }

    // IBAN / BIC
    let iban: string | null = null;
    const rawIban = values.get('iban');
    if (rawIban) {
      const n = normalizeIban(rawIban);
      if (isValidIban(n)) iban = n;
      else err('iban', 'iban_invalid', `"${rawIban}" is not a valid IBAN`);
    }
    const rawBic = values.get('bic');
    if (rawBic) {
      const parsed = bicSchema.safeParse(rawBic);
      if (parsed.success && parsed.data) data.bic = parsed.data;
      else warn('bic', 'bic_invalid', `"${rawBic}" is not a valid BIC; left empty`);
    }

    // locale
    const rawLocale = values.get('locale');
    if (rawLocale) {
      const l = fold(rawLocale);
      const mapped = ['nederlands', 'dutch', 'nl'].includes(l)
        ? 'nl'
        : ['engels', 'english', 'en'].includes(l)
          ? 'en'
          : null;
      if (mapped) data.locale = mapped;
      else warn('locale', 'locale_unknown', `Unknown language "${rawLocale}"; left empty`);
    }

    // dates
    const dateField = (field: 'dateOfBirth' | 'joinedAt' | 'leftAt'): Date | null => {
      const raw = values.get(field);
      if (!raw) return null;
      // Congressus allows a bare year for "Member From"; it means 1 September of that year.
      const parsed =
        field === 'joinedAt' && /^(19|20)\d{2}$/.test(raw)
          ? new Date(Date.UTC(Number(raw), 8, 1))
          : parseImportDate(raw);
      if (parsed === 'invalid' || parsed === null) {
        err(field, 'date_invalid', `"${raw}" is not a date (use YYYY-MM-DD or DD-MM-YYYY)`);
        return null;
      }
      return parsed;
    };
    const dob = dateField('dateOfBirth');
    if (dob) {
      if (dob > new Date()) err('dateOfBirth', 'date_future', 'Date of birth is in the future');
      else data.dateOfBirth = dob;
    }
    const joinedAt = dateField('joinedAt');
    const leftAt = dateField('leftAt');
    if (joinedAt && leftAt && leftAt < joinedAt)
      warn('leftAt', 'dates_inverted', 'End date is before the start date');

    // status
    let status: string | null = null;
    let statusExplicit = false;
    const rawStatus = values.get('status');
    if (rawStatus) {
      const s =
        STATUS_WORDS[fold(rawStatus)] ??
        (/^[A-Z_]+$/.test(rawStatus.toUpperCase())
          ? rawStatus.toUpperCase().replace(/ /g, '_')
          : null);
      if (s && Object.values(STATUS_WORDS).includes(s)) {
        status = s;
        statusExplicit = true;
      } else err('status', 'status_unknown', `Unknown status "${rawStatus}"`);
    }
    if (!status)
      status =
        leftAt && leftAt <= new Date() && !targets.has('status')
          ? 'ALUMNUS'
          : options.defaultStatus;

    // tier
    let tierId: string | null = null;
    const rawTier = values.get('tier');
    if (rawTier) {
      tierId = lookups.tiers.get(fold(rawTier)) ?? null;
      if (!tierId) {
        unmatched.tiers.add(rawTier);
        err('tier', 'tier_unknown', `No membership type named "${rawTier}"`);
      }
    } else if (options.defaultTierId) tierId = options.defaultTierId;
    if (tierId && status !== 'ACTIVE' && status !== 'INACTIVE') {
      warn(
        'tier',
        'tier_ignored',
        `Membership type is only started for active or inactive members (status ${status})`,
      );
      tierId = null;
    }

    // groups
    const groupNames: string[] = [];
    const rowGroupsToCreate: Array<[string, string]> = [];
    for (const rawName of (values.get('groups') ?? '')
      .split(/[;|,]/)
      .map((s) => s.trim())
      .filter(Boolean)) {
      // Congressus writes "Folder/Group [2016-09-10#2017-09-09]"; keep only the group name.
      const noYear = rawName.replace(/\s*\[[^\]]*\]\s*$/, '').trim();
      const name = lookups.groups.has(fold(noYear))
        ? noYear
        : (noYear.split('/').pop() ?? noYear).trim();
      if (!name) continue;
      if (lookups.groups.has(fold(name))) groupNames.push(name);
      else if (options.createMissingGroups) {
        rowGroupsToCreate.push([fold(name), name]);
        groupNames.push(name);
      } else {
        unmatched.groups.add(name);
        warn('groups', 'group_unknown', `No group named "${name}"; skipped`);
      }
    }

    // custom fields
    for (const [target, raw] of values) {
      if (!target.startsWith('custom:')) continue;
      const def = lookups.customFields.get(target.slice(7).toLowerCase());
      if (!def) continue;
      const bad = (message: string) => err(target, 'custom_invalid', `${def.key}: ${message}`);
      switch (def.type) {
        case 'NUMBER': {
          const n = Number(raw.replace(',', '.'));
          if (Number.isFinite(n)) customFields[def.key] = n;
          else bad(`"${raw}" is not a number`);
          break;
        }
        case 'BOOLEAN': {
          const b = parseBooleanCell(raw);
          if (b === null) bad(`"${raw}" is not yes/no`);
          else customFields[def.key] = b;
          break;
        }
        case 'DATE': {
          const d = parseImportDate(raw);
          if (d instanceof Date) customFields[def.key] = d.toISOString().slice(0, 10);
          else bad(`"${raw}" is not a date`);
          break;
        }
        case 'SELECT': {
          const opt = def.options.find((o) => fold(o) === fold(raw));
          if (opt) customFields[def.key] = opt;
          else bad(`"${raw}" is not one of: ${def.options.join(', ')}`);
          break;
        }
        case 'MULTI_SELECT': {
          const picked = raw
            .split(/[;|,]/)
            .map((s) => s.trim())
            .filter(Boolean);
          const mapped = picked.map((p) => def.options.find((o) => fold(o) === fold(p)));
          if (mapped.some((m) => !m)) bad(`contains a value outside: ${def.options.join(', ')}`);
          else customFields[def.key] = mapped;
          break;
        }
        default:
          customFields[def.key] = raw;
      }
    }

    // Details the association does not collect are dropped (reported once, on the header row).
    for (const key of Object.keys(data)) {
      if (!isColumnAsked(policy, key, 'create')) delete data[key];
    }

    // duplicates
    let existingId: string | null = null;
    let action: PreparedRow['action'] = 'create';
    if (email) {
      const firstSeen = seen.get(email);
      if (firstSeen !== undefined)
        err('email', 'duplicate_in_file', `Same email as row ${firstSeen}`);
      else seen.set(email, rowNumber);
      const existing = lookups.existing.get(email);
      if (existing) {
        if (existing.deletedAt)
          err('email', 'email_trashed', 'This member is in the trash; restore them first');
        else {
          existingId = existing.id;
          action = options.onDuplicate === 'update' ? 'update' : 'skip';
          warn(
            'email',
            'email_exists',
            options.onDuplicate === 'update'
              ? 'Existing member will be updated'
              : 'Existing member will be skipped',
          );
        }
      }
    }
    // Required details only matter for people we are about to add; existing members keep what they have.
    if (action === 'create') {
      for (const column of missingRequiredColumns(policy, 'create', data)) {
        err(column, 'field_required', `${column} is required by this association`);
      }
    }
    if (mappingBroken || rowIssues.some((x) => x.level === 'error')) action = 'error';

    if (action === 'error') errorRows++;
    else if (action === 'create') create++;
    else if (action === 'update') update++;
    else skip++;
    if (rowIssues.some((x) => x.level === 'warning')) warningRows++;
    rowIssues.forEach(addIssue);
    if (action !== 'error' && action !== 'skip') {
      for (const [key, name] of rowGroupsToCreate) groupsToCreate.set(key, name);
    }

    rows.push({
      row: rowNumber,
      email,
      action,
      existingId,
      data,
      iban,
      status,
      statusExplicit,
      joinedAt,
      leftAt,
      customFields,
      tierId,
      groupNames,
      note: values.get('notes') ?? null,
    });
  });

  return {
    rows,
    report: {
      totalRows: sheet.rows.length,
      create,
      update,
      skip,
      errorRows,
      warningRows,
      issues,
      issuesTruncated,
      unmatched: {
        tiers: [...unmatched.tiers].slice(0, 100),
        groups: [...unmatched.groups].slice(0, 100),
        customFields: [...unmatched.customFields],
      },
      groupsToCreate: [...groupsToCreate.values()],
    },
  };
}
