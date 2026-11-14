import { formatCents, isoDate, sepaId, sepaText, xmlEscape } from './sepa-text';

/**
 * SEPA Core direct debit initiation. Dutch banks accept pain.008.001.02
 * broadly (the 001.08 profile is not yet universal), so the version is one
 * constant. Switching version means changing the namespace and this builder.
 */
export const PAIN008_VERSION = 'pain.008.001.02';
export const PAIN008_NAMESPACE = `urn:iso:std:iso:20022:tech:xsd:${PAIN008_VERSION}`;

export interface Pain008Item {
  endToEndId: string;
  amountCents: number;
  mandateReference: string;
  mandateSignedAt: Date;
  debtorName: string;
  debtorIban: string;
  debtorBic?: string | null;
  remittance: string;
  /**
   * Mandate amendment since the previous collection (EPC `AmdmntInd`). Omit for an unchanged
   * mandate. Only the elements Dutch banks require are supported.
   */
  amendment?: {
    /** The debtor changed IBAN (same bank or other bank): `OrgnlDbtrAcct` = SMNDA. */
    debtorIbanChanged?: boolean;
    originalMandateId?: string;
    originalCreditorId?: string;
    originalCreditorName?: string;
  };
}

export interface Pain008Group {
  sequence: 'FRST' | 'RCUR';
  items: Pain008Item[];
}

export interface Pain008Input {
  messageId: string;
  createdAt: Date;
  requestedCollectionDate: Date;
  currency: string;
  creditor: { name: string; creditorId: string; iban: string; bic?: string | null };
  groups: Pain008Group[];
}

const sum = (items: Pain008Item[]) => items.reduce((total, item) => total + item.amountCents, 0);

const BIC_PATTERN = /^[A-Z]{6}[A-Z2-9][A-NP-Z0-9]([A-Z0-9]{3})?$/;
const IBAN_PATTERN = /^[A-Z]{2}[0-9]{2}[a-zA-Z0-9]{1,30}$/;

/** IBAN-only (no BIC) is allowed since the IBAN-only rule: `NOTPROVIDED` in `Othr/Id`. */
function agent(bic: string | null | undefined): string {
  const normalised = bic?.replace(/\s+/g, '').toUpperCase();
  return normalised && BIC_PATTERN.test(normalised)
    ? `<FinInstnId><BIC>${normalised}</BIC></FinInstnId>`
    : '<FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId>';
}

function iban(value: string): string {
  const normalised = value.replace(/\s+/g, '').toUpperCase();
  if (!IBAN_PATTERN.test(normalised)) throw new Error(`Invalid IBAN in direct debit batch: ${value}`);
  return normalised;
}

function amendmentXml(item: Pain008Item): string {
  const a = item.amendment;
  if (!a) return '';
  const details: string[] = [];
  if (a.originalMandateId) details.push(`<OrgnlMndtId>${xmlEscape(sepaId(a.originalMandateId))}</OrgnlMndtId>`);
  if (a.originalCreditorId) {
    const name = a.originalCreditorName ? `<Nm>${xmlEscape(sepaText(a.originalCreditorName, 70))}</Nm>` : '';
    details.push(
      `<OrgnlCdtrSchmeId>${name}<Id><PrvtId><Othr><Id>${xmlEscape(sepaId(a.originalCreditorId))}</Id><SchmeNm><Prtry>SEPA</Prtry></SchmeNm></Othr></PrvtId></Id></OrgnlCdtrSchmeId>`,
    );
  }
  if (a.debtorIbanChanged) {
    details.push('<OrgnlDbtrAcct><Id><Othr><Id>SMNDA</Id></Othr></Id></OrgnlDbtrAcct>');
  }
  return `<AmdmntInd>true</AmdmntInd>${details.length ? `<AmdmntInfDtls>${details.join('')}</AmdmntInfDtls>` : ''}`;
}

/** `PmtInfId` of a group inside a batch: stable, so bank statements can refer back to it. */
export function pmtInfId(messageId: string, sequence: 'FRST' | 'RCUR'): string {
  // Reserve room for the suffix so FRST and RCUR never collapse to the same 35-char id.
  return sepaId(`${sepaId(messageId, 30)}-${sequence}`);
}

/** `Max140Text` has minLength 1, so an empty remittance means no `RmtInf` at all. */
function remittanceXml(value: string): string {
  const text = sepaText(value, 140);
  return text ? `        <RmtInf><Ustrd>${xmlEscape(text)}</Ustrd></RmtInf>` : '';
}

export function buildPain008(input: Pain008Input): string {
  if (input.currency !== 'EUR') throw new Error('SEPA direct debit batches are EUR only');
  const groups = input.groups.filter((group) => group.items.length > 0);
  const seenSequences = new Set<string>();
  for (const group of groups) {
    if (seenSequences.has(group.sequence)) throw new Error(`Duplicate ${group.sequence} group in batch`);
    seenSequences.add(group.sequence);
    for (const item of group.items) {
      if (!Number.isInteger(item.amountCents) || item.amountCents < 1 || item.amountCents > 99_999_999_999) {
        throw new Error(`Direct debit amount out of range (0.01 - 999999999.99): ${item.amountCents}`);
      }
    }
  }
  const all = groups.flatMap((group) => group.items);
  const creditorName = sepaText(input.creditor.name, 70);
  const creationTime = input.createdAt.toISOString().slice(0, 19);
  const ccy = 'EUR';

  const paymentInfos = groups
    .map((group) => {
      const transactions = group.items
        .map(
          (item) => `
      <DrctDbtTxInf>
        <PmtId><EndToEndId>${xmlEscape(sepaId(item.endToEndId))}</EndToEndId></PmtId>
        <InstdAmt Ccy="${ccy}">${formatCents(item.amountCents)}</InstdAmt>
        <DrctDbtTx><MndtRltdInf><MndtId>${xmlEscape(sepaId(item.mandateReference))}</MndtId><DtOfSgntr>${isoDate(item.mandateSignedAt)}</DtOfSgntr>${amendmentXml(item)}</MndtRltdInf></DrctDbtTx>
        <DbtrAgt>${agent(item.debtorBic)}</DbtrAgt>
        <Dbtr><Nm>${xmlEscape(sepaText(item.debtorName, 70) || 'NOTPROVIDED')}</Nm></Dbtr>
        <DbtrAcct><Id><IBAN>${iban(item.debtorIban)}</IBAN></Id></DbtrAcct>
${remittanceXml(item.remittance)}
      </DrctDbtTxInf>`,
        )
        .join('');

      return `
    <PmtInf>
      <PmtInfId>${xmlEscape(pmtInfId(input.messageId, group.sequence))}</PmtInfId>
      <PmtMtd>DD</PmtMtd>
      <BtchBookg>true</BtchBookg>
      <NbOfTxs>${group.items.length}</NbOfTxs>
      <CtrlSum>${formatCents(sum(group.items))}</CtrlSum>
      <PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl><LclInstrm><Cd>CORE</Cd></LclInstrm><SeqTp>${group.sequence}</SeqTp></PmtTpInf>
      <ReqdColltnDt>${isoDate(input.requestedCollectionDate)}</ReqdColltnDt>
      <Cdtr><Nm>${xmlEscape(creditorName)}</Nm></Cdtr>
      <CdtrAcct><Id><IBAN>${iban(input.creditor.iban)}</IBAN></Id></CdtrAcct>
      <CdtrAgt>${agent(input.creditor.bic)}</CdtrAgt>
      <ChrgBr>SLEV</ChrgBr>
      <CdtrSchmeId><Id><PrvtId><Othr><Id>${xmlEscape(sepaId(input.creditor.creditorId))}</Id><SchmeNm><Prtry>SEPA</Prtry></SchmeNm></Othr></PrvtId></Id></CdtrSchmeId>${transactions}
    </PmtInf>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="${PAIN008_NAMESPACE}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <CstmrDrctDbtInitn>
    <GrpHdr>
      <MsgId>${xmlEscape(sepaId(input.messageId))}</MsgId>
      <CreDtTm>${creationTime}</CreDtTm>
      <NbOfTxs>${all.length}</NbOfTxs>
      <CtrlSum>${formatCents(sum(all))}</CtrlSum>
      <InitgPty><Nm>${xmlEscape(creditorName)}</Nm></InitgPty>
    </GrpHdr>${paymentInfos}
  </CstmrDrctDbtInitn>
</Document>
`;
}
