import type { ModuleKey } from '@memberadmin/contracts';

/**
 * Built-in system emails, as data.
 *
 * Each template has an English and a Dutch variant written in the placeholder
 * syntax of `template-engine.ts`. Associations can override any (key, language)
 * pair; without an override these defaults are used. `variables` is the
 * contract between the code that queues a mail and the people who edit it:
 * only these names (plus the global ones) are offered in the editor.
 */
export type TemplateLocale = 'en' | 'nl';
export const TEMPLATE_LOCALES: TemplateLocale[] = ['en', 'nl'];

export interface TemplateText {
  subject: string;
  heading: string;
  bodyHtml: string;
}

export interface TemplateVariable {
  name: string;
  description: string;
}

export interface TemplateDefinition {
  name: string;
  description: string;
  variables: TemplateVariable[];
  en: TemplateText;
  nl: TemplateText;
}

/** Available in every system template. */
export const GLOBAL_TEMPLATE_VARIABLES: TemplateVariable[] = [
  { name: 'association_name', description: 'Name of the association' },
  { name: 'portal_url', description: 'Address of the association portal' },
  { name: 'primary_color', description: 'Brand colour, for buttons' },
];

const p = (html: string) => `<p style="margin:0 0 12px;line-height:1.6">${html}</p>`;
const button = (urlVar: string, label: string) =>
  `<p style="margin:24px 0"><a href="{{${urlVar}}}" style="background:{{primary_color}};color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block;font-weight:600">${label}</a></p>`;
const muted = (html: string) => p(`<span style="color:#6b7280">${html}</span>`);

const v = (name: string, description: string): TemplateVariable => ({ name, description });

export const TEMPLATE_DEFINITIONS = {
  'auth.login-link': {
    name: 'Sign-in link',
    description: 'Magic link a member requests to sign in.',
    variables: [
      v('first_name', 'First name'),
      v('url', 'Sign-in link'),
      v('expires_in_minutes', 'Minutes the link stays valid'),
    ],
    en: {
      subject: 'Sign in to {{association_name}}',
      heading: 'Sign in to {{association_name}}',
      bodyHtml:
        p(
          'Hi {{first_name}}, use the button below to sign in. The link works once and expires in {{expires_in_minutes}} minutes.',
        ) +
        button('url', 'Sign in') +
        muted('If you did not request this, you can ignore this email.'),
    },
    nl: {
      subject: 'Inloggen bij {{association_name}}',
      heading: 'Inloggen bij {{association_name}}',
      bodyHtml:
        p(
          'Hallo {{first_name}}, gebruik de knop hieronder om in te loggen. De link werkt één keer en verloopt over {{expires_in_minutes}} minuten.',
        ) +
        button('url', 'Inloggen') +
        muted('Heb je dit niet aangevraagd? Dan kun je deze e-mail negeren.'),
    },
  },
  'auth.password-reset': {
    name: 'Password reset',
    description: 'Link to choose a new password.',
    variables: [v('first_name', 'First name'), v('url', 'Reset link')],
    en: {
      subject: 'Reset your password',
      heading: 'Reset your password',
      bodyHtml:
        p('Hi {{first_name}}, choose a new password using the link below.') +
        button('url', 'Choose a new password'),
    },
    nl: {
      subject: 'Wachtwoord opnieuw instellen',
      heading: 'Wachtwoord opnieuw instellen',
      bodyHtml:
        p('Hallo {{first_name}}, kies via onderstaande link een nieuw wachtwoord.') +
        button('url', 'Nieuw wachtwoord kiezen'),
    },
  },
  'member.application-received': {
    name: 'Application received',
    description: 'Sent when someone has applied and the board still has to approve.',
    variables: [v('first_name', 'First name')],
    en: {
      subject: 'We received your application for {{association_name}}',
      heading: 'Thanks for signing up',
      bodyHtml: p(
        'Hi {{first_name}}, the board will review your application and let you know as soon as it is approved.',
      ),
    },
    nl: {
      subject: 'We hebben je aanmelding voor {{association_name}} ontvangen',
      heading: 'Bedankt voor je aanmelding',
      bodyHtml: p(
        'Hallo {{first_name}}, het bestuur bekijkt je aanmelding en laat het je weten zodra je bent goedgekeurd.',
      ),
    },
  },
  'member.rejected': {
    name: 'Application declined',
    description: 'Sent when the board declines an application.',
    variables: [
      v('first_name', 'First name'),
      v('reason', 'Reason given by the board (may be empty)'),
    ],
    en: {
      subject: 'About your application for {{association_name}}',
      heading: 'Your application',
      bodyHtml:
        p(
          'Hi {{first_name}}, unfortunately the board has decided not to accept your application for {{association_name}}.',
        ) +
        '{{#if reason}}' +
        p('Reason: {{reason}}') +
        '{{/if}}',
    },
    nl: {
      subject: 'Over je aanmelding bij {{association_name}}',
      heading: 'Je aanmelding',
      bodyHtml:
        p(
          'Hallo {{first_name}}, het bestuur heeft helaas besloten je aanmelding bij {{association_name}} niet te accepteren.',
        ) +
        '{{#if reason}}' +
        p('Reden: {{reason}}') +
        '{{/if}}',
    },
  },
  'member.approved': {
    name: 'Membership approved',
    description: 'Welcome mail once a membership is active.',
    variables: [
      v('first_name', 'First name'),
      v('amount_due', 'Membership fee still to pay (may be empty)'),
      v('pay_url', 'Pay link for the first invoice (may be empty)'),
      v('url', 'Link to the dashboard'),
    ],
    en: {
      subject: 'Welcome to {{association_name}}',
      heading: 'Welcome to {{association_name}}',
      bodyHtml:
        p('Hi {{first_name}}, your membership has been approved.') +
        '{{#if amount_due}}' +
        p(
          'Your membership fee of <strong>{{amount_due}}</strong> is ready to be paid from your dashboard.',
        ) +
        '{{/if}}' +
        '{{#if pay_url}}' +
        button('pay_url', 'Pay your first invoice') +
        '{{/if}}' +
        button('url', 'Open your dashboard'),
    },
    nl: {
      subject: 'Welkom bij {{association_name}}',
      heading: 'Welkom bij {{association_name}}',
      bodyHtml:
        p('Hallo {{first_name}}, je lidmaatschap is goedgekeurd.') +
        '{{#if amount_due}}' +
        p(
          'Je contributie van <strong>{{amount_due}}</strong> staat klaar om te betalen in je dashboard.',
        ) +
        '{{/if}}' +
        '{{#if pay_url}}' +
        button('pay_url', 'Betaal je eerste factuur') +
        '{{/if}}' +
        button('url', 'Open je dashboard'),
    },
  },
  'activity.reminder': {
    name: 'Activity reminder',
    description: 'Reminder shortly before an activity a member signed up for.',
    variables: [
      v('title', 'Activity title'),
      v('when_text', 'Start date and time'),
      v('location', 'Location (may be empty)'),
      v('url', 'Link to the activity'),
    ],
    en: {
      subject: 'Reminder: {{title}}',
      heading: '{{title}}',
      bodyHtml:
        p(
          'This is a reminder that <strong>{{title}}</strong> starts {{when_text}}{{#if location}} at {{location}}{{/if}}.',
        ) + button('url', 'View activity'),
    },
    nl: {
      subject: 'Herinnering: {{title}}',
      heading: '{{title}}',
      bodyHtml:
        p(
          'Een herinnering: <strong>{{title}}</strong> begint {{when_text}}{{#if location}} bij {{location}}{{/if}}.',
        ) + button('url', 'Bekijk activiteit'),
    },
  },
  'activity.cancelled': {
    name: 'Activity cancelled',
    description: 'Sent to everyone signed up when an activity is cancelled.',
    variables: [
      v('title', 'Activity title'),
      v('when_text', 'Planned date and time'),
      v('reason', 'Reason (may be empty)'),
    ],
    en: {
      subject: 'Cancelled: {{title}}',
      heading: '{{title}} has been cancelled',
      bodyHtml:
        p('<strong>{{title}}</strong> on {{when_text}} will not take place.') +
        '{{#if reason}}' +
        p('Reason: {{reason}}') +
        '{{/if}}',
    },
    nl: {
      subject: 'Geannuleerd: {{title}}',
      heading: '{{title}} is geannuleerd',
      bodyHtml:
        p('<strong>{{title}}</strong> op {{when_text}} gaat niet door.') +
        '{{#if reason}}' +
        p('Reden: {{reason}}') +
        '{{/if}}',
    },
  },
  'team.training-moved': {
    name: 'Team training changed',
    description:
      'Sent to a team (players and staff) when a training moves to another time or place.',
    variables: [
      v('title', 'Training title'),
      v('when_text', 'New date and time'),
      v('location', 'New location (may be empty)'),
      v('url', 'Link to the team page'),
    ],
    en: {
      subject: 'Changed: {{title}}',
      heading: '{{title}} has changed',
      bodyHtml:
        p('<strong>{{title}}</strong> now takes place on {{when_text}}.') +
        '{{#if location}}' +
        p('Where: {{location}}') +
        '{{/if}}' +
        button('url', 'Open your team'),
    },
    nl: {
      subject: 'Gewijzigd: {{title}}',
      heading: '{{title}} is gewijzigd',
      bodyHtml:
        p('<strong>{{title}}</strong> vindt nu plaats op {{when_text}}.') +
        '{{#if location}}' +
        p('Waar: {{location}}') +
        '{{/if}}' +
        button('url', 'Open je team'),
    },
  },
  'signup.confirmed': {
    name: 'Sign-up confirmed',
    description:
      'Sent when a member signs up for an activity, with a link to their entry ticket (QR code).',
    variables: [
      v('first_name', 'First name'),
      v('title', 'Activity title'),
      v('when_text', 'Start date and time'),
      v('location', 'Location (may be empty)'),
      v('guests', 'Number of guests (may be empty)'),
      v('url', 'Link to the entry ticket'),
    ],
    en: {
      subject: 'You are in: {{title}}',
      heading: 'See you there',
      bodyHtml:
        p('Hi {{first_name}}, you are signed up for <strong>{{title}}</strong> on {{when_text}}.') +
        '{{#if location}}' +
        p('Where: {{location}}') +
        '{{/if}}' +
        '{{#if guests}}' +
        p('Guests: {{guests}}') +
        '{{/if}}' +
        p(
          'Show your QR code at the door. It also works without a signal once the page has loaded. The event is attached, so you can add it to your calendar.',
        ) +
        button('url', 'Show my ticket'),
    },
    nl: {
      subject: 'Je staat erop: {{title}}',
      heading: 'Tot dan',
      bodyHtml:
        p(
          'Hoi {{first_name}}, je bent ingeschreven voor <strong>{{title}}</strong> op {{when_text}}.',
        ) +
        '{{#if location}}' +
        p('Waar: {{location}}') +
        '{{/if}}' +
        '{{#if guests}}' +
        p('Gasten: {{guests}}') +
        '{{/if}}' +
        p(
          'Laat je QR-code zien bij de deur. Hij werkt ook zonder bereik zodra de pagina is geladen. De activiteit zit als bijlage bij deze mail, zodat je hem in je agenda kunt zetten.',
        ) +
        button('url', 'Toon mijn ticket'),
    },
  },
  'signup.promoted': {
    name: 'Off the waiting list',
    description: 'A spot opened up for a member on the waiting list.',
    variables: [
      v('title', 'Activity title'),
      v('when_text', 'Start date and time'),
      v('url', 'Link to the activity'),
    ],
    en: {
      subject: 'A spot opened up: {{title}}',
      heading: 'You are off the waiting list',
      bodyHtml:
        p(
          'A place became available for <strong>{{title}}</strong> on {{when_text}}, and you are now registered.',
        ) + button('url', 'View activity'),
    },
    nl: {
      subject: 'Er is een plek vrijgekomen: {{title}}',
      heading: 'Je staat niet meer op de wachtlijst',
      bodyHtml:
        p(
          'Er is een plek vrijgekomen voor <strong>{{title}}</strong> op {{when_text}}. Je bent nu ingeschreven.',
        ) + button('url', 'Bekijk activiteit'),
    },
  },
  'payment.reminder': {
    name: 'Payment reminder',
    description: 'Reminder for an open amount.',
    variables: [
      v('first_name', 'First name'),
      v('amount', 'Open amount'),
      v('description', 'What it is for'),
      v('due_text', 'Due date (may be empty)'),
      v('url', 'Payment link'),
    ],
    en: {
      subject: 'Payment reminder: {{description}}',
      heading: 'Open payment',
      bodyHtml:
        p(
          'Hi {{first_name}}, <strong>{{amount}}</strong> for {{description}} is still open{{#if due_text}} (due {{due_text}}){{/if}}.',
        ) + button('url', 'Pay now'),
    },
    nl: {
      subject: 'Betalingsherinnering: {{description}}',
      heading: 'Openstaande betaling',
      bodyHtml:
        p(
          'Hallo {{first_name}}, <strong>{{amount}}</strong> voor {{description}} staat nog open{{#if due_text}} (te betalen vóór {{due_text}}){{/if}}.',
        ) + button('url', 'Nu betalen'),
    },
  },
  'member.expiry-warning': {
    name: 'Unpaid dues: warning before deactivation',
    description: 'Sent a week before a member is made inactive because dues stay unpaid.',
    variables: [
      v('first_name', 'First name'),
      v('amount', 'Total still open'),
      v('invoice_numbers', 'Open invoice numbers'),
      v('expires_text', 'Date the membership becomes inactive'),
      v('url', 'Payment link'),
    ],
    en: {
      subject: 'Your membership will become inactive on {{expires_text}}',
      heading: 'Please pay your contribution',
      bodyHtml:
        p(
          'Hi {{first_name}}, we have not received <strong>{{amount}}</strong> ({{invoice_numbers}}) yet. If it is still open on <strong>{{expires_text}}</strong>, your membership of {{association_name}} will be set to inactive.',
        ) +
        p(
          'Paying now keeps everything as it is. If you already paid, or think this is a mistake, please contact the board.',
        ) +
        button('url', 'Pay now'),
    },
    nl: {
      subject: 'Je lidmaatschap wordt op {{expires_text}} inactief',
      heading: 'Betaal je contributie',
      bodyHtml:
        p(
          'Hallo {{first_name}}, we hebben <strong>{{amount}}</strong> ({{invoice_numbers}}) nog niet ontvangen. Staat het op <strong>{{expires_text}}</strong> nog open, dan wordt je lidmaatschap van {{association_name}} op inactief gezet.',
        ) +
        p(
          'Betaal je nu, dan verandert er niets. Heb je al betaald, of denk je dat dit niet klopt? Neem dan contact op met het bestuur.',
        ) +
        button('url', 'Nu betalen'),
    },
  },
  'member.welcome-back': {
    name: 'Welcome back after payment',
    description: 'Sent when a member made inactive for unpaid dues is reactivated after paying.',
    variables: [v('first_name', 'First name'), v('url', 'Link to the dashboard')],
    en: {
      subject: 'Thanks, you are an active member again',
      heading: 'Welcome back',
      bodyHtml:
        p(
          'Hi {{first_name}}, we received your payment and your membership of {{association_name}} is active again. Thank you!',
        ) + button('url', 'Open your dashboard'),
    },
    nl: {
      subject: 'Bedankt, je bent weer actief lid',
      heading: 'Welkom terug',
      bodyHtml:
        p(
          'Hallo {{first_name}}, je betaling is binnen en je lidmaatschap van {{association_name}} is weer actief. Bedankt!',
        ) + button('url', 'Open je dashboard'),
    },
  },
  'member.resignation-received': {
    name: 'Resignation received',
    description: 'Confirms a resignation request to the member.',
    variables: [v('first_name', 'First name'), v('end_date', 'Requested end date')],
    en: {
      subject: 'We received your resignation request',
      heading: 'Resignation request received',
      bodyHtml: p(
        'Hi {{first_name}}, we received your request to end your membership of {{association_name}} on <strong>{{end_date}}</strong>. The board will confirm it shortly.',
      ),
    },
    nl: {
      subject: 'We hebben je opzegging ontvangen',
      heading: 'Opzegging ontvangen',
      bodyHtml: p(
        'Hallo {{first_name}}, we hebben je verzoek ontvangen om je lidmaatschap van {{association_name}} te beëindigen per <strong>{{end_date}}</strong>. Het bestuur bevestigt dit binnenkort.',
      ),
    },
  },
  'member.resignation-decided': {
    name: 'Resignation decided',
    description: 'The board approved or declined a resignation.',
    variables: [
      v('first_name', 'First name'),
      v('approved', 'Present when approved'),
      v('end_date', 'End date'),
      v('note', 'Board note (may be empty)'),
    ],
    en: {
      subject:
        '{{#if approved}}Your resignation was confirmed{{else}}Your resignation request{{/if}}',
      heading: '{{#if approved}}Resignation confirmed{{else}}Resignation request{{/if}}',
      bodyHtml:
        '{{#if approved}}' +
        p(
          'Hi {{first_name}}, your membership of {{association_name}} ends on <strong>{{end_date}}</strong>. Open invoices stay payable.',
        ) +
        '{{else}}' +
        p(
          'Hi {{first_name}}, the board did not approve your resignation request.{{#if note}} Note: {{note}}{{/if}}',
        ) +
        '{{/if}}',
    },
    nl: {
      subject: '{{#if approved}}Je opzegging is bevestigd{{else}}Je opzegverzoek{{/if}}',
      heading: '{{#if approved}}Opzegging bevestigd{{else}}Opzegverzoek{{/if}}',
      bodyHtml:
        '{{#if approved}}' +
        p(
          'Hallo {{first_name}}, je lidmaatschap van {{association_name}} eindigt op <strong>{{end_date}}</strong>. Openstaande facturen blijven te betalen.',
        ) +
        '{{else}}' +
        p(
          'Hallo {{first_name}}, het bestuur heeft je opzegverzoek niet goedgekeurd.{{#if note}} Toelichting: {{note}}{{/if}}',
        ) +
        '{{/if}}',
    },
  },
  'payment.receipt': {
    name: 'Payment receipt',
    description: 'Confirms a received payment.',
    variables: [v('amount', 'Amount received'), v('description', 'What it was for')],
    en: {
      subject: 'Payment received',
      heading: 'Thanks for your payment',
      bodyHtml: p('We received <strong>{{amount}}</strong> for {{description}}.'),
    },
    nl: {
      subject: 'Betaling ontvangen',
      heading: 'Bedankt voor je betaling',
      bodyHtml: p('We hebben <strong>{{amount}}</strong> ontvangen voor {{description}}.'),
    },
  },
  'invoice.new': {
    name: 'New invoice',
    description: 'Invoice mail; the PDF is attached automatically.',
    variables: [
      v('first_name', 'First name'),
      v('number', 'Invoice number'),
      v('description', 'Invoice description'),
      v('amount', 'Amount to pay'),
      v('due_date', 'Due date'),
      v('direct_debit', 'Present when the member has a direct debit mandate'),
      v('pay_url', 'Online payment link (empty when online payment is not available)'),
      v(
        'collection_date',
        'Planned collection date (direct debit with a fixed date; this mail is then the pre-notification)',
      ),
      v('mandate_reference', 'Mandate reference (direct debit)'),
      v('creditor_name', 'Creditor name (direct debit)'),
      v('creditor_id', 'Creditor ID / incassant-ID (direct debit)'),
      v('iban', 'Masked IBAN of the account to be debited (direct debit)'),
      v('pre_notification_days', 'Pre-notification period in days'),
      v('contact_email', 'Association contact address'),
    ],
    en: {
      subject: 'Invoice {{number}} from {{association_name}}',
      heading: 'Invoice {{number}}',
      bodyHtml:
        p('Hi {{first_name}},') +
        p(
          'Please find invoice <strong>{{number}}</strong> ({{description}}) for <strong>{{amount}}</strong>, due {{due_date}}. The PDF is attached.',
        ) +
        '{{#if direct_debit}}' +
        '{{#if collection_date}}' +
        p(
          '<strong>Direct debit pre-notification:</strong> <strong>{{amount}}</strong> will be collected from account {{iban}} on <strong>{{collection_date}}</strong>. Mandate reference: {{mandate_reference}}. Creditor: {{creditor_name}} (creditor ID {{creditor_id}}). This is your pre-notification; no separate notice will follow.',
        ) +
        p(
          'Do you disagree, or do you want to pay differently? Contact us at {{contact_email}} before {{collection_date}} and make sure the account has enough balance. You can also reclaim an authorised debit from your bank within 8 weeks.',
        ) +
        '{{else}}' +
        p(
          'This amount will be collected automatically from your bank account (mandate {{mandate_reference}}). You will receive a separate notice with the exact collection date at least {{pre_notification_days}} days before it happens.',
        ) +
        '{{/if}}' +
        '{{else}}' +
        '{{#if pay_url}}' +
        p(
          'You can pay online with the button below, or transfer the amount (see the attachment).',
        ) +
        button('pay_url', 'Pay now') +
        '{{else}}' +
        p(
          'Please transfer the amount, quoting invoice number <strong>{{number}}</strong>. The account details are in the attached PDF.',
        ) +
        '{{/if}}' +
        '{{/if}}',
    },
    nl: {
      subject: 'Factuur {{number}} van {{association_name}}',
      heading: 'Factuur {{number}}',
      bodyHtml:
        p('Hallo {{first_name}},') +
        p(
          'Hierbij je factuur <strong>{{number}}</strong> ({{description}}) van <strong>{{amount}}</strong>, te betalen vóór {{due_date}}. De factuur zit als PDF in de bijlage.',
        ) +
        '{{#if direct_debit}}' +
        '{{#if collection_date}}' +
        p(
          '<strong>Vooraankondiging incasso:</strong> <strong>{{amount}}</strong> wordt op <strong>{{collection_date}}</strong> afgeschreven van rekening {{iban}}. Machtigingskenmerk: {{mandate_reference}}. Incassant: {{creditor_name}} (incassant-ID {{creditor_id}}). Dit is je vooraankondiging; je krijgt hierover geen aparte melding meer.',
        ) +
        p(
          'Ben je het er niet mee eens, of wil je anders betalen? Neem vóór {{collection_date}} contact met ons op via {{contact_email}} en zorg voor voldoende saldo. Een geautoriseerde afschrijving kun je binnen 8 weken laten terugboeken bij je bank.',
        ) +
        '{{else}}' +
        p(
          'Dit bedrag wordt automatisch van je rekening afgeschreven (machtiging {{mandate_reference}}). Je ontvangt minimaal {{pre_notification_days}} dagen van tevoren een aparte vooraankondiging met de exacte incassodatum.',
        ) +
        '{{/if}}' +
        '{{else}}' +
        '{{#if pay_url}}' +
        p(
          'Je kunt direct online betalen via de knop hieronder, of het bedrag overmaken (zie de bijlage).',
        ) +
        button('pay_url', 'Nu betalen') +
        '{{else}}' +
        p(
          'Maak het bedrag over onder vermelding van factuurnummer <strong>{{number}}</strong>. De rekeninggegevens staan in de PDF in de bijlage.',
        ) +
        '{{/if}}' +
        '{{/if}}',
    },
  },
  'collection.prenotification': {
    name: 'Direct debit pre-notification',
    description:
      'SEPA vooraankondiging: sent to each debtor when a collection batch is created, before the money is collected.',
    variables: [
      v('first_name', 'First name'),
      v('amount', 'Total amount that will be collected'),
      v('invoice_numbers', 'Invoice number(s), comma separated'),
      v('collection_date', 'Collection date'),
      v('mandate_reference', 'Mandate reference'),
      v('creditor_name', 'Creditor name'),
      v('creditor_id', 'Creditor ID (incassant-ID)'),
      v('iban', 'Masked IBAN of the account to be debited'),
      v('contact_email', 'Association contact address'),
    ],
    en: {
      subject: 'Direct debit announcement: {{amount}} on {{collection_date}}',
      heading: 'Direct debit announcement',
      bodyHtml:
        p('Hi {{first_name}},') +
        p(
          'On <strong>{{collection_date}}</strong> we will collect <strong>{{amount}}</strong> from account {{iban}} by SEPA direct debit, for invoice(s) {{invoice_numbers}}.',
        ) +
        p(
          'Mandate reference: <strong>{{mandate_reference}}</strong><br>Creditor: {{creditor_name}}, creditor ID {{creditor_id}}',
        ) +
        p(
          'Please make sure the account has enough balance. Do you disagree, or do you want to pay differently (for example by bank transfer before the collection date)? Contact us at {{contact_email}} before {{collection_date}}. You can also reclaim an authorised debit from your bank within 8 weeks.',
        ),
    },
    nl: {
      subject: 'Vooraankondiging incasso: {{amount}} op {{collection_date}}',
      heading: 'Vooraankondiging incasso',
      bodyHtml:
        p('Hallo {{first_name}},') +
        p(
          'Op <strong>{{collection_date}}</strong> schrijven we <strong>{{amount}}</strong> af van rekening {{iban}} via SEPA-incasso, voor factuur/facturen {{invoice_numbers}}.',
        ) +
        p(
          'Machtigingskenmerk: <strong>{{mandate_reference}}</strong><br>Incassant: {{creditor_name}}, incassant-ID {{creditor_id}}',
        ) +
        p(
          'Zorg voor voldoende saldo. Ben je het er niet mee eens, of wil je anders betalen (bijvoorbeeld via overboeking vóór de incassodatum)? Neem dan vóór {{collection_date}} contact met ons op via {{contact_email}}. Een geautoriseerde afschrijving kun je binnen 8 weken laten terugboeken bij je bank.',
        ),
    },
  },
  'mandate.confirmed': {
    name: 'Direct debit mandate confirmed',
    description: 'Confirms a signed SEPA mandate.',
    variables: [
      v('first_name', 'First name'),
      v('creditor_name', 'Creditor name'),
      v('creditor_id', 'Creditor ID'),
      v('iban', 'Masked IBAN'),
      v('reference', 'Mandate reference'),
    ],
    en: {
      subject: 'Your direct debit mandate',
      heading: 'Mandate confirmed',
      bodyHtml:
        p(
          'Hi {{first_name}}, you authorised {{creditor_name}} (creditor ID {{creditor_id}}) to debit account {{iban}}.',
        ) +
        p(
          'Mandate reference: <strong>{{reference}}</strong>. You can revoke it any time from your profile; you can reclaim a debit from your bank within 8 weeks.',
        ),
    },
    nl: {
      subject: 'Uw machtiging voor automatische incasso',
      heading: 'Machtiging bevestigd',
      bodyHtml:
        p(
          'Hallo {{first_name}}, u heeft {{creditor_name}} (incassant-ID {{creditor_id}}) gemachtigd om bedragen af te schrijven van rekening {{iban}}.',
        ) +
        p(
          'Machtigingskenmerk: <strong>{{reference}}</strong>. U kunt de machtiging altijd intrekken in uw profiel; afschrijvingen kunt u binnen 8 weken laten terugboeken bij uw bank.',
        ),
    },
  },
  'invite.created': {
    name: 'Invitation',
    description: 'Invites a person to take on a role (for example a new board member).',
    variables: [
      v('first_name', 'First name (may be empty)'),
      v('inviter_name', 'Who sent the invitation'),
      v('role_names', 'Roles offered'),
      v('url', 'Accept link'),
      v('expires_in_days', 'Days the link stays valid'),
    ],
    en: {
      subject: 'You are invited to {{association_name}}',
      heading: 'You are invited',
      bodyHtml:
        p(
          'Hi{{#if first_name}} {{first_name}}{{/if}}, {{inviter_name}} invited you to join {{association_name}} as <strong>{{role_names}}</strong>.',
        ) +
        button('url', 'Accept invitation') +
        muted('The link works once and stays valid for {{expires_in_days}} days.'),
    },
    nl: {
      subject: 'Je bent uitgenodigd voor {{association_name}}',
      heading: 'Je bent uitgenodigd',
      bodyHtml:
        p(
          'Hallo{{#if first_name}} {{first_name}}{{/if}}, {{inviter_name}} nodigt je uit voor {{association_name}} als <strong>{{role_names}}</strong>.',
        ) +
        button('url', 'Uitnodiging accepteren') +
        muted('De link werkt één keer en is {{expires_in_days}} dagen geldig.'),
    },
  },
  'ticket.confirmed': {
    name: 'Ticket confirmed',
    description:
      'Sent to a ticket buyer (no account needed) once the order is paid, with a link to the QR ticket.',
    variables: [
      v('first_name', 'First name of the buyer'),
      v('title', 'Activity title'),
      v('when_text', 'Start date and time'),
      v('location', 'Location (may be empty)'),
      v('ticket_type', 'Ticket type'),
      v('quantity', 'Number of tickets'),
      v('amount', 'Amount paid (may be empty for free tickets)'),
      v('url', 'Link to the ticket'),
    ],
    en: {
      subject: 'Your tickets: {{title}}',
      heading: 'Your tickets',
      bodyHtml:
        p(
          'Hi {{first_name}}, thank you for your order. You have <strong>{{quantity}} x {{ticket_type}}</strong> for <strong>{{title}}</strong> on {{when_text}}.',
        ) +
        '{{#if location}}' +
        p('Where: {{location}}') +
        '{{/if}}' +
        '{{#if amount}}' +
        p('Paid: {{amount}}') +
        '{{/if}}' +
        p(
          'Show the QR code at the door; one code admits the whole party. Keep this email: the link is your ticket. The event is attached, so you can add it to your calendar.',
        ) +
        button('url', 'Show my ticket'),
    },
    nl: {
      subject: 'Je kaartjes: {{title}}',
      heading: 'Je kaartjes',
      bodyHtml:
        p(
          'Hoi {{first_name}}, bedankt voor je bestelling. Je hebt <strong>{{quantity}} x {{ticket_type}}</strong> voor <strong>{{title}}</strong> op {{when_text}}.',
        ) +
        '{{#if location}}' +
        p('Waar: {{location}}') +
        '{{/if}}' +
        '{{#if amount}}' +
        p('Betaald: {{amount}}') +
        '{{/if}}' +
        p(
          'Laat de QR-code zien bij de deur; één code geldt voor het hele gezelschap. Bewaar deze mail: de link is je kaartje. De activiteit zit als bijlage bij deze mail, zodat je hem in je agenda kunt zetten.',
        ) +
        button('url', 'Toon mijn kaartje'),
    },
  },
  'ticket.cancelled': {
    name: 'Ticket cancelled',
    description:
      'Sent to a ticket buyer when their order is cancelled (activity cancelled or refunded by the board).',
    variables: [
      v('first_name', 'First name of the buyer'),
      v('title', 'Activity title'),
      v('when_text', 'Start date and time'),
      v('reason', 'Reason (may be empty)'),
      v('amount', 'Amount that is refunded (may be empty)'),
    ],
    en: {
      subject: 'Cancelled: {{title}}',
      heading: 'Your tickets are cancelled',
      bodyHtml:
        p(
          'Hi {{first_name}}, your tickets for <strong>{{title}}</strong> on {{when_text}} are cancelled.',
        ) +
        '{{#if reason}}' +
        p('Reason: {{reason}}') +
        '{{/if}}' +
        '{{#if amount}}' +
        p(
          'We refund <strong>{{amount}}</strong> to the account you paid with. It usually arrives within a few working days.',
        ) +
        '{{/if}}' +
        muted('Questions? Reply to this email.'),
    },
    nl: {
      subject: 'Geannuleerd: {{title}}',
      heading: 'Je kaartjes zijn geannuleerd',
      bodyHtml:
        p(
          'Hoi {{first_name}}, je kaartjes voor <strong>{{title}}</strong> op {{when_text}} zijn geannuleerd.',
        ) +
        '{{#if reason}}' +
        p('Reden: {{reason}}') +
        '{{/if}}' +
        '{{#if amount}}' +
        p(
          'We storten <strong>{{amount}}</strong> terug op de rekening waarmee je betaalde. Dat duurt meestal een paar werkdagen.',
        ) +
        '{{/if}}' +
        muted('Vragen? Beantwoord deze mail.'),
    },
  },
  'expense.approved': {
    name: 'Expense claim approved',
    description: 'Sent to the member when their expense claim is approved.',
    variables: [
      v('first_name', 'First name'),
      v('number', 'Claim number'),
      v('description', 'Claim description'),
      v('amount', 'Total amount'),
      v('iban', 'Masked IBAN the claim will be paid to'),
      v('url', 'Link to the claim'),
    ],
    en: {
      subject: 'Expense claim {{number}} approved',
      heading: 'Your expense claim was approved',
      bodyHtml:
        p(
          'Hi {{first_name}}, your expense claim <strong>{{number}}</strong> ({{description}}) for <strong>{{amount}}</strong> was approved.',
        ) +
        p(
          'It will be paid to account {{iban}}. You will get another email once it has been paid.',
        ) +
        button('url', 'View claim'),
    },
    nl: {
      subject: 'Declaratie {{number}} goedgekeurd',
      heading: 'Je declaratie is goedgekeurd',
      bodyHtml:
        p(
          'Hallo {{first_name}}, je declaratie <strong>{{number}}</strong> ({{description}}) van <strong>{{amount}}</strong> is goedgekeurd.',
        ) +
        p(
          'Het bedrag wordt overgemaakt naar rekening {{iban}}. Je krijgt nog een e-mail zodra het is betaald.',
        ) +
        button('url', 'Declaratie bekijken'),
    },
  },
  'expense.rejected': {
    name: 'Expense claim rejected',
    description: 'Sent to the member when their expense claim is rejected (final).',
    variables: [
      v('first_name', 'First name'),
      v('number', 'Claim number'),
      v('description', 'Claim description'),
      v('amount', 'Total amount'),
      v('reason', 'Reason given by the treasurer'),
      v('url', 'Link to the claim'),
    ],
    en: {
      subject: 'Expense claim {{number}} rejected',
      heading: 'Your expense claim was rejected',
      bodyHtml:
        p(
          'Hi {{first_name}}, your expense claim <strong>{{number}}</strong> ({{description}}) for <strong>{{amount}}</strong> was rejected.',
        ) +
        p('Reason: {{reason}}') +
        button('url', 'View claim') +
        muted('Questions? Contact the treasurer.'),
    },
    nl: {
      subject: 'Declaratie {{number}} afgewezen',
      heading: 'Je declaratie is afgewezen',
      bodyHtml:
        p(
          'Hallo {{first_name}}, je declaratie <strong>{{number}}</strong> ({{description}}) van <strong>{{amount}}</strong> is afgewezen.',
        ) +
        p('Reden: {{reason}}') +
        button('url', 'Declaratie bekijken') +
        muted('Vragen? Neem contact op met de penningmeester.'),
    },
  },
  'expense.returned': {
    name: 'Expense claim sent back',
    description: 'Sent to the member when the treasurer sends a claim back for changes.',
    variables: [
      v('first_name', 'First name'),
      v('number', 'Claim number'),
      v('description', 'Claim description'),
      v('amount', 'Total amount'),
      v('reason', 'What needs to change'),
      v('url', 'Link to the claim'),
    ],
    en: {
      subject: 'Expense claim {{number}} needs changes',
      heading: 'Your expense claim needs changes',
      bodyHtml:
        p(
          'Hi {{first_name}}, the treasurer sent your expense claim <strong>{{number}}</strong> ({{description}}, {{amount}}) back to you.',
        ) +
        p('What needs to change: {{reason}}') +
        p('Edit the claim and submit it again.') +
        button('url', 'Edit claim'),
    },
    nl: {
      subject: 'Declaratie {{number}} aanpassen',
      heading: 'Je declaratie moet worden aangepast',
      bodyHtml:
        p(
          'Hallo {{first_name}}, de penningmeester heeft je declaratie <strong>{{number}}</strong> ({{description}}, {{amount}}) teruggestuurd.',
        ) +
        p('Wat er moet veranderen: {{reason}}') +
        p('Pas de declaratie aan en dien hem opnieuw in.') +
        button('url', 'Declaratie aanpassen'),
    },
  },
  'expense.paid': {
    name: 'Expense claim paid',
    description: 'Sent to the member when their expense claim has been paid out.',
    variables: [
      v('first_name', 'First name'),
      v('number', 'Claim number'),
      v('description', 'Claim description'),
      v('amount', 'Amount paid'),
      v('paid_date', 'Payment date'),
      v('iban', 'Masked IBAN the amount was paid to'),
      v('url', 'Link to the claim'),
    ],
    en: {
      subject: 'Expense claim {{number}} paid',
      heading: 'Your expense claim was paid',
      bodyHtml:
        p(
          'Hi {{first_name}}, we paid <strong>{{amount}}</strong> for expense claim <strong>{{number}}</strong> ({{description}}) to account {{iban}}{{#if paid_date}} on {{paid_date}}{{/if}}.',
        ) +
        muted('It can take a working day before the transfer shows up in your account.') +
        button('url', 'View claim'),
    },
    nl: {
      subject: 'Declaratie {{number}} uitbetaald',
      heading: 'Je declaratie is uitbetaald',
      bodyHtml:
        p(
          'Hallo {{first_name}}, we hebben <strong>{{amount}}</strong> voor declaratie <strong>{{number}}</strong> ({{description}}) overgemaakt naar rekening {{iban}}{{#if paid_date}} op {{paid_date}}{{/if}}.',
        ) +
        muted('Het kan een werkdag duren voordat de overboeking op je rekening staat.') +
        button('url', 'Declaratie bekijken'),
    },
  },
} satisfies Record<string, TemplateDefinition>;

export type SystemTemplateKey = keyof typeof TEMPLATE_DEFINITIONS;

/**
 * The module a system email belongs to. Templates of a module production mode
 * hides are left out of the editor; their triggers sit behind the module, so
 * they are not sent either. Unlisted templates are core.
 */
export const TEMPLATE_MODULES: Partial<Record<SystemTemplateKey, ModuleKey>> = {
  'activity.reminder': 'activities',
  'activity.cancelled': 'activities',
  'signup.confirmed': 'activities',
  'signup.promoted': 'activities',
  'team.training-moved': 'teams',
  'payment.reminder': 'invoicing',
  'payment.receipt': 'invoicing',
  'invoice.new': 'invoicing',
  'collection.prenotification': 'sepa',
  'mandate.confirmed': 'sepa',
  'member.resignation-received': 'resignations',
  'member.resignation-decided': 'resignations',
  'ticket.confirmed': 'ticketing',
  'ticket.cancelled': 'ticketing',
  'expense.approved': 'expenses',
  'expense.rejected': 'expenses',
  'expense.returned': 'expenses',
  'expense.paid': 'expenses',
};

export function isSystemTemplateKey(key: string): key is SystemTemplateKey {
  return key in TEMPLATE_DEFINITIONS;
}

export function templateLocaleFor(locale: string | null | undefined): TemplateLocale {
  return String(locale ?? '')
    .toLowerCase()
    .startsWith('nl')
    ? 'nl'
    : 'en';
}
