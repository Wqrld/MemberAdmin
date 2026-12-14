// Regenerates the fixtures in this folder: `node tests/fixtures/import/generate.mjs` (from packages/core).
// Files are constructed from documented headers, NOT real exports; see docs/import-formats.md.
import ExcelJS from 'exceljs';
import fs from 'fs';
const out = new URL('./', import.meta.url).pathname;
// 1) Congressus XLSX export (Dutch labels, real Date cells)
const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet('Leden');
ws.addRow([
  'Lidnummer',
  'Geslacht',
  'Titel',
  'Voorletters',
  'Roepnaam',
  'Voornaam',
  'Tussenvoegsel',
  'Achternaam',
  'Graad',
  'E-mailadres',
  'Adres',
  'Postcode',
  'Woonplaats',
  'Land',
  'Mobiel',
  'Telefoon thuis',
  'Geboortedatum',
  'Lid sinds',
  'IBAN',
  'BIC',
  'Groepen',
]);
ws.addRow([
  1001,
  'v',
  '',
  'S.M.',
  'Sanne',
  'Sanne Marie',
  'de',
  'Vries',
  '',
  'sanne@example.nl',
  'Oudegracht 12 A',
  '3511ab',
  'Utrecht',
  'Nederland',
  '+31612345678',
  '',
  new Date(Date.UTC(2001, 2, 14)),
  new Date(Date.UTC(2020, 8, 1)),
  'NL91 ABNA 0417 1643 00',
  'ABNATEST',
  'Commissies/Feestcommissie [2021#2022], Sport/Voetbal',
]);
ws.addRow([
  1002,
  'm',
  '',
  'J.',
  'Jos',
  'Jos',
  '',
  'Visser',
  '',
  'jos@example.nl',
  'Kerkstraat 3',
  '1012 AB',
  'Amsterdam',
  '',
  '0201234567',
  '0698765432',
  new Date(Date.UTC(1999, 10, 30)),
  2019,
  'NL86INGB0002445588',
  '',
  'Voetbal',
]);
ws.addRow([]);
ws.addRow([
  1003,
  'o',
  '',
  'R.',
  'René',
  'René',
  'van der',
  'Pól-Müller',
  '',
  'rene@example.nl',
  'Zuidlaan 8',
  '9712CD',
  'Groningen',
  'Belgie',
  '',
  '',
  new Date(Date.UTC(2000, 0, 5)),
  new Date(Date.UTC(2022, 0, 15)),
  '',
  '',
  '',
]);
await wb.xlsx.writeFile(out + 'congressus-export.xlsx');
// 2) Congressus import-template style CSV: UTF-8 BOM, semicolon, English+Dutch labels, ISO dates
const t =
  [
    'Member ID;Member From;Sex;Titel;Voorletters;Roepnaam;Voorna(a)m(en);Tussenvoegsel achternaam;Achternaam;Email address;Adres;Postcode;Woonplaats;Land;Mobile Phone Number;Home Phone Number;Date of Birth;IBAN;BIC;Groups',
    '2001;2020-09-01;f;;S.M.;Sanne;Sanne Marie;de;Vries;Sanne@Example.nl;Oudegracht 12 A;3511 AB;Utrecht;Nederland;+31 6 12345678;;2001-03-14;NL91 ABNA 0417 1643 00;ABNANL2A;"Commissies/Feestcommissie [2021-01-01#2021-12-31],Sport/Voetbal"',
    '2002;2019;m;;J.;Jos;Jos;;Visser;jos@example.nl;Kerkstraat 3;1012AB;Amsterdam;;0698765432;0201234567;1999-11-30;NL86INGB0002445588;;Voetbal',
    ';;;;;;;;;;;;;;;;;;;',
    '2003;2022-01-15;o;;R.;René;René;van der;Pól-Müller;jos@example.nl;Zuidlaan 8;9712 CD;Groningen;Belgie;;;2000-01-05;;;',
  ].join('\r\n') + '\r\n';
fs.writeFileSync(
  out + 'congressus-template.csv',
  Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(t, 'utf8')]),
);
// 3) Conscribo relaties CSV: Windows-1252, semicolon, dd-mm-yyyy, split address
const c =
  [
    'Relatienummer;Voornaam;Tussenvoegsel;Achternaam;Straat;Huisnummer;Toevoeging;Postcode;Plaats;Land;E-mailadres;Telefoon;Mobiel;Geboortedatum;Bankrekeningnummer;Ten name van;Soort;Status;Ingangsdatum lidmaatschap;Einddatum lidmaatschap;Opmerkingen',
    '1;Sanne;de;Vries;Oudegracht;12;A;3511 AB;Utrecht;Nederland;sanne@example.nl;030-1234567;+31612345678;14-03-2001;NL91 ABNA 0417 1643 00;S.M. de Vries;Volledig lidmaatschap;Actief;01-09-2020;;Kocht "extra" pas, ë test',
    '2;Jos;;Visser;Kerkstraat;3;;1012AB;Amsterdam;Nederland;jos@example.nl;;0698765432;30-11-1999;NL86 INGB 0002 4455 88;;Volledig lidmaatschap;Oud-lid;01-09-2019;31-08-2022;',
    ';;;;;;;;;;;;;;;;;;;;',
    '3;René;van der;Pól-Müller;Zuidlaan;8;bis;9712 CD;Groningen;België;rene@example.nl;;;05-01-2000;;;Donateur;Actief;15-01-2022;;Café-eigenaar',
    '4;Eva;;Smit;Dorpsstraat;1;;1234 SS;Zwolle;Nederland;JOS@example.nl;;;31-02-2000;NL00 XXXX 0000 0000 00;;Volledig lidmaatschap;Geschorst;01-01-2023;;',
  ].join('\r\n') + '\r\n';
fs.writeFileSync(out + 'conscribo-relaties.csv', Buffer.from(c, 'latin1'));
// 4) Conscribo single Selectienaam column
const d = [
  'Relatienummer;Selectienaam;E-mail;Postcode;Plaats;Datum inschrijving',
  '10;"Vries, Sanne de";sanne2@example.nl;3511 AB;Utrecht;01-09-2020',
  '11;Jos Visser;jos2@example.nl;1012 AB;Amsterdam;01-09-2019',
].join('\n');
fs.writeFileSync(out + 'conscribo-selectienaam.csv', Buffer.from(d, 'latin1'));
