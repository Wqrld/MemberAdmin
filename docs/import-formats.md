# Import formats: Congressus and Conscribo

Researched 2026-11-03. Honest summary: neither vendor publishes the exact header row of its member export, and we had no real export file. The fixtures in `packages/core/tests/fixtures/import/` are **constructed** from the sources below (regenerate with `node tests/fixtures/import/generate.mjs` from `packages/core`). Treat the presets as best effort; the wizard's mapping step is the safety net.

## Congressus

Sources

- Import guide: https://support.congressus.nl/en/articles/1718980-importing-your-members-into-congressus (fetched). **Verified**: the template headers listed below, required fields (Surname, E-mail Address, Member From), formats (Date of Birth `YYYY-MM-DD`, Member From = date or bare year meaning 1 September, Sex Male/Female/Other or m/f/o, phones start with `+31` or `0`, Groups `Folder/Group [YYYY]` or `[start#end]`, comma separated). Template file is an Excel sheet (`Lege-ledenlijst.xlsx`); CSV is not mentioned.
- Export guide: https://support.congressus.nl/en/articles/1735753-export-member-administration (fetched). **Verified**: exports are Excel (.xlsx); "names only" export has Member ID, Sex, Title, Initials, First name, Insertion, Last name, Degree; "basic" adds contact + membership data; "full" has everything; Pro/Enterprise can define custom column sets. No CSV, delimiter or encoding question arises for the standard exports.

Headers seen in the import guide (these are what the preset recognises, normalised case/accents/punctuation-insensitively): Member ID, Member From, Sex, Titel, Voorletters, Nicknaam/bijnaam, Roepnaam, Voorna(a)m(en), Tussenvoegsel achternaam, Achternaam, Tussenvoegsel aangetrouwde naam, Aangetrouwde naam, Graad, Email address, Adres (single column, street + number), Postcode, Woonplaats, Land, Mobile Phone Number, Home Phone Number, Date of Birth, IBAN, BIC, Date of SEPA-authorisation, SEPA-authorisation reference, Groups.

Inferred (low confidence): the Dutch labels of the export (Lidnummer, Geslacht, Voornaam, Tussenvoegsel, Achternaam, Mobiel, Telefoon thuis, Lid sinds, Groepen), and the exact English export labels beyond the "names only" list above. The Dutch ones are covered by generic mappings; "Insertion" is mapped explicitly.

Not imported (no target in our model): Member ID, Sex, Title, Initials, Degree, married-name fields, SEPA-authorisation date/reference.

## Conscribo

Sources

- https://www.conscribo.nl/handleiding/.../relaties_exporteren.html (fetched). **Verified**: relations export to Excel (from the overview, remembers visible columns) or CSV/XML via Relaties > Diversen > Relaties exporteren with a user-defined format ("Eigen samenstelling"); file type and separator are user-chosen; option to output bank accounts as IBAN. Encoding, delimiter default and date format are **not documented**.
- https://www.conscribo.nl/handleiding/.../voorbeeld__gegevens_bij_relaties_wijzigen_via_excel.html (fetched). **Verified** header names: Relatienummer, Selectienaam, Datum incassocontract; import option "Eerste regel bevat veldnamen"; round trip via Excel saved as CSV.
- https://www.conscribo.nl/api and /APIDocs (fetched): only example field names voornaam, achternaam, email seen; no field list. The API docs were not reachable in useful detail.
- No GitHub projects or forum posts parsing these exports were found by search.

Conclusion: a Conscribo export has **user-configurable columns**, so no fixed header list exists. The preset maps the common field labels (Voornaam, Tussenvoegsel, Achternaam, Straat/Huisnummer/Toevoeging, Postcode, Plaats, Geboortedatum, Bankrekeningnummer, E-mailadres, ...) plus Selectienaam (treated as a full name, split on `Achternaam, Voornaam tussenvoegsel` or `Voornaam tussenvoegsel Achternaam`). Everything else in this file is inferred, including `;` delimiter and Windows-1252 encoding (typical Dutch Excel "CSV" output, which the parser handles anyway).

## What the parser handles (tested)

- XLSX (real Date cells -> ISO), CSV with UTF-8 BOM or Windows-1252, delimiter auto-detected (`;` `,` tab `|`), blank rows dropped.
- Dates `dd-mm-yyyy`, `yyyy-mm-dd`, Excel serials; bare year in "Member From"/"Lid sinds" -> 1 September.
- IBAN with spaces, phone with `+31`, Dutch postcodes without space, `Folder/Group [2021#2022]` groups, country names (Nederland, Belgie), duplicate emails in a file, case-insensitive.

## Changes made from this research

- Presets: Congressus template headers (`Voorna(a)m(en)`, `Tussenvoegsel achternaam`, `Insertion`, `Mobile Phone Number`, `Home Phone Number`, `Member From`, ...), Conscribo `Selectienaam`.
- Header normalisation now treats `( ) /` as separators.
- Group cell parsing strips Congressus `[year]` suffixes and `Folder/` prefixes.
- Bare-year join date.
- Known limitation: with both a landline and a mobile column the first non-empty column wins as phone.
