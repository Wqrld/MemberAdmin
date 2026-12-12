import {
  formatCents,
  isoDate,
  sepaAgent,
  sepaBic,
  sepaIban,
  sepaId,
  sepaText,
  xmlEscape,
} from './sepa-text';

/**
 * SEPA credit transfer initiation, used to pay out expense claims. pain.001.001.03 is the
 * version every Dutch bank accepts (the 001.09 profile is not yet universal), so the version
 * is one constant, as for pain.008.
 *
 * One batch is one `PmtInf` with batch booking: the bank debits the association once for the
 * whole file, referring to the `PmtInfId` (or the `MsgId`), which is what bank reconciliation
 * matches a batch-level debit on. Each transfer carries its own `EndToEndId`, which the bank
 * reports back on per-transaction debits and on returns.
 */
export const PAIN001_VERSION = 'pain.001.001.03';
export const PAIN001_NAMESPACE = `urn:iso:std:iso:20022:tech:xsd:${PAIN001_VERSION}`;

export interface Pain001Item {
  endToEndId: string;
  amountCents: number;
  creditorName: string;
  creditorIban: string;
  creditorBic?: string | null;
  remittance: string;
}

export interface Pain001Input {
  messageId: string;
  createdAt: Date;
  requestedExecutionDate: Date;
  currency: string;
  debtor: { name: string; iban: string; bic?: string | null };
  items: Pain001Item[];
}

const sum = (items: Pain001Item[]) => items.reduce((total, item) => total + item.amountCents, 0);
const iban = (value: string) => sepaIban(value, 'credit transfer batch');

/** `PmtInfId` of the (single) payment information block of a payout batch. */
export function payoutPmtInfId(messageId: string): string {
  return sepaId(`${sepaId(messageId, 30)}-TRF`);
}

/** The creditor agent is optional in pain.001.001.03: only written for a well-formed BIC. */
function creditorAgentXml(bic: string | null | undefined): string {
  const normalised = sepaBic(bic);
  return normalised
    ? `\n        <CdtrAgt><FinInstnId><BIC>${normalised}</BIC></FinInstnId></CdtrAgt>`
    : '';
}

/** `Max140Text` has minLength 1, so an empty remittance means no `RmtInf` at all. */
function remittanceXml(value: string): string {
  const text = sepaText(value, 140);
  return text ? `\n        <RmtInf><Ustrd>${xmlEscape(text)}</Ustrd></RmtInf>` : '';
}

export function buildPain001(input: Pain001Input): string {
  if (input.currency !== 'EUR') throw new Error('SEPA credit transfer batches are EUR only');
  if (input.items.length === 0)
    throw new Error('A credit transfer batch needs at least one transfer');
  for (const item of input.items) {
    if (
      !Number.isInteger(item.amountCents) ||
      item.amountCents < 1 ||
      item.amountCents > 99_999_999_999
    ) {
      throw new Error(
        `Credit transfer amount out of range (0.01 - 999999999.99): ${item.amountCents}`,
      );
    }
  }
  const debtorName = sepaText(input.debtor.name, 70) || 'NOTPROVIDED';
  const creationTime = input.createdAt.toISOString().slice(0, 19);
  const total = formatCents(sum(input.items));
  const ccy = 'EUR';

  const transactions = input.items
    .map(
      (item) => `
      <CdtTrfTxInf>
        <PmtId><EndToEndId>${xmlEscape(sepaId(item.endToEndId))}</EndToEndId></PmtId>
        <Amt><InstdAmt Ccy="${ccy}">${formatCents(item.amountCents)}</InstdAmt></Amt>${creditorAgentXml(item.creditorBic)}
        <Cdtr><Nm>${xmlEscape(sepaText(item.creditorName, 70) || 'NOTPROVIDED')}</Nm></Cdtr>
        <CdtrAcct><Id><IBAN>${iban(item.creditorIban)}</IBAN></Id></CdtrAcct>${remittanceXml(item.remittance)}
      </CdtTrfTxInf>`,
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="${PAIN001_NAMESPACE}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>${xmlEscape(sepaId(input.messageId))}</MsgId>
      <CreDtTm>${creationTime}</CreDtTm>
      <NbOfTxs>${input.items.length}</NbOfTxs>
      <CtrlSum>${total}</CtrlSum>
      <InitgPty><Nm>${xmlEscape(debtorName)}</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>${xmlEscape(payoutPmtInfId(input.messageId))}</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <BtchBookg>true</BtchBookg>
      <NbOfTxs>${input.items.length}</NbOfTxs>
      <CtrlSum>${total}</CtrlSum>
      <PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl></PmtTpInf>
      <ReqdExctnDt>${isoDate(input.requestedExecutionDate)}</ReqdExctnDt>
      <Dbtr><Nm>${xmlEscape(debtorName)}</Nm></Dbtr>
      <DbtrAcct><Id><IBAN>${iban(input.debtor.iban)}</IBAN></Id></DbtrAcct>
      <DbtrAgt>${sepaAgent(input.debtor.bic)}</DbtrAgt>
      <ChrgBr>SLEV</ChrgBr>${transactions}
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>
`;
}
