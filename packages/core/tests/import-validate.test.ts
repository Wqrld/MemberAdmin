import { describe, expect, it } from 'vitest';
import { parseSpreadsheet } from '../src/import/parse';
import { normaliseHeader, suggestMapping } from '../src/import/presets';
import {
  normaliseDutchPostcode,
  parseImportDate,
  prepareRows,
  splitFullName,
  type ImportLookups,
} from '../src/import/validate';

const lookups = (over: Partial<ImportLookups> = {}): ImportLookups => ({
  tiers: new Map([['volledig lidmaatschap', 'tier-1']]),
  groups: new Map([['recreatief', 'group-1']]),
  customFields: new Map([
    ['shirt_size', { key: 'shirt_size', type: 'SELECT', options: ['S', 'M'], required: false }],
  ]),
  existing: new Map([['bestaand@test.nl', { id: 'm-1', deletedAt: null }]]),
  ...over,
});

const options = {
  onDuplicate: 'skip',
  defaultStatus: 'ACTIVE',
  createMissingGroups: false,
} as const;

describe('value parsers', () => {
  it('parses Dutch and ISO dates and rejects impossible ones', () => {
    expect(parseImportDate('31-12-1990')?.toString()).toContain('1990');
    expect(parseImportDate('1990-12-31')).toEqual(new Date(Date.UTC(1990, 11, 31)));
    expect(parseImportDate('')).toBeNull();
    expect(parseImportDate('30-02-2020')).toBe('invalid');
    expect(parseImportDate('yesterday')).toBe('invalid');
    // Excel serial for 2021-01-01
    expect(parseImportDate('44197')).toEqual(new Date(Date.UTC(2021, 0, 1)));
  });

  it('normalises Dutch postcodes', () => {
    expect(normaliseDutchPostcode('3511ab')).toBe('3511 AB');
    expect(normaliseDutchPostcode('0123 AB')).toBeNull();
    expect(normaliseDutchPostcode('1234 SS')).toBeNull();
  });

  it('splits full names with Dutch prefixes', () => {
    expect(splitFullName('Sanne de Vries')).toEqual({
      firstName: 'Sanne',
      namePrefix: 'de',
      lastName: 'Vries',
    });
    expect(splitFullName('Berg, Henk van der')).toEqual({
      firstName: 'Henk',
      namePrefix: 'van der',
      lastName: 'Berg',
    });
  });
});

describe('spreadsheet parsing', () => {
  it('detects the semicolon delimiter, strips the BOM and decodes Windows-1252', async () => {
    const csv = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('Voornaam;Achternaam;E-mailadres\nJos;Visser;jos@test.nl\n', 'utf8'),
    ]);
    const sheet = await parseSpreadsheet(csv, 'a.csv');
    expect(sheet.headers).toEqual(['Voornaam', 'Achternaam', 'E-mailadres']);
    expect(sheet.rows).toEqual([['Jos', 'Visser', 'jos@test.nl']]);

    const latin = Buffer.from('Naam;Plaats\nRené;Zwolle\n', 'latin1');
    expect((await parseSpreadsheet(latin, 'b.csv')).rows[0]![0]).toBe('René');
  });
});

describe('presets', () => {
  it('maps Congressus and Conscribo headers regardless of case and accents', () => {
    expect(normaliseHeader('  E-mailadres ')).toBe('e mailadres');
    const m = suggestMapping(
      [
        'Voornaam',
        'Tussenvoegsel',
        'Achternaam',
        'E-mailadres',
        'Woonplaats',
        'Lid sinds',
        'Onbekend',
      ],
      'CONGRESSUS',
    );
    expect(m).toMatchObject({
      Voornaam: 'firstName',
      'E-mailadres': 'email',
      Woonplaats: 'city',
      'Lid sinds': 'joinedAt',
      Onbekend: null,
    });
    const c = suggestMapping(
      ['Naam', 'E-mailadres', 'Bankrekeningnummer', 'Lidsoort'],
      'CONSCRIBO',
    );
    expect(c).toMatchObject({ Naam: 'fullName', Bankrekeningnummer: 'iban', Lidsoort: 'tier' });
    // "Naam" next to Voornaam is the display name, not the thing to split
    expect(suggestMapping(['Naam', 'Voornaam', 'Achternaam'], 'GENERIC').Naam).toBeNull();
  });
});

describe('prepareRows (dry run validation)', () => {
  const sheet = {
    headers: [
      'Voornaam',
      'Achternaam',
      'E-mailadres',
      'IBAN',
      'Postcode',
      'Lid sinds',
      'Groepen',
      'Lidmaatschap',
      'Shirt',
      'Straat',
      'Huisnummer',
    ],
    rows: [
      [
        'Jan',
        'Berg',
        'JAN@test.nl',
        'NL91 ABNA 0417 1643 00',
        '3511ab',
        '01-09-2019',
        'Recreatief;Onbekend',
        'Volledig lidmaatschap',
        'M',
        'Kerkstraat',
        '12',
      ],
      ['Piet', 'Klaas', 'jan@test.nl', '', '', '', '', '', '', '', ''],
      [
        'Kees',
        'Visser',
        'geen-email',
        'NL00 0000 0000 00',
        '',
        '31-02-2020',
        '',
        'Bestaat niet',
        'XL',
        '',
        '',
      ],
      ['Anna', 'Smit', 'bestaand@test.nl', '', '', '', '', '', '', '', ''],
    ],
  };
  const mapping = suggestMapping(sheet.headers, 'CONGRESSUS');
  mapping.Shirt = 'custom:shirt_size';

  it('reports counts, per-row errors and warnings', () => {
    const { rows, report } = prepareRows(sheet, mapping, options, lookups());
    expect(report).toMatchObject({ totalRows: 4, create: 1, skip: 1, errorRows: 2 });

    const first = rows[0]!;
    expect(first).toMatchObject({
      email: 'jan@test.nl',
      action: 'create',
      iban: 'NL91ABNA0417164300',
      tierId: 'tier-1',
    });
    expect(first.data).toMatchObject({ postalCode: '3511 AB', addressLine1: 'Kerkstraat 12' });
    expect(first.customFields).toEqual({ shirt_size: 'M' });
    expect(first.groupNames).toEqual(['Recreatief']);

    const codes = report.issues.map((i) => `${i.row}:${i.code}`);
    expect(codes).toContain('2:group_unknown');
    expect(codes).toContain('3:duplicate_in_file');
    expect(codes).toEqual(
      expect.arrayContaining([
        '4:email_invalid',
        '4:iban_invalid',
        '4:date_invalid',
        '4:tier_unknown',
        '4:custom_invalid',
      ]),
    );
    expect(codes).toContain('5:email_exists');
    expect(report.unmatched.groups).toEqual(['Onbekend']);
    expect(report.unmatched.tiers).toEqual(['Bestaat niet']);
  });

  it('plans missing groups only for valid rows, and updates existing members when asked', () => {
    const { report } = prepareRows(
      sheet,
      mapping,
      { ...options, createMissingGroups: true, onDuplicate: 'update' },
      lookups(),
    );
    expect(report.groupsToCreate).toEqual(['Onbekend']);
    expect(report.update).toBe(1);
  });

  it('flags a mapping without an email column on every row', () => {
    const { report } = prepareRows(
      sheet,
      { Voornaam: 'firstName', Achternaam: 'lastName' },
      options,
      lookups(),
    );
    expect(report.errorRows).toBe(4);
    expect(report.issues[0]).toMatchObject({ row: 1, code: 'email_unmapped' });
  });
});
