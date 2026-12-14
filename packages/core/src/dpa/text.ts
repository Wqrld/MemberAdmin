import type { DpaText } from '@memberadmin/contracts';

/**
 * The processing agreement (verwerkersovereenkomst) between the association
 * (controller) and the platform operator (processor). Versioned in code: a new
 * text means a new `DPA_VERSION`, and every association is asked to sign again.
 * Text is a starting template, to be reviewed by counsel before production.
 */
export const DPA_VERSION = '2026-11-01';
const EFFECTIVE_FROM = '2026-11-01';

export const DPA_TEXTS: Record<'en' | 'nl', DpaText> = {
  en: {
    version: DPA_VERSION,
    locale: 'en',
    title: 'Data Processing Agreement',
    effectiveFrom: EFFECTIVE_FROM,
    sections: [
      {
        heading: '1. Parties and subject',
        body: 'The association that signs this agreement (the Controller) uses the member administration platform operated by the Processor. The Processor processes personal data only on behalf of, and on documented instructions from, the Controller, for the sole purpose of providing the platform: membership administration, activities, payments and communication.',
      },
      {
        heading: '2. Data and data subjects',
        body: 'Personal data: names, contact details, date of birth, student data, bank account numbers, membership and payment history, consents and activity participation. Data subjects: members, applicants, board members and other persons registered by the Controller.',
      },
      {
        heading: '3. Obligations of the Processor',
        body: "The Processor (a) processes data only on the Controller's instructions; (b) ensures everyone with access is bound by confidentiality; (c) takes appropriate technical and organisational measures, including encryption in transit, encryption of bank account numbers at rest, tenant isolation at database level, access logging and daily backups; (d) assists the Controller in answering data subject requests (access, rectification, erasure, export).",
      },
      {
        heading: '4. Sub-processors',
        body: 'The Controller gives general authorisation for the sub-processors the Processor uses for hosting (EU/NL), email delivery and payment processing. The Processor informs the Controller of changes in advance and imposes the same obligations on each sub-processor. Data is stored and processed within the European Economic Area.',
      },
      {
        heading: '5. Personal data breaches',
        body: 'The Processor notifies the Controller without undue delay, and at the latest within 48 hours, after becoming aware of a personal data breach, with the information the Controller needs to meet its own notification duties.',
      },
      {
        heading: '6. Audit and transparency',
        body: 'The Processor makes available the information necessary to demonstrate compliance and allows for audits by the Controller or an auditor mandated by it, with reasonable notice. The Controller can see an audit trail of changes in the platform.',
      },
      {
        heading: '7. Return and deletion',
        body: "The Controller can export all of its data at any time as a complete archive. After termination the Processor deletes the Controller's data within 30 days, unless law requires retention, and confirms this on request.",
      },
      {
        heading: '8. Term and law',
        body: 'This agreement applies as long as the Processor processes personal data for the Controller. Dutch law applies; disputes go to the competent court in the Netherlands.',
      },
    ],
  },
  nl: {
    version: DPA_VERSION,
    locale: 'nl',
    title: 'Verwerkersovereenkomst',
    effectiveFrom: EFFECTIVE_FROM,
    sections: [
      {
        heading: '1. Partijen en onderwerp',
        body: 'De vereniging die deze overeenkomst ondertekent (de Verwerkingsverantwoordelijke) gebruikt het ledenadministratieplatform van de Verwerker. De Verwerker verwerkt persoonsgegevens uitsluitend namens en volgens schriftelijke instructies van de Verwerkingsverantwoordelijke, en alleen om het platform te leveren: ledenadministratie, activiteiten, betalingen en communicatie.',
      },
      {
        heading: '2. Gegevens en betrokkenen',
        body: 'Persoonsgegevens: namen, contactgegevens, geboortedatum, studiegegevens, bankrekeningnummers, lidmaatschaps- en betaalhistorie, toestemmingen en deelname aan activiteiten. Betrokkenen: leden, aanmelders, bestuursleden en overige door de Verwerkingsverantwoordelijke geregistreerde personen.',
      },
      {
        heading: '3. Verplichtingen van de Verwerker',
        body: 'De Verwerker (a) verwerkt gegevens alleen op instructie van de Verwerkingsverantwoordelijke; (b) zorgt dat iedereen met toegang tot geheimhouding is gebonden; (c) treft passende technische en organisatorische maatregelen, waaronder versleuteling tijdens transport, versleuteling van bankrekeningnummers in opslag, scheiding van verenigingen op databaseniveau, toegangslogging en dagelijkse back-ups; (d) helpt bij het beantwoorden van verzoeken van betrokkenen (inzage, correctie, verwijdering, export).',
      },
      {
        heading: '4. Subverwerkers',
        body: 'De Verwerkingsverantwoordelijke geeft algemene toestemming voor de subverwerkers voor hosting (EU/NL), e-mailbezorging en betalingsverwerking. De Verwerker informeert vooraf over wijzigingen en legt elke subverwerker dezelfde verplichtingen op. Gegevens worden opgeslagen en verwerkt binnen de Europese Economische Ruimte.',
      },
      {
        heading: '5. Datalekken',
        body: 'De Verwerker meldt een inbreuk op persoonsgegevens onverwijld, en uiterlijk binnen 48 uur na ontdekking, aan de Verwerkingsverantwoordelijke, met de informatie die nodig is voor diens eigen meldplicht.',
      },
      {
        heading: '6. Audit en transparantie',
        body: 'De Verwerker stelt de informatie beschikbaar die nodig is om naleving aan te tonen en staat audits toe door de Verwerkingsverantwoordelijke of een gemachtigde auditor, na redelijke aankondiging. De Verwerkingsverantwoordelijke kan een audittrail van wijzigingen in het platform inzien.',
      },
      {
        heading: '7. Teruggave en verwijdering',
        body: 'De Verwerkingsverantwoordelijke kan op elk moment al zijn gegevens als volledig archief exporteren. Na beëindiging verwijdert de Verwerker de gegevens binnen 30 dagen, tenzij de wet bewaring vereist, en bevestigt dit op verzoek.',
      },
      {
        heading: '8. Duur en recht',
        body: 'Deze overeenkomst geldt zolang de Verwerker persoonsgegevens voor de Verwerkingsverantwoordelijke verwerkt. Nederlands recht is van toepassing; geschillen worden voorgelegd aan de bevoegde rechter in Nederland.',
      },
    ],
  },
};
