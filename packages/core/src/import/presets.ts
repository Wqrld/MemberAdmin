import type { ImportPreset, ImportPresetInfo } from '@memberadmin/contracts';

/** Lower-cases, strips diacritics and collapses whitespace so header matching is forgiving. */
export function normaliseHeader(header: string): string {
  return header
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_\-./()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const COMMON: Record<string, string> = {
  // English / our own field names
  email: 'email',
  'e mail': 'email',
  'email address': 'email',
  'first name': 'firstName',
  firstname: 'firstName',
  'last name': 'lastName',
  lastname: 'lastName',
  surname: 'lastName',
  'name prefix': 'namePrefix',
  'middle name': 'namePrefix',
  name: 'fullName',
  'full name': 'fullName',
  'preferred name': 'preferredName',
  phone: 'phone',
  telephone: 'phone',
  mobile: 'phone',
  'date of birth': 'dateOfBirth',
  birthday: 'dateOfBirth',
  birthdate: 'dateOfBirth',
  address: 'addressLine1',
  street: 'addressLine1',
  'address line 1': 'addressLine1',
  'address line 2': 'addressLine2',
  'postal code': 'postalCode',
  zip: 'postalCode',
  city: 'city',
  country: 'country',
  'student number': 'studentNumber',
  institution: 'institution',
  iban: 'iban',
  bic: 'bic',
  'account holder': 'accountHolder',
  status: 'status',
  'membership type': 'tier',
  membership: 'tier',
  groups: 'groups',
  'joined at': 'joinedAt',
  'member since': 'joinedAt',
  'left at': 'leftAt',
  language: 'locale',
  locale: 'locale',
  notes: 'notes',
  // Dutch
  'e mailadres': 'email',
  emailadres: 'email',
  voornaam: 'firstName',
  tussenvoegsel: 'namePrefix',
  achternaam: 'lastName',
  naam: 'fullName',
  roepnaam: 'preferredName',
  telefoon: 'phone',
  telefoonnummer: 'phone',
  mobiel: 'phone',
  'mobiel nummer': 'phone',
  mobielnummer: 'phone',
  geboortedatum: 'dateOfBirth',
  adres: 'addressLine1',
  straat: 'addressLine1',
  straatnaam: 'addressLine1',
  huisnummer: 'addressLine1',
  toevoeging: 'addressLine1',
  postcode: 'postalCode',
  plaats: 'city',
  woonplaats: 'city',
  land: 'country',
  studentnummer: 'studentNumber',
  instelling: 'institution',
  rekeningnummer: 'iban',
  'iban nummer': 'iban',
  tenaamstelling: 'accountHolder',
  'naam rekeninghouder': 'accountHolder',
  rekeninghouder: 'accountHolder',
  lidmaatschap: 'tier',
  lidmaatschapstype: 'tier',
  'type lidmaatschap': 'tier',
  groepen: 'groups',
  'lid sinds': 'joinedAt',
  'lid sinds datum': 'joinedAt',
  aanmeldingsdatum: 'joinedAt',
  inschrijfdatum: 'joinedAt',
  startdatum: 'joinedAt',
  einddatum: 'leftAt',
  uitschrijfdatum: 'leftAt',
  opzegdatum: 'leftAt',
  'lid tot': 'leftAt',
  taal: 'locale',
  opmerkingen: 'notes',
  notities: 'notes',
  opmerking: 'notes',
};

const CONGRESSUS: Record<string, string> = {
  ...COMMON,
  'e mailadres': 'email',
  'e mail': 'email',
  'lidmaatschap type': 'tier',
  lidmaatschapsvorm: 'tier',
  'lid sinds': 'joinedAt',
  'datum aanmelding': 'joinedAt',
  'datum uitschrijving': 'leftAt',
  'status lid': 'status',
  labels: 'groups',
  tags: 'groups',
  // Congressus member-import template / export headers (English UI + Dutch labels, see docs/import-formats.md)
  insertion: 'namePrefix',
  'tussenvoegsel achternaam': 'namePrefix',
  'first name s': 'firstName',
  'voorna a m en': 'firstName',
  voornamen: 'firstName',
  nickname: 'preferredName',
  nicknaam: 'preferredName',
  'nicknaam bijnaam': 'preferredName',
  'mobile phone number': 'phone',
  'home phone number': 'phone',
  'mobiele telefoon': 'phone',
  'telefoon thuis': 'phone',
  'date of birth': 'dateOfBirth',
  'member from': 'joinedAt',
  'lid vanaf': 'joinedAt',
  'member until': 'leftAt',
  'lid tot': 'leftAt',
};

const CONSCRIBO: Record<string, string> = {
  ...COMMON,
  'e mailadres': 'email',
  soort: 'tier',
  lidsoort: 'tier',
  'soort lid': 'tier',
  'datum inschrijving': 'joinedAt',
  'datum uitschrijving': 'leftAt',
  'ingangsdatum lidmaatschap': 'joinedAt',
  'einddatum lidmaatschap': 'leftAt',
  bankrekeningnummer: 'iban',
  bankrekening: 'iban',
  'rekening nummer': 'iban',
  'ten name van': 'accountHolder',
  'tenaamstelling bankrekening': 'accountHolder',
  plaatsnaam: 'city',
  selectienaam: 'fullName',
  'telefoon mobiel': 'phone',
  'telefoon prive': 'phone',
};

export const PRESETS: Record<ImportPreset, ImportPresetInfo> = {
  GENERIC: {
    preset: 'GENERIC',
    label: 'Spreadsheet (any)',
    columns: COMMON,
    notes:
      'Matches common English and Dutch column names (case, accents and punctuation ignored). Several columns may map to the same text field and are joined with a space, e.g. Straat + Huisnummer.',
  },
  CONGRESSUS: {
    preset: 'CONGRESSUS',
    label: 'Congressus',
    columns: CONGRESSUS,
    notes:
      'Best effort, based on the default Dutch member export of Congressus: Voornaam / Tussenvoegsel / Achternaam, E-mailadres, Geboortedatum, Straat + Huisnummer + Toevoeging (joined into address line 1), Postcode, Woonplaats, IBAN, "Lid sinds", status and group columns. Custom Congressus fields are not guessed; map them by hand. Dates are read as day-month-year.',
  },
  CONSCRIBO: {
    preset: 'CONSCRIBO',
    label: 'Conscribo',
    columns: CONSCRIBO,
    notes:
      'Best effort, based on a Conscribo "relaties" export: Voornaam / Tussenvoegsel / Achternaam (or a single "Naam", split on the last-name side, or "Achternaam, Voornaam"), E-mailadres, Straat + Huisnummer, Postcode, Plaats, Bankrekeningnummer, lidsoort, ingangs- and einddatum lidmaatschap. Check the suggested mapping: Conscribo exports are configurable per association.',
  },
};

/** Suggested `source column -> target` mapping for the uploaded headers. */
export function suggestMapping(
  headers: string[],
  preset: ImportPreset,
): Record<string, string | null> {
  const columns = PRESETS[preset].columns;
  const mapping: Record<string, string | null> = {};
  const hasSplitName = headers.some((h) =>
    ['voornaam', 'first name', 'firstname', 'voornamen', 'first name s', 'voorna a m en'].includes(
      normaliseHeader(h),
    ),
  );
  for (const header of headers) {
    const norm = normaliseHeader(header);
    let target = columns[norm] ?? null;
    // "Naam" next to Voornaam/Achternaam is the display name; do not re-split it.
    if (target === 'fullName' && hasSplitName) target = null;
    mapping[header] = target;
  }
  return mapping;
}
