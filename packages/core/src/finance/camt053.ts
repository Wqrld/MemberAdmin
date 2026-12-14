import { createHash } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { parseCents } from './sepa-text';

export interface ParsedBankLine {
  /** Stable across re-exports of the same entry; the dedupe key. */
  uniqueKey: string;
  accountIban: string | null;
  direction: 'CREDIT' | 'DEBIT';
  amountCents: number;
  currency: string;
  bookingDate: Date | null;
  valueDate: Date | null;
  counterpartyName: string | null;
  counterpartyIban: string | null;
  endToEndId: string | null;
  /** PmtInfId (or MsgId) of a batch booking: a direct-debit batch credit or a credit-transfer batch debit. */
  batchRef: string | null;
  remittance: string | null;
  isReturn: boolean;
  returnReason: string | null;
  accountServicerRef: string | null;
}

export interface ParsedStatement {
  accountIban: string | null;
  statementRef: string | null;
  fromDate: Date | null;
  toDate: Date | null;
  lines: ParsedBankLine[];
}

export class CamtParseError extends Error {}

const ARRAY_TAGS = new Set(['Stmt', 'Rpt', 'Ntry', 'NtryDtls', 'TxDtls', 'Ustrd', 'AddtlTxInf']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (name) => ARRAY_TAGS.has(name),
});

type Node = Record<string, unknown>;

const asNode = (value: unknown): Node | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Node) : undefined;

function text(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string') return value || null;
  if (typeof value === 'number') return String(value);
  const node = asNode(value);
  if (node && node['#text'] != null) return String(node['#text']) || null;
  return null;
}

function pick(node: unknown, ...path: string[]): unknown {
  let current: unknown = node;
  for (const key of path) {
    const next = asNode(current);
    if (!next) return undefined;
    current = next[key];
  }
  return current;
}

const toDate = (value: string | null): Date | null => {
  if (!value) return null;
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  return Number.isNaN(parsed.getTime())
    ? null
    : new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
};

const dateOf = (node: unknown): Date | null =>
  toDate(text(pick(node, 'Dt')) ?? text(pick(node, 'DtTm'))?.slice(0, 10) ?? null);

/** Sub-family codes banks use for unpaid / returned / reversed direct debits. */
const RETURN_SUBFAMILIES = new Set(['UPDD', 'PRDD', 'RRTN', 'RDDR', 'RPCR', 'PYRV']);

function partyOf(tx: Node, direction: 'CREDIT' | 'DEBIT', isReturn: boolean) {
  const related = asNode(tx.RltdPties);
  // For a credit (and a returned debit) the other party is the debtor.
  const wantDebtor = direction === 'CREDIT' || isReturn;
  const party = asNode(related?.[wantDebtor ? 'Dbtr' : 'Cdtr']);
  const account = asNode(related?.[wantDebtor ? 'DbtrAcct' : 'CdtrAcct']);
  const name = text(pick(party, 'Nm')) ?? text(pick(party, 'Pty', 'Nm'));
  const iban = text(pick(account, 'Id', 'IBAN'));
  return { name, iban };
}

export function parseCamt053(xml: string): ParsedStatement {
  // A bank statement never carries a DTD. Refusing DOCTYPE/ENTITY outright
  // closes XXE and entity-expansion ("billion laughs") before any parser runs.
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new CamtParseError('DTDs and entity declarations are not allowed in bank statements');
  }
  let doc: Node;
  try {
    doc = parser.parse(xml) as Node;
  } catch (error) {
    throw new CamtParseError(`Not well-formed XML: ${(error as Error).message}`);
  }
  const root =
    asNode(pick(doc, 'Document', 'BkToCstmrStmt')) ??
    asNode(pick(doc, 'Document', 'BkToCstmrAcctRpt'));
  if (!root) throw new CamtParseError('Not a CAMT.053 bank statement (BkToCstmrStmt missing)');

  const statements = ((root.Stmt ?? root.Rpt) as Node[] | undefined) ?? [];
  if (statements.length === 0) throw new CamtParseError('The file contains no statements');

  const result: ParsedStatement = {
    accountIban: null,
    statementRef: null,
    fromDate: null,
    toDate: null,
    lines: [],
  };
  const seen = new Map<string, number>();

  for (const stmt of statements) {
    const accountIban = text(pick(stmt, 'Acct', 'Id', 'IBAN'));
    result.accountIban ??= accountIban;
    result.statementRef ??= text(stmt.Id);
    const from = toDate(text(pick(stmt, 'FrToDt', 'FrDtTm'))?.slice(0, 10) ?? null);
    const to = toDate(text(pick(stmt, 'FrToDt', 'ToDtTm'))?.slice(0, 10) ?? null);
    if (from && (!result.fromDate || from < result.fromDate)) result.fromDate = from;
    if (to && (!result.toDate || to > result.toDate)) result.toDate = to;

    for (const entry of (stmt.Ntry as Node[] | undefined) ?? []) {
      const entryAmount = asNode(entry.Amt);
      const currency = (entryAmount?.['@_Ccy'] as string | undefined) ?? 'EUR';
      const entryCents = parseCents(text(entry.Amt) ?? '0');
      const entryDirection: 'CREDIT' | 'DEBIT' =
        text(entry.CdtDbtInd) === 'DBIT' ? 'DEBIT' : 'CREDIT';
      const bookingDate = dateOf(entry.BookgDt);
      const valueDate = dateOf(entry.ValDt);
      const entryRef = text(entry.AcctSvcrRef) ?? text(entry.NtryRef);
      const subFamily = text(pick(entry, 'BkTxCd', 'Domn', 'Fmly', 'SubFmlyCd'));
      const reversalFlag = text(entry.RvslInd) === 'true';
      const entryInfo = text(entry.AddtlNtryInf);

      const details = ((entry.NtryDtls as Node[] | undefined) ?? []).flatMap(
        (group) => (group.TxDtls as Node[] | undefined) ?? [],
      );
      // Batch booking: the PmtInfId of the batch, or (some banks) only the file's MsgId.
      const batch = pick(((entry.NtryDtls as Node[] | undefined) ?? [])[0], 'Btch');
      const entryBatchRef = text(pick(batch, 'PmtInfId')) ?? text(pick(batch, 'MsgId'));

      const push = (
        line: Omit<
          ParsedBankLine,
          'uniqueKey' | 'accountIban' | 'currency' | 'bookingDate' | 'valueDate'
        >,
        index: number,
      ) => {
        const fingerprint = [
          accountIban ?? '',
          line.accountServicerRef ?? '',
          index,
          line.direction,
          line.amountCents,
          bookingDate?.toISOString().slice(0, 10) ?? '',
          line.endToEndId ?? '',
          (line.remittance ?? '').slice(0, 80),
          line.counterpartyIban ?? '',
        ].join('|');
        // Two genuinely identical entries in one file get distinct keys.
        const occurrence = seen.get(fingerprint) ?? 0;
        seen.set(fingerprint, occurrence + 1);
        result.lines.push({
          ...line,
          accountIban,
          currency,
          bookingDate,
          valueDate,
          uniqueKey: createHash('sha256').update(`${fingerprint}|${occurrence}`).digest('hex'),
        });
      };

      if (details.length === 0) {
        const isReturn = reversalFlag || (subFamily != null && RETURN_SUBFAMILIES.has(subFamily));
        push(
          {
            direction: entryDirection,
            amountCents: entryCents,
            counterpartyName: null,
            counterpartyIban: null,
            endToEndId: null,
            batchRef: entryBatchRef,
            remittance: entryInfo,
            isReturn,
            returnReason: null,
            accountServicerRef: entryRef,
          },
          0,
        );
        continue;
      }

      details.forEach((tx, index) => {
        const refs = asNode(tx.Refs);
        const returnInfo = asNode(tx.RtrInf);
        const txSubFamily = text(pick(tx, 'BkTxCd', 'Domn', 'Fmly', 'SubFmlyCd')) ?? subFamily;
        const isReturn =
          reversalFlag ||
          !!returnInfo ||
          (txSubFamily != null && RETURN_SUBFAMILIES.has(txSubFamily));
        const txAmountText = text(tx.Amt) ?? text(pick(tx, 'AmtDtls', 'TxAmt', 'Amt'));
        const amountCents = txAmountText
          ? parseCents(txAmountText)
          : details.length === 1
            ? entryCents
            : 0;
        const direction =
          text(tx.CdtDbtInd) === 'DBIT'
            ? 'DEBIT'
            : text(tx.CdtDbtInd) === 'CRDT'
              ? 'CREDIT'
              : entryDirection;
        const { name, iban } = partyOf(tx, direction, isReturn);

        const rmt = asNode(tx.RmtInf);
        const unstructured = ((rmt?.Ustrd as unknown[] | undefined) ?? [])
          .map(text)
          .filter(Boolean);
        const structured = text(pick(rmt, 'Strd', 'CdtrRefInf', 'Ref'));
        const additional = ((tx.AddtlTxInf as unknown[] | undefined) ?? [])
          .map(text)
          .filter(Boolean);
        const remittance =
          [...unstructured, ...(structured ? [structured] : [])].join(' ') ||
          additional.join(' ') ||
          entryInfo;

        const e2e = text(refs?.EndToEndId);
        push(
          {
            direction,
            amountCents,
            counterpartyName: name,
            counterpartyIban: iban,
            endToEndId: e2e && e2e !== 'NOTPROVIDED' ? e2e : null,
            batchRef: text(refs?.PmtInfId) ?? entryBatchRef,
            remittance: remittance || null,
            isReturn,
            returnReason:
              text(pick(returnInfo, 'Rsn', 'Cd')) ??
              text(pick(returnInfo, 'Rsn', 'Prtry')) ??
              text(pick(returnInfo, 'AddtlInf')),
            accountServicerRef: text(refs?.AcctSvcrRef) ?? entryRef,
          },
          index,
        );
      });
    }
  }
  return result;
}
