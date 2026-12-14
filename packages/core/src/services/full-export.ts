import { forTenant } from '@memberadmin/database';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { loadEnv } from '../config/env';
import { decryptSecret } from '../security/crypto';

/**
 * Entities in a full export: file name -> Prisma delegate. Every tenant-owned
 * table is listed; credentials, token hashes and encrypted columns are dropped
 * (see `SECRET_KEY`), with the member IBAN written in clear so that the
 * archive is usable elsewhere. The archive therefore needs the same care as
 * the register itself: it is permission-gated, private and expires.
 */
export const FULL_EXPORT_ENTITIES: Array<[file: string, delegate: string, hasId: boolean]> = [
  ['members', 'member', true],
  ['member_status_changes', 'memberStatusChange', true],
  ['member_notes', 'memberNote', true],
  ['consents', 'consent', true],
  ['notification_preferences', 'notificationPreference', false],
  ['roles', 'role', true],
  ['member_roles', 'memberRole', false],
  ['invites', 'invite', true],
  ['handovers', 'handover', true],
  ['committees', 'committee', true],
  ['committee_memberships', 'committeeMembership', true],
  ['groups', 'memberGroup', true],
  ['group_memberships', 'memberGroupMembership', false],
  ['custom_field_definitions', 'customFieldDefinition', true],
  ['custom_field_values', 'customFieldValue', false],
  ['membership_tiers', 'membershipTier', true],
  ['memberships', 'membership', true],
  ['membership_applications', 'membershipApplication', true],
  ['resignation_requests', 'resignationRequest', true],
  ['signup_forms', 'signupForm', true],
  ['saved_filters', 'savedFilter', true],
  ['activity_series', 'activitySeries', true],
  ['activities', 'activity', true],
  ['activity_audiences', 'activityAudience', true],
  ['activity_signups', 'activitySignup', true],
  ['activity_availability', 'activityAvailability', false],
  ['dues_rules', 'duesRule', true],
  ['billing_runs', 'billingRun', true],
  ['invoices', 'invoice', true],
  ['invoice_lines', 'invoiceLine', true],
  ['credit_notes', 'creditNote', true],
  ['charges', 'charge', true],
  ['payments', 'payment', true],
  ['payment_allocations', 'paymentAllocation', true],
  ['refunds', 'refund', true],
  ['sepa_mandates', 'sepaMandate', true],
  ['collection_batches', 'collectionBatch', true],
  ['collection_items', 'collectionItem', true],
  ['bank_statements', 'bankStatement', true],
  ['bank_lines', 'bankLine', true],
  ['expense_categories', 'expenseCategory', true],
  ['expense_claims', 'expenseClaim', true],
  ['expense_claim_lines', 'expenseClaimLine', true],
  ['email_campaigns', 'emailCampaign', true],
  ['email_messages', 'emailMessage', true],
  ['email_suppressions', 'emailSuppression', true],
  ['sponsors', 'sponsor', true],
  ['files', 'fileObject', true],
  ['dpa_signatures', 'dpaSignature', true],
  ['audit_log', 'auditLog', true],
];

const SECRET_KEY = /(hash|encrypted|secret|password|token|signature)$/i;
const BATCH = 2000;

type Row = Record<string, unknown>;

function plain(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string')
    return value;
  if (Buffer.isBuffer(value)) return null;
  if (typeof value === 'object') {
    // Prisma Decimal serialises through toString(); everything else is JSON.
    const text = String(value);
    return text === '[object Object]' ? JSON.stringify(value) : text;
  }
  return String(value);
}

function sanitise(row: Row): Row {
  const out: Row = {};
  for (const [key, value] of Object.entries(row)) {
    if (SECRET_KEY.test(key) || Buffer.isBuffer(value)) continue;
    out[key] = Array.isArray(value) ? JSON.stringify(value) : plain(value);
  }
  return out;
}

/**
 * CSV/spreadsheet injection guard (OWASP): a text cell that starts with `=`,
 * `+`, `-`, `@`, TAB or CR is read as a formula by Excel/Sheets, so it is
 * prefixed with an apostrophe. Plain negative numbers (`-5`, `-12.50`) are
 * data, not text, and are left alone; real numbers never reach this as strings
 * starting with `+`.
 */
export function neutraliseFormula(text: string): string {
  if (!/^[=+\-@\t\r]/.test(text)) return text;
  if (/^-\d+(\.\d+)?$/.test(text)) return text;
  return `'${text}`;
}

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'string' ? neutraliseFormula(value) : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function* readEntity(
  tenantId: string,
  delegate: string,
  hasId: boolean,
): AsyncGenerator<Row> {
  const model = (
    forTenant(tenantId) as unknown as Record<string, { findMany(args: object): Promise<Row[]> }>
  )[delegate];
  if (!model) throw new Error(`Unknown export entity ${delegate}`);
  if (!hasId) {
    for (const row of await model.findMany({})) yield row;
    return;
  }
  let cursor: string | undefined;
  for (;;) {
    const rows = await model.findMany({
      orderBy: { id: 'asc' },
      take: BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    for (const row of rows) yield row;
    if (rows.length < BATCH) return;
    cursor = rows.at(-1)!.id as string;
  }
}

function addIban(row: Row, key: string): void {
  if (row.ibanEncrypted instanceof Uint8Array) {
    try {
      row.iban = decryptSecret(Buffer.from(row.ibanEncrypted), key);
    } catch {
      row.iban = null;
    }
  }
}

export interface FullExportResult {
  zip: Buffer;
  rowCount: number;
  entities: Record<string, number>;
}

/** Builds the archive in memory: fine for association-sized data (tens of thousands of rows). */
export async function buildFullExportArchive(
  tenantId: string,
  format: 'csv' | 'xlsx',
): Promise<FullExportResult> {
  const key = loadEnv().ENCRYPTION_KEY;
  const zip = new JSZip();
  const counts: Record<string, number> = {};
  const workbook = format === 'xlsx' ? new ExcelJS.Workbook() : null;
  let total = 0;

  for (const [file, delegate, hasId] of FULL_EXPORT_ENTITIES) {
    const lines: string[] = [];
    let header: string[] | null = null;
    let sheet: ExcelJS.Worksheet | null = null;
    let count = 0;

    for await (const raw of readEntity(tenantId, delegate, hasId)) {
      if (file === 'members') addIban(raw, key);
      const row = sanitise(raw);
      if (!header) {
        header = Object.keys(row);
        if (workbook) {
          sheet = workbook.addWorksheet(file.slice(0, 31));
          sheet.addRow(header);
        } else {
          lines.push(header.join(','));
        }
      }
      const values = header.map((h) => row[h] ?? null);
      if (sheet)
        sheet.addRow(values.map((v) => (typeof v === 'string' ? neutraliseFormula(v) : v)));
      else lines.push(values.map(csvCell).join(','));
      count++;
    }
    // Empty tables still get a (header-less) file so the archive is self-describing.
    if (!workbook) zip.file(`${file}.csv`, lines.join('\n') + (lines.length ? '\n' : ''));
    else if (!sheet) workbook.addWorksheet(file.slice(0, 31));
    counts[file] = count;
    total += count;
  }

  if (workbook) zip.file('export.xlsx', Buffer.from(await workbook.xlsx.writeBuffer()));
  zip.file(
    'manifest.json',
    JSON.stringify({ generatedAt: new Date().toISOString(), format, rows: counts }, null, 2),
  );
  zip.file(
    'README.txt',
    'Full export of the association.\n' +
      (format === 'csv'
        ? 'One CSV file per entity (UTF-8, comma separated, ISO 8601 dates).\n'
        : 'One workbook (export.xlsx) with a sheet per entity.\n') +
      'Credentials, token hashes and encrypted columns are not included; member IBANs are written in clear.\n' +
      'Treat this archive like the member register itself.\n',
  );
  return {
    zip: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }),
    rowCount: total,
    entities: counts,
  };
}
