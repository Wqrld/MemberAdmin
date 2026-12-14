import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSpreadsheet } from '../src/import/parse';
import { suggestMapping } from '../src/import/presets';
import { prepareRows, type ImportLookups } from '../src/import/validate';

const dir = join(__dirname, 'fixtures/import');
const load = (name: string) => readFileSync(join(dir, name));

const lookups: ImportLookups = {
  tiers: new Map([
    ['volledig lidmaatschap', 't1'],
    ['donateur', 't2'],
  ]),
  groups: new Map([
    ['voetbal', 'g1'],
    ['feestcommissie', 'g2'],
  ]),
  customFields: new Map(),
  existing: new Map(),
};
const options = {
  onDuplicate: 'skip',
  defaultStatus: 'ACTIVE',
  createMissingGroups: false,
} as const;

async function run(file: string, preset: 'CONGRESSUS' | 'CONSCRIBO') {
  const sheet = await parseSpreadsheet(load(file), file);
  const mapping = suggestMapping(sheet.headers, preset);
  return { sheet, mapping, prepared: prepareRows(sheet, mapping, options, lookups) };
}

describe('Congressus fixtures', () => {
  it('maps every column of the XLSX export and drops the empty row', async () => {
    const { sheet, mapping, prepared } = await run('congressus-export.xlsx', 'CONGRESSUS');
    expect(sheet.rows).toHaveLength(3);
    const unmapped = Object.entries(mapping)
      .filter(([, v]) => v === null)
      .map(([k]) => k);
    expect(unmapped).toEqual(['Lidnummer', 'Geslacht', 'Titel', 'Voorletters', 'Graad']);
    expect(prepared.report.errorRows).toBe(0);
    const [sanne, jos, rene] = prepared.rows;
    expect(sanne!.data).toMatchObject({
      firstName: 'Sanne Marie',
      namePrefix: 'de',
      lastName: 'Vries',
      preferredName: 'Sanne',
      addressLine1: 'Oudegracht 12 A',
      postalCode: '3511 AB',
      city: 'Utrecht',
      country: 'NL',
      phone: '+31612345678',
    });
    expect(sanne!.iban).toBe('NL91ABNA0417164300');
    expect(sanne!.data.dateOfBirth).toEqual(new Date(Date.UTC(2001, 2, 14)));
    expect(sanne!.joinedAt).toEqual(new Date(Date.UTC(2020, 8, 1)));
    expect(sanne!.groupNames).toEqual(['Feestcommissie', 'Voetbal']);
    expect(jos!.data.phone).toBe('0201234567');
    expect(rene!.data).toMatchObject({
      firstName: 'René',
      namePrefix: 'van der',
      lastName: 'Pól-Müller',
      country: 'BE',
    });
  });

  it('reads the BOM + semicolon template with English/Dutch headers and flags the duplicate email', async () => {
    const { sheet, mapping, prepared } = await run('congressus-template.csv', 'CONGRESSUS');
    expect(sheet.headers[0]).toBe('Member ID');
    expect(sheet.rows).toHaveLength(3);
    expect(mapping['Voorna(a)m(en)']).toBe('firstName');
    expect(mapping['Tussenvoegsel achternaam']).toBe('namePrefix');
    expect(mapping['Mobile Phone Number']).toBe('phone');
    expect(mapping['Member From']).toBe('joinedAt');
    const [sanne, jos, dup] = prepared.rows;
    expect(sanne!.email).toBe('sanne@example.nl');
    expect(sanne!.data.phone).toBe('+31 6 12345678');
    expect(sanne!.groupNames).toEqual(['Feestcommissie', 'Voetbal']);
    expect(jos!.joinedAt).toEqual(new Date(Date.UTC(2019, 8, 1))); // bare year -> 1 September
    expect(jos!.data.phone).toBe('0698765432');
    expect(dup!.action).toBe('error');
    expect(prepared.report.issues.some((i) => i.code === 'duplicate_in_file')).toBe(true);
  });
});

describe('Conscribo fixtures', () => {
  it('decodes Windows-1252 and maps address parts, dates, tiers and statuses', async () => {
    const { sheet, mapping, prepared } = await run('conscribo-relaties.csv', 'CONSCRIBO');
    expect(sheet.rows).toHaveLength(4);
    expect(mapping['Relatienummer']).toBeNull();
    expect(mapping['Ten name van']).toBe('accountHolder');
    expect(mapping['Soort']).toBe('tier');
    const [sanne, jos, rene, eva] = prepared.rows;
    expect(sanne).toMatchObject({ action: 'create', status: 'ACTIVE', tierId: 't1' });
    expect(sanne!.data).toMatchObject({
      addressLine1: 'Oudegracht 12 A',
      accountHolder: 'S.M. de Vries',
      phone: '030-1234567',
    });
    expect(sanne!.note).toBe('Kocht "extra" pas, ë test');
    expect(sanne!.joinedAt).toEqual(new Date(Date.UTC(2020, 8, 1)));
    expect(jos).toMatchObject({ status: 'ALUMNUS', tierId: null });
    expect(jos!.leftAt).toEqual(new Date(Date.UTC(2022, 7, 31)));
    expect(rene!.data).toMatchObject({
      firstName: 'René',
      addressLine1: 'Zuidlaan 8 bis',
      country: 'BE',
    });
    expect(rene!.tierId).toBe('t2');
    // Eva: unknown status, impossible date, invalid IBAN, invalid postcode, duplicate email (case-insensitive)
    expect(eva!.action).toBe('error');
    const codes = prepared.report.issues.filter((i) => i.row === 5).map((i) => i.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'status_unknown',
        'date_invalid',
        'iban_invalid',
        'duplicate_in_file',
      ]),
    );
  });

  it('splits Selectienaam "Achternaam, Voornaam tussenvoegsel"', async () => {
    const { mapping, prepared } = await run('conscribo-selectienaam.csv', 'CONSCRIBO');
    expect(mapping['Selectienaam']).toBe('fullName');
    expect(mapping['E-mail']).toBe('email');
    expect(prepared.rows[0]!.data).toMatchObject({
      firstName: 'Sanne',
      namePrefix: 'de',
      lastName: 'Vries',
    });
    expect(prepared.rows[1]!.data).toMatchObject({ firstName: 'Jos', lastName: 'Visser' });
    expect(prepared.rows[0]!.joinedAt).toEqual(new Date(Date.UTC(2020, 8, 1)));
  });
});
