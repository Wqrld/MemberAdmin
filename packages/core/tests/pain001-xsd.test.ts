import { describe, expect, it } from 'vitest';
import {
  buildPain001,
  payoutPmtInfId,
  type Pain001Input,
  type Pain001Item,
} from '../src/finance/pain001';
import { assertValidPain001, epcViolations, hasXmllint, pain001XsdErrors } from './helpers/pain001';

/** pain.001 builder against the official XSD and the EPC rules (validators in helpers/pain001.ts). */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

const item = (n: number, over: Partial<Pain001Item> = {}): Pain001Item => ({
  endToEndId: `D2026-${String(n).padStart(4, '0')}-1`,
  amountCents: 1_250 + n,
  creditorName: `Lid ${n}`,
  creditorIban: 'NL02ABNA0123456789',
  remittance: `Declaratie D2026-${String(n).padStart(4, '0')}`,
  ...over,
});

const base = (items: Pain001Item[], over: Partial<Pain001Input> = {}): Pain001Input => ({
  messageId: 'PAY-2026-0001',
  createdAt: new Date('2026-12-02T10:00:00Z'),
  requestedExecutionDate: day('2026-12-09'),
  currency: 'EUR',
  debtor: { name: 'Vereniging Één', iban: 'NL91ABNA0417164300', bic: 'ABNANL2A' },
  items,
  ...over,
});

describe.skipIf(!hasXmllint)('pain.001.001.03 against the official XSD and EPC rules', () => {
  const check = (input: Pain001Input) => {
    const xml = buildPain001(input);
    assertValidPain001(xml);
    return xml;
  };

  it('accepts a batch with cents amounts, with and without creditor BIC', () => {
    const xml = check(
      base([
        item(1),
        item(2, { amountCents: 1 }),
        item(3, { amountCents: 99_999_999_999 }),
        item(4, { creditorBic: 'rabonl2u', creditorIban: 'nl39 rabo 0300 0652 64' }),
      ]),
    );
    expect(xml).toContain('<CdtrAgt><FinInstnId><BIC>RABONL2U</BIC></FinInstnId></CdtrAgt>');
    expect(xml.match(/<CdtrAgt>/g)).toHaveLength(1);
    expect(xml).toContain('<IBAN>NL39RABO0300065264</IBAN>');
    expect(xml).toContain(`<PmtInfId>${payoutPmtInfId('PAY-2026-0001')}</PmtInfId>`);
    expect(xml).toContain('<Ustrd>Declaratie D2026-0001</Ustrd>');
    expect(xml).toContain('<ReqdExctnDt>2026-12-09</ReqdExctnDt>');
  });

  it('cleans accents, ampersands, symbols and over-long strings', () => {
    const nasty = item(1, {
      creditorName: `Zoë & Jörgen "Ørsted-Łukasz" <b>${'x'.repeat(100)}`,
      remittance: `Declaratie é€ & <script>/*${'y '.repeat(120)}`,
      endToEndId: `//D2026/${'z'.repeat(80)}//`,
    });
    const xml = check(
      base([nasty], {
        messageId: `Batch é&${'q'.repeat(60)}`,
        debtor: {
          name: `Studenten & Sport Vereniging «Één» ${'n'.repeat(90)}`,
          iban: 'NL91ABNA0417164300',
        },
      }),
    );
    expect(xml).toMatch(/^[\t\n -~]*$/);
    expect(xml).not.toContain('<b>');
  });

  it('omits RmtInf when the remittance is empty after cleaning, and uses NOTPROVIDED without debtor BIC', () => {
    const xml = check(
      base([item(1, { remittance: '€€€' })], {
        debtor: { name: 'A', iban: 'NL91ABNA0417164300', bic: null },
      }),
    );
    expect(xml).not.toContain('<RmtInf>');
    expect(xml).toContain(
      '<DbtrAgt><FinInstnId><Othr><Id>NOTPROVIDED</Id></Othr></FinInstnId></DbtrAgt>',
    );
  });

  it('drops an invalid BIC instead of emitting a schema violation', () => {
    const xml = check(
      base([item(1, { creditorBic: 'NOPE' })], {
        debtor: { name: 'A', iban: 'NL91ABNA0417164300', bic: 'X' },
      }),
    );
    expect(xml).not.toContain('NOPE');
    expect(xml).not.toContain('<CdtrAgt>');
  });

  it('keeps the PmtInfId within 35 characters for a long message id', () => {
    const messageId = 'A'.repeat(50);
    expect(payoutPmtInfId(messageId)).toHaveLength(34);
    check(base([item(1)], { messageId }));
  });

  it('supports a large batch', () => {
    check(
      base(
        Array.from({ length: 500 }, (_, i) =>
          item(i + 1, { amountCents: 100 + ((i * 37) % 9_999) }),
        ),
      ),
    );
  });

  it('the validator itself rejects a broken file (guards against a vacuous pass)', () => {
    const broken = buildPain001(base([item(1)])).replace(
      '<PmtMtd>TRF</PmtMtd>',
      '<PmtMtd>XXX</PmtMtd>',
    );
    expect(pain001XsdErrors(broken)).toContain('PmtMtd');
    const wrongSum = buildPain001(base([item(1)])).replace(
      /<CtrlSum>[^<]+<\/CtrlSum>/,
      '<CtrlSum>9.99</CtrlSum>',
    );
    expect(epcViolations(wrongSum).join()).toContain('CtrlSum');
  });
});

describe('pain.001 input guards', () => {
  it('refuses non-EUR, empty batches, non-positive amounts and bad IBANs', () => {
    expect(() => buildPain001(base([item(1)], { currency: 'USD' }))).toThrow(/EUR/);
    expect(() => buildPain001(base([]))).toThrow(/at least one/);
    expect(() => buildPain001(base([item(1, { amountCents: 0 })]))).toThrow(/amount/i);
    expect(() => buildPain001(base([item(1, { amountCents: -5 })]))).toThrow(/amount/i);
    expect(() => buildPain001(base([item(1, { creditorIban: 'x' })]))).toThrow(/IBAN/);
    expect(() => buildPain001(base([item(1)], { debtor: { name: 'A', iban: 'nope' } }))).toThrow(
      /IBAN/,
    );
  });
});
