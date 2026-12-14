import {
  DEFAULT_FIELD_POLICY,
  POLICY_FIELDS,
  applyFieldPolicy,
  askedFields,
  clearedRequiredColumns,
  compactFieldPolicy,
  isColumnAsked,
  missingRequiredColumns,
  resolveFieldPolicy,
  updateFieldPolicySchema,
  type FieldPolicy,
} from '@memberadmin/contracts';
import { describe, expect, it } from 'vitest';
import { prepareRows } from '../src/import/validate';

const policy = (changes: Partial<FieldPolicy>): FieldPolicy => ({
  ...DEFAULT_FIELD_POLICY,
  ...changes,
});

describe('field policy defaults', () => {
  it('matches what the sign-up form asked before policies existed', () => {
    const signup = askedFields(DEFAULT_FIELD_POLICY, 'signup').map((f) => f.key);
    expect(signup).toEqual(['namePrefix', 'phone', 'dateOfBirth', 'studentNumber', 'institution']);
  });

  it('shows every field on profile and board screens by default', () => {
    expect(askedFields(DEFAULT_FIELD_POLICY, 'edit')).toHaveLength(POLICY_FIELDS.length);
  });

  it('falls back to the defaults for missing or unreadable values', () => {
    expect(resolveFieldPolicy(null)).toEqual(DEFAULT_FIELD_POLICY);
    expect(resolveFieldPolicy('nonsense')).toEqual(DEFAULT_FIELD_POLICY);
    expect(resolveFieldPolicy([])).toEqual(DEFAULT_FIELD_POLICY);
    expect(resolveFieldPolicy({ phone: 'MAYBE', pronouns: 'OFF' })).toEqual({
      ...DEFAULT_FIELD_POLICY,
      pronouns: 'OFF',
    });
  });

  it('stores only what differs from the defaults', () => {
    expect(compactFieldPolicy(DEFAULT_FIELD_POLICY)).toEqual({});
    expect(compactFieldPolicy(policy({ phone: 'REQUIRED' }))).toEqual({ phone: 'REQUIRED' });
  });

  it('requires a state for every field on update', () => {
    expect(updateFieldPolicySchema.safeParse({ fields: DEFAULT_FIELD_POLICY }).success).toBe(true);
    expect(updateFieldPolicySchema.safeParse({ fields: { phone: 'OFF' } }).success).toBe(false);
    expect(
      updateFieldPolicySchema.safeParse({ fields: { ...DEFAULT_FIELD_POLICY, phone: 'SOMETIMES' } })
        .success,
    ).toBe(false);
  });
});

describe('which fields are asked where', () => {
  const p = policy({ phone: 'REQUIRED', dateOfBirth: 'HIDDEN_AT_SIGNUP', institution: 'OFF' });

  it('sign-up asks required and optional fields only', () => {
    expect(isColumnAsked(p, 'phone', 'signup')).toBe(true);
    expect(isColumnAsked(p, 'dateOfBirth', 'signup')).toBe(false);
    expect(isColumnAsked(p, 'institution', 'signup')).toBe(false);
  });

  it('profile, board and import still accept hidden-at-signup fields but never off ones', () => {
    for (const scope of ['create', 'edit'] as const) {
      expect(isColumnAsked(p, 'dateOfBirth', scope)).toBe(true);
      expect(isColumnAsked(p, 'institution', scope)).toBe(false);
    }
  });

  it('always asks for fields the policy does not govern', () => {
    for (const column of ['firstName', 'lastName', 'email', 'iban', 'photoConsent', 'locale']) {
      expect(isColumnAsked(policy({ phone: 'OFF' }), column, 'signup')).toBe(true);
    }
  });

  it('treats an address as one decision across all its columns', () => {
    const off = policy({ address: 'OFF' });
    for (const column of ['addressLine1', 'addressLine2', 'postalCode', 'city', 'country']) {
      expect(isColumnAsked(off, column, 'edit')).toBe(false);
    }
  });
});

describe('applyFieldPolicy', () => {
  it('drops posted values for fields that are not accepted and reports them', () => {
    const { value, ignored } = applyFieldPolicy(
      policy({ phone: 'OFF', address: 'HIDDEN_AT_SIGNUP' }),
      'signup',
      { firstName: 'Ada', phone: '0612345678', city: 'Leiden', studentNumber: 's123' },
    );
    expect(value).toEqual({ firstName: 'Ada', studentNumber: 's123' });
    expect(ignored.sort()).toEqual(['address', 'phone']);
  });

  it('does not report empty values as ignored', () => {
    const { value, ignored } = applyFieldPolicy(policy({ phone: 'OFF' }), 'edit', {
      phone: '',
      city: null,
    });
    expect(value).toEqual({ city: null });
    expect(ignored).toEqual([]);
  });

  it('does not mutate its input', () => {
    const input = { phone: '0612345678' };
    applyFieldPolicy(policy({ phone: 'OFF' }), 'edit', input);
    expect(input).toEqual({ phone: '0612345678' });
  });
});

describe('required fields', () => {
  it('reports every empty column of a required group', () => {
    const missing = missingRequiredColumns(policy({ address: 'REQUIRED' }), 'signup', {
      addressLine1: 'Kade 1',
      postalCode: ' ',
    });
    expect(missing.sort()).toEqual(['city', 'postalCode']);
  });

  it('needs both emergency contact columns', () => {
    expect(
      missingRequiredColumns(policy({ emergencyContact: 'REQUIRED' }), 'create', {
        emergencyContactName: 'Mum',
      }),
    ).toEqual(['emergencyContactPhone']);
  });

  it('does not demand fields that are optional, hidden or off', () => {
    const p = policy({ phone: 'OPTIONAL', dateOfBirth: 'HIDDEN_AT_SIGNUP', institution: 'OFF' });
    expect(missingRequiredColumns(p, 'signup', {})).toEqual([]);
  });

  it('does not demand a required field that sign-up does not ask (cannot happen: required is always asked)', () => {
    expect(
      missingRequiredColumns(policy({ phone: 'REQUIRED' }), 'signup', { phone: '0612345678' }),
    ).toEqual([]);
  });

  it('lets an edit leave an old, unfilled required field alone', () => {
    const p = policy({ phone: 'REQUIRED' });
    expect(clearedRequiredColumns(p, { city: 'Leiden' }, { phone: null })).toEqual([]);
    expect(clearedRequiredColumns(p, { phone: '' }, { phone: null })).toEqual([]);
  });

  it('refuses to empty a required field that has a value', () => {
    const p = policy({ phone: 'REQUIRED' });
    expect(clearedRequiredColumns(p, { phone: null }, { phone: '0612345678' })).toEqual(['phone']);
    expect(clearedRequiredColumns(p, { phone: '0687654321' }, { phone: '0612345678' })).toEqual([]);
  });
});

describe('importing with a policy', () => {
  const sheet = {
    headers: ['Voornaam', 'Achternaam', 'E-mailadres', 'Telefoon', 'Geboortedatum'],
    rows: [
      ['Jan', 'Berg', 'jan@test.nl', '0612345678', '01-02-2000'],
      ['Piet', 'Klaas', 'piet@test.nl', '', '03-04-2001'],
      ['Anna', 'Smit', 'bestaand@test.nl', '', ''],
    ],
  };
  const mapping = {
    Voornaam: 'firstName',
    Achternaam: 'lastName',
    'E-mailadres': 'email',
    Telefoon: 'phone',
    Geboortedatum: 'dateOfBirth',
  };
  const options = {
    onDuplicate: 'update',
    defaultStatus: 'ACTIVE',
    createMissingGroups: false,
  } as never;
  const lookups = (p: FieldPolicy) => ({
    tiers: new Map(),
    groups: new Map(),
    customFields: new Map(),
    existing: new Map([['bestaand@test.nl', { id: 'm-1', deletedAt: null }]]),
    policy: p,
  });

  it('drops switched-off columns and says so once, on the header row', () => {
    const { rows, report } = prepareRows(
      sheet,
      mapping,
      options,
      lookups(policy({ dateOfBirth: 'OFF' })),
    );
    expect(rows.every((r) => !('dateOfBirth' in r.data))).toBe(true);
    expect(rows[0]!.data.phone).toBe('0612345678');
    expect(report.issues.filter((i) => i.code === 'field_off')).toEqual([
      expect.objectContaining({ row: 1, level: 'warning', field: 'dateOfBirth' }),
    ]);
    expect(report.errorRows).toBe(0);
  });

  it('reports rows that miss a required field, but not members that already exist', () => {
    const { rows, report } = prepareRows(
      sheet,
      mapping,
      options,
      lookups(policy({ phone: 'REQUIRED' })),
    );
    expect(rows.map((r) => r.action)).toEqual(['create', 'error', 'update']);
    expect(report.issues).toContainEqual(
      expect.objectContaining({ row: 3, level: 'error', code: 'field_required', field: 'phone' }),
    );
    expect(report.errorRows).toBe(1);
  });

  it('changes nothing with the default policy', () => {
    const { report } = prepareRows(sheet, mapping, options, lookups(DEFAULT_FIELD_POLICY));
    expect(report.issues.map((i) => i.code)).toEqual(['email_exists']);
  });
});
