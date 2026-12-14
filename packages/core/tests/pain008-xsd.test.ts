import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import {
  buildPain008,
  pmtInfId,
  type Pain008Input,
  type Pain008Item,
} from '../src/finance/pain008';

/**
 * Validates generated SEPA direct debit files against the official ISO 20022 pain.008.001.02 XSD
 * (src/finance/xsd, see README there) with xmllint, plus the EPC SEPA Core / Betaalvereniging rules
 * the XSD does not express (character set, lengths, constants, sums, identifier shape).
 */
const XSD = new URL('../src/finance/xsd/pain.008.001.02.xsd', import.meta.url).pathname;
const hasXmllint = spawnSync('xmllint', ['--version']).status !== null;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

function xsdErrors(xml: string): string | null {
  const dir = mkdtempSync(join(tmpdir(), 'pain008-'));
  try {
    const file = join(dir, 'batch.xml');
    writeFileSync(file, xml);
    const result = spawnSync('xmllint', ['--noout', '--schema', XSD, file], { encoding: 'utf8' });
    return result.status === 0 ? null : result.stderr;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const SEPA_CHARS = /^[A-Za-z0-9/\-?:().,'+ ]*$/;
const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  parseTagValue: false,
  isArray: (n) => n === 'PmtInf' || n === 'DrctDbtTxInf',
});

/** EPC rules beyond the XSD. Returns violations (empty = conforming). */
function epcViolations(xml: string): string[] {
  const out: string[] = [];
  const init = parser.parse(xml).Document.CstmrDrctDbtInitn;
  const text = (label: string, value: unknown, max: number, set = true) => {
    const v = String(value);
    if (v.length < 1 || v.length > max) out.push(`${label} length ${v.length} (max ${max})`);
    if (set && !SEPA_CHARS.test(v)) out.push(`${label} has characters outside the SEPA set: ${v}`);
  };
  const id = (label: string, value: unknown) => {
    text(label, value, 35);
    if (/^\/|\/$|\/\//.test(String(value)))
      out.push(`${label} starts/ends with or contains double '/': ${value}`);
  };
  const cents = (value: string) => Math.round(Number(value) * 100);

  id('MsgId', init.GrpHdr.MsgId);
  text('InitgPty/Nm', init.GrpHdr.InitgPty.Nm, 70);
  const infos = init.PmtInf as Array<Record<string, any>>;
  const pmtIds = new Set<string>();
  let fileCount = 0;
  let fileSum = 0;
  for (const info of infos) {
    id('PmtInfId', info.PmtInfId);
    if (pmtIds.has(info.PmtInfId)) out.push(`duplicate PmtInfId ${info.PmtInfId}`);
    pmtIds.add(info.PmtInfId);
    if (info.PmtMtd !== 'DD') out.push('PmtMtd must be DD');
    if (info.PmtTpInf.SvcLvl.Cd !== 'SEPA') out.push('SvcLvl must be SEPA');
    if (info.PmtTpInf.LclInstrm.Cd !== 'CORE') out.push('LclInstrm must be CORE');
    if (!['FRST', 'RCUR', 'OOFF', 'FNAL'].includes(info.PmtTpInf.SeqTp))
      out.push(`bad SeqTp ${info.PmtTpInf.SeqTp}`);
    if (info.ChrgBr !== 'SLEV') out.push('ChrgBr must be SLEV');
    if (info.CdtrSchmeId.Id.PrvtId.Othr.SchmeNm.Prtry !== 'SEPA')
      out.push('CdtrSchmeId SchmeNm/Prtry must be SEPA');
    if (!/^[A-Z]{2}\d{2}ZZZ[A-Za-z0-9]{1,28}$/.test(info.CdtrSchmeId.Id.PrvtId.Othr.Id))
      out.push('creditor id shape');
    text('Cdtr/Nm', info.Cdtr.Nm, 70);
    const txs = info.DrctDbtTxInf as Array<Record<string, any>>;
    if (Number(info.NbOfTxs) !== txs.length)
      out.push(`PmtInf NbOfTxs ${info.NbOfTxs} != ${txs.length}`);
    let sum = 0;
    for (const tx of txs) {
      id('EndToEndId', tx.PmtId.EndToEndId);
      id('MndtId', tx.DrctDbtTx.MndtRltdInf.MndtId);
      text('Dbtr/Nm', tx.Dbtr.Nm, 70);
      if (tx.InstdAmt['@_Ccy'] !== 'EUR') out.push('Ccy must be EUR');
      const amount = tx.InstdAmt['#text'] as string;
      if (!/^\d{1,9}\.\d{2}$/.test(amount) || cents(amount) < 1) out.push(`amount shape ${amount}`);
      if (tx.RmtInf) text('Ustrd', tx.RmtInf.Ustrd, 140);
      const agent = tx.DbtrAgt.FinInstnId;
      if (agent.BIC === undefined && agent.Othr?.Id !== 'NOTPROVIDED')
        out.push('DbtrAgt needs BIC or Othr NOTPROVIDED');
      sum += cents(amount);
    }
    if (cents(info.CtrlSum) !== sum) out.push(`PmtInf CtrlSum ${info.CtrlSum} != ${sum / 100}`);
    fileCount += txs.length;
    fileSum += sum;
  }
  if (Number(init.GrpHdr.NbOfTxs) !== fileCount) out.push('GrpHdr NbOfTxs mismatch');
  if (cents(init.GrpHdr.CtrlSum) !== fileSum) out.push('GrpHdr CtrlSum mismatch');
  return out;
}

const item = (n: number, over: Partial<Pain008Item> = {}): Pain008Item => ({
  endToEndId: `2026-${String(n).padStart(4, '0')}`,
  amountCents: 1_250 + n,
  mandateReference: `M-${n}`,
  mandateSignedAt: day('2025-09-01'),
  debtorName: `Lid ${n}`,
  debtorIban: 'NL02ABNA0123456789',
  remittance: 'Contributie 2026',
  ...over,
});

const base = (groups: Pain008Input['groups'], over: Partial<Pain008Input> = {}): Pain008Input => ({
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
  groups,
  ...over,
});

describe.skipIf(!hasXmllint)('pain.008.001.02 against the official XSD and EPC rules', () => {
  const check = (input: Pain008Input) => {
    const xml = buildPain008(input);
    expect(xsdErrors(xml)).toBeNull();
    expect(epcViolations(xml)).toEqual([]);
    return xml;
  };

  it('accepts a FRST + RCUR mix with cents amounts', () => {
    check(
      base([
        {
          sequence: 'FRST',
          items: [item(1), item(2, { amountCents: 1 }), item(3, { amountCents: 99_999_999_999 })],
        },
        {
          sequence: 'RCUR',
          items: [
            item(4, { debtorBic: 'rabonl2u', debtorIban: 'nl39 rabo 0300 0652 64' }),
            item(5, { amountCents: 10_000 }),
          ],
        },
      ]),
    );
  });

  it('cleans accents, ampersands, symbols and over-long strings', () => {
    const nasty = item(1, {
      debtorName: `Zoë & Jörgen "Ørsted-Łukasz" <b>${'x'.repeat(100)}`,
      remittance: `Contributie é€ & <script>/*${'y '.repeat(120)}`,
      endToEndId: `//2026/${'z'.repeat(80)}//`,
      mandateReference: `ÉÉ ${'m'.repeat(60)}`,
    });
    const xml = check(
      base([{ sequence: 'RCUR', items: [nasty] }], {
        messageId: `Batch é&${'q'.repeat(60)}`,
        creditor: {
          name: `Studenten & Sport Vereniging «Één» ${'n'.repeat(90)}`,
          creditorId: 'NL69ZZZ123456780000',
          iban: 'NL91ABNA0417164300',
        },
      }),
    );
    // Only ASCII left (the SEPA character set is a subset of it).
    expect([...xml].every((c) => c.charCodeAt(0) < 0x80)).toBe(true);
    expect(xml).not.toContain('<b>');
  });

  it('omits RmtInf when the remittance is empty after cleaning, and uses NOTPROVIDED without BIC', () => {
    const xml = check(
      base([{ sequence: 'FRST', items: [item(1, { remittance: '€€€' })] }], {
        creditor: {
          name: 'A',
          creditorId: 'NL69ZZZ123456780000',
          iban: 'NL91ABNA0417164300',
          bic: null,
        },
      }),
    );
    expect(xml).not.toContain('<RmtInf>');
    expect(xml).toContain('<Othr><Id>NOTPROVIDED</Id></Othr>');
  });

  it('drops an invalid BIC instead of emitting a schema violation', () => {
    const xml = check(base([{ sequence: 'FRST', items: [item(1, { debtorBic: 'NOPE' })] }]));
    expect(xml).not.toContain('NOPE');
  });

  it('keeps FRST and RCUR PmtInfId distinct even for a long message id', () => {
    const messageId = 'A'.repeat(50);
    expect(pmtInfId(messageId, 'FRST')).not.toBe(pmtInfId(messageId, 'RCUR'));
    expect(pmtInfId(messageId, 'RCUR')).toHaveLength(35);
    check(
      base(
        [
          { sequence: 'FRST', items: [item(1)] },
          { sequence: 'RCUR', items: [item(2)] },
        ],
        { messageId },
      ),
    );
  });

  it('writes mandate amendments (AmdmntInd) in schema order', () => {
    const xml = check(
      base([
        {
          sequence: 'RCUR',
          items: [
            item(1, { amendment: { debtorIbanChanged: true } }),
            item(2, {
              amendment: {
                originalMandateId: 'OLD-2',
                originalCreditorId: 'NL69ZZZ123456780000',
                originalCreditorName: 'Oude Naam & Co',
              },
            }),
            item(3),
          ],
        },
      ]),
    );
    expect(xml.match(/<AmdmntInd>true<\/AmdmntInd>/g)).toHaveLength(2);
    expect(xml).toContain('<OrgnlDbtrAcct><Id><Othr><Id>SMNDA</Id></Othr></Id></OrgnlDbtrAcct>');
  });

  it('supports a single group and a large batch', () => {
    check(
      base([
        {
          sequence: 'RCUR',
          items: Array.from({ length: 500 }, (_, i) =>
            item(i + 1, { amountCents: 100 + ((i * 37) % 9_999) }),
          ),
        },
      ]),
    );
  });

  it('the validator itself rejects a broken file (guards against a vacuous pass)', () => {
    const broken = buildPain008(base([{ sequence: 'FRST', items: [item(1)] }])).replace(
      '<SeqTp>FRST</SeqTp>',
      '<SeqTp>XXXX</SeqTp>',
    );
    expect(xsdErrors(broken)).toContain('SeqTp');
    const wrongSum = buildPain008(base([{ sequence: 'FRST', items: [item(1)] }])).replace(
      /<CtrlSum>[^<]+<\/CtrlSum>/,
      '<CtrlSum>9.99</CtrlSum>',
    );
    expect(epcViolations(wrongSum).join()).toContain('CtrlSum');
  });
});

describe('pain.008 input guards', () => {
  it('refuses non-EUR, non-positive amounts, bad IBANs and duplicate sequence groups', () => {
    expect(() =>
      buildPain008(base([{ sequence: 'FRST', items: [item(1)] }], { currency: 'USD' })),
    ).toThrow(/EUR/);
    expect(() =>
      buildPain008(base([{ sequence: 'FRST', items: [item(1, { amountCents: 0 })] }])),
    ).toThrow(/amount/i);
    expect(() =>
      buildPain008(base([{ sequence: 'FRST', items: [item(1, { amountCents: -5 })] }])),
    ).toThrow(/amount/i);
    expect(() =>
      buildPain008(base([{ sequence: 'FRST', items: [item(1, { debtorIban: 'x' })] }])),
    ).toThrow(/IBAN/);
    expect(() =>
      buildPain008(
        base([
          { sequence: 'FRST', items: [item(1)] },
          { sequence: 'FRST', items: [item(2)] },
        ]),
      ),
    ).toThrow(/Duplicate/);
  });
});
