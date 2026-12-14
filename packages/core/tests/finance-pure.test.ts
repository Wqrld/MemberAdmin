import { isValidCreditorId } from '@memberadmin/contracts';
import { XMLParser } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import { CamtParseError, parseCamt053 } from '../src/finance/camt053';
import { computeDuesAmount, parsePeriod } from '../src/finance/dues-period';
import { PAIN008_VERSION, buildPain008, pmtInfId } from '../src/finance/pain008';
import { formatCents, parseCents, sepaId, sepaText } from '../src/finance/sepa-text';
import { ageBucket } from '../src/services/debtors-service';
import { extractInvoiceNumbers } from '../src/services/bank-service';
import { readFileSync } from 'node:fs';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe('creditor id', () => {
  it('accepts valid identifiers and rejects bad checksums and formats', () => {
    expect(isValidCreditorId('DE98ZZZ09999999999')).toBe(true);
    expect(isValidCreditorId('NL69ZZZ123456780000')).toBe(true);
    expect(isValidCreditorId('NL69 ZZZ 123456780000')).toBe(true);
    expect(isValidCreditorId('NL70ZZZ123456780000')).toBe(false);
    expect(isValidCreditorId('NL69ZZZ1234')).toBe(false);
    expect(isValidCreditorId('hello')).toBe(false);
  });
});

describe('dues periods and amounts', () => {
  it('parses period keys', () => {
    expect(parsePeriod('2026')).toMatchObject({ kind: 'YEARLY', months: 12 });
    expect(parsePeriod('2026-S2')!.start).toEqual(day('2026-07-01'));
    expect(parsePeriod('2026-Q4')!.end).toEqual(day('2026-12-31'));
    expect(parsePeriod('2026-02')!.end).toEqual(day('2026-02-28'));
    expect(parsePeriod('nonsense')).toBeNull();
  });

  const rule = {
    amountCents: 12_000,
    proRata: false,
    ageDiscounts: [
      { maxAge: 17, amountCents: 6_000 },
      { maxAge: 25, amountCents: 9_000 },
    ],
    ageReferenceDate: '09-01',
  };
  const year = parsePeriod('2026')!;

  it('applies the lowest matching age bracket on the reference date', () => {
    // 17 on 1 September 2026 -> youth rate; 18 -> student rate; 30 -> full.
    expect(computeDuesAmount(rule, year, { dateOfBirth: day('2009-09-01') }).amountCents).toBe(
      6_000,
    );
    expect(computeDuesAmount(rule, year, { dateOfBirth: day('2008-09-02') }).amountCents).toBe(
      6_000,
    );
    expect(computeDuesAmount(rule, year, { dateOfBirth: day('2008-09-01') }).amountCents).toBe(
      9_000,
    );
    expect(computeDuesAmount(rule, year, { dateOfBirth: day('1990-01-01') }).amountCents).toBe(
      12_000,
    );
    expect(computeDuesAmount(rule, year, { dateOfBirth: null }).amountCents).toBe(12_000);
  });

  it('is not pro-rata unless asked, and counts the start month in full', () => {
    const start = day('2026-04-15');
    expect(
      computeDuesAmount(rule, year, { dateOfBirth: null, membershipStartsAt: start }).amountCents,
    ).toBe(12_000);
    const prorated = computeDuesAmount({ ...rule, proRata: true }, year, {
      dateOfBirth: null,
      membershipStartsAt: start,
    });
    expect(prorated.amountCents).toBe(9_000); // April..December = 9 of 12 months
    expect(prorated.discount).toBe('pro_rata');
  });
});

describe('sepa text', () => {
  it('transliterates and truncates', () => {
    expect(sepaText('Café Zoë & Zn.', 70)).toBe('Cafe Zoe + Zn.');
    expect(sepaText('x'.repeat(200), 140)).toHaveLength(140);
    expect(sepaId('/2026//0001/')).toBe('2026/0001');
    expect(formatCents(12_505)).toBe('125.05');
    expect(parseCents('125.5')).toBe(12_550);
    expect(parseCents('0.07')).toBe(7);
  });
});

describe('pain.008 builder', () => {
  const xml = buildPain008({
    messageId: 'COL-2026-0001',
    createdAt: new Date('2026-11-02T10:00:00Z'),
    requestedCollectionDate: day('2026-11-09'),
    currency: 'EUR',
    creditor: {
      name: 'Vereniging Één',
      creditorId: 'NL69ZZZ123456780000',
      iban: 'NL91ABNA0417164300',
      bic: 'ABNANL2A',
    },
    groups: [
      {
        sequence: 'FRST',
        items: [
          {
            endToEndId: '2026-0001',
            amountCents: 12_500,
            mandateReference: 'M-1',
            mandateSignedAt: day('2026-10-01'),
            debtorName: 'A. Jansen',
            debtorIban: 'NL02ABNA0123456789',
            remittance: 'Contributie 2026',
          },
          {
            endToEndId: '2026-0002',
            amountCents: 7_550,
            mandateReference: 'M-2',
            mandateSignedAt: day('2026-10-02'),
            debtorName: 'B. de Vries',
            debtorIban: 'NL39RABO0300065264',
            debtorBic: 'RABONL2U',
            remittance: 'Contributie 2026',
          },
        ],
      },
      {
        sequence: 'RCUR',
        items: [
          {
            endToEndId: '2026-0003',
            amountCents: 100,
            mandateReference: 'M-3',
            mandateSignedAt: day('2025-01-01'),
            debtorName: 'C',
            debtorIban: 'NL91ABNA0417164300',
            remittance: 'x',
          },
        ],
      },
      { sequence: 'FRST', items: [] },
    ],
  });
  const doc = new XMLParser({
    removeNSPrefix: true,
    ignoreAttributes: false,
    parseTagValue: false,
    isArray: (n) => n === 'PmtInf' || n === 'DrctDbtTxInf',
  }).parse(xml);
  const init = doc.Document.CstmrDrctDbtInitn;

  it('uses the pain.008.001.02 namespace', () => {
    expect(PAIN008_VERSION).toBe('pain.008.001.02');
    expect(xml).toContain('urn:iso:std:iso:20022:tech:xsd:pain.008.001.02');
  });

  it('has correct group header and control sums', () => {
    expect(init.GrpHdr.MsgId).toBe('COL-2026-0001');
    expect(init.GrpHdr.NbOfTxs).toBe('3');
    expect(init.GrpHdr.CtrlSum).toBe('201.50');
    expect(init.GrpHdr.InitgPty.Nm).toBe('Vereniging Een');
  });

  it('writes one PmtInf per sequence type, FRST before RCUR, skipping empty groups', () => {
    const infos = init.PmtInf as Array<Record<string, any>>;
    expect(infos).toHaveLength(2);
    expect(infos.map((p) => p.PmtTpInf.SeqTp)).toEqual(['FRST', 'RCUR']);
    expect(infos[0]!.PmtInfId).toBe(pmtInfId('COL-2026-0001', 'FRST'));
    expect(infos[0]!.NbOfTxs).toBe('2');
    expect(infos[0]!.CtrlSum).toBe('200.50');
    expect(infos[1]!.CtrlSum).toBe('1.00');
    expect(infos[0]!.PmtTpInf.LclInstrm.Cd).toBe('CORE');
    expect(infos[0]!.ReqdColltnDt).toBe('2026-11-09');
    expect(infos[0]!.CdtrSchmeId.Id.PrvtId.Othr.Id).toBe('NL69ZZZ123456780000');
    expect(infos[0]!.CdtrAcct.Id.IBAN).toBe('NL91ABNA0417164300');
  });

  it('writes mandate data, amounts and agents per transaction', () => {
    const tx = (init.PmtInf as any[])[0].DrctDbtTxInf as Array<Record<string, any>>;
    expect(tx[0]!.PmtId.EndToEndId).toBe('2026-0001');
    expect(tx[0]!.InstdAmt['#text']).toBe('125.00');
    expect(tx[0]!.InstdAmt['@_Ccy']).toBe('EUR');
    expect(tx[0]!.DrctDbtTx.MndtRltdInf).toEqual({ MndtId: 'M-1', DtOfSgntr: '2026-10-01' });
    expect(tx[0]!.DbtrAgt.FinInstnId.Othr.Id).toBe('NOTPROVIDED');
    expect(tx[1]!.DbtrAgt.FinInstnId.BIC).toBe('RABONL2U');
  });
});

describe('camt.053 parser', () => {
  const fixture = (name: string) =>
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
  const sample = fixture('camt053-sample.xml')
    .replace('{{ACCOUNT_IBAN}}', 'NL91ABNA0417164300')
    .replace('{{E2E_DD1}}', '2026-0001')
    .replace('{{E2E_DD2}}', '2026-0002')
    .replace('{{NUM_TRANSFER}}', '2026-0003')
    .replace('{{KNOWN_IBAN}}', 'NL86INGB0002445588')
    .replace('{{BATCH_TOTAL}}', '200.00')
    .replace('{{PMTINF_ID}}', 'COL-2026-0001-FRST')
    .replace('{{BATCH_COUNT}}', '2');

  it('parses entries, directions, references and parties', () => {
    const parsed = parseCamt053(sample);
    expect(parsed.accountIban).toBe('NL91ABNA0417164300');
    expect(parsed.statementRef).toBe('20261110-001');
    expect(parsed.lines).toHaveLength(7);
    const [dd, , transfer, , , outgoing, batch] = parsed.lines;
    expect(dd).toMatchObject({
      direction: 'CREDIT',
      amountCents: 12_500,
      endToEndId: '2026-0001',
      counterpartyName: 'S. Jansen',
      counterpartyIban: 'NL91ABNA0417164300',
    });
    expect(dd!.bookingDate).toEqual(day('2026-11-09'));
    expect(transfer).toMatchObject({
      endToEndId: null,
      remittance: 'Contributie 2026-0003 bedankt',
    });
    expect(outgoing).toMatchObject({
      direction: 'DEBIT',
      amountCents: 1_995,
      counterpartyName: 'Webhoster',
    });
    expect(batch).toMatchObject({
      batchRef: 'COL-2026-0001-FRST',
      amountCents: 20_000,
      endToEndId: null,
    });
  });

  it('gives identical, distinct keys per entry and stable keys across parses', () => {
    const a = parseCamt053(sample).lines.map((l) => l.uniqueKey);
    const b = parseCamt053(sample).lines.map((l) => l.uniqueKey);
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(a.length);
  });

  it('flags returns (R-transactions) with their reason', () => {
    const parsed = parseCamt053(
      fixture('camt053-return.xml')
        .replace('{{ACCOUNT_IBAN}}', 'NL91ABNA0417164300')
        .replace(/{{E2E}}/g, '2026-0001')
        .replace('{{AMOUNT}}', '125.00'),
    );
    expect(parsed.lines[0]).toMatchObject({
      isReturn: true,
      returnReason: 'MS03',
      endToEndId: '2026-0001',
      direction: 'DEBIT',
      amountCents: 12_500,
    });
  });

  it('rejects things that are not CAMT.053', () => {
    expect(() => parseCamt053('<html>')).toThrow(CamtParseError);
    expect(() => parseCamt053('<Document><Other/></Document>')).toThrow(CamtParseError);
  });
});

describe('debtor ageing buckets', () => {
  const now = new Date('2026-11-02T12:00:00Z');
  const due = (offsetDays: number) => new Date(now.getTime() - offsetDays * 86_400_000);
  it('classifies by days overdue', () => {
    expect(ageBucket(due(-5), now)).toBe('not_due');
    expect(ageBucket(due(0), now)).toBe('d0_30');
    expect(ageBucket(due(30.5), now)).toBe('d0_30');
    expect(ageBucket(due(31), now)).toBe('d31_60');
    expect(ageBucket(due(60), now)).toBe('d31_60');
    expect(ageBucket(due(61), now)).toBe('d61_90');
    expect(ageBucket(due(90), now)).toBe('d61_90');
    expect(ageBucket(due(91), now)).toBe('d90_plus');
    expect(ageBucket(due(400), now)).toBe('d90_plus');
  });
});

describe('invoice numbers in remittance info', () => {
  it('extracts each distinct number', () => {
    expect(extractInvoiceNumbers('Contributie 2026-0042 en 2026-0043, 2026-0042', null)).toEqual([
      '2026-0042',
      '2026-0043',
    ]);
    expect(extractInvoiceNumbers('Ref 12345', 'x')).toEqual([]);
  });
});

describe('camt.053 parser: Dutch bank structure', () => {
  const parsed = parseCamt053(
    readFileSync(new URL('./fixtures/camt053-nl-banks.xml', import.meta.url), 'utf8'),
  );

  it('reads both statements, the account and the overall period', () => {
    expect(parsed.accountIban).toBe('NL91ABNA0417164300');
    expect(parsed.statementRef).toBe('NL91ABNA0417164300.20261109.1');
    expect(parsed.fromDate).toEqual(day('2026-11-09'));
    expect(parsed.toDate).toEqual(day('2026-11-10'));
    expect(parsed.lines).toHaveLength(5);
  });

  it('treats an SDD batch booking without TxDtls as a batch credit', () => {
    expect(parsed.lines[0]).toMatchObject({
      direction: 'CREDIT',
      amountCents: 20_000,
      batchRef: 'COL-2026-0007-RCUR',
      endToEndId: null,
      isReturn: false,
      accountServicerRef: '20261109000112',
    });
    expect(parsed.lines[0]!.remittance).toContain('Contributie 2026');
  });

  it('handles iDEAL/credit transfers, structured references and NOTPROVIDED', () => {
    expect(parsed.lines[1]).toMatchObject({
      endToEndId: '0050001234567890',
      counterpartyName: 'J.P. van der Berg-Müller',
      counterpartyIban: 'NL86INGB0002445588',
      remittance: 'RF18 5390 0754 7034',
      amountCents: 9_800,
    });
    expect(parsed.lines[2]).toMatchObject({
      endToEndId: null,
      remittance: 'Factuur 2026-0105 borrel 12 nov',
      valueDate: day('2026-11-10'),
    });
  });

  it('parses charges as debits and flags the reversed unpaid debit with its reason', () => {
    expect(parsed.lines[3]).toMatchObject({
      direction: 'DEBIT',
      amountCents: 9_900,
      isReturn: false,
      remittance: 'Kosten zakelijk pakket november',
    });
    expect(parsed.lines[4]).toMatchObject({
      isReturn: true,
      endToEndId: '2026-0003',
      returnReason: 'AM04',
      amountCents: 10_000,
      counterpartyIban: 'NL91ABNA0417164300',
    });
  });

  it('has unique stable keys', () => {
    expect(new Set(parsed.lines.map((l) => l.uniqueKey)).size).toBe(5);
  });
});
