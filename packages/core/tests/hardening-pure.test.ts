import { describe, expect, it } from 'vitest';
import { CamtParseError, parseCamt053 } from '../src/finance/camt053';
import { csvCell, neutraliseFormula } from '../src/services/full-export';

describe('CSV injection guard', () => {
  it.each([
    '=1+1',
    '+31612345678',
    '-cmd|x',
    '@SUM(A1)',
    '\tcmd',
    '\rcmd',
    '=HYPERLINK("http://x")',
  ])('neutralises %j', (value) => {
    expect(neutraliseFormula(value)).toBe(`'${value}`);
  });
  it('leaves normal text and plain negative numbers alone', () => {
    expect(neutraliseFormula('Jansen')).toBe('Jansen');
    expect(neutraliseFormula('-12.50')).toBe('-12.50');
    expect(neutraliseFormula('a=b')).toBe('a=b');
  });
  it('applies in the full-export cell writer, before quoting', () => {
    expect(csvCell('=cmd')).toBe("'=cmd");
    expect(csvCell('=1,2')).toBe(`"'=1,2"`);
    expect(csvCell(-5)).toBe('-5');
  });
});

describe('CAMT parsing safety', () => {
  const doc = (prolog: string) =>
    `${prolog}<Document><BkToCstmrStmt><Stmt><Id>1</Id><Acct><Id><IBAN>NL91ABNA0417164300</IBAN></Id></Acct></Stmt></BkToCstmrStmt></Document>`;

  it('refuses DOCTYPE and entity declarations (XXE / entity expansion)', () => {
    const xxe = doc(
      '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY x SYSTEM "file:///etc/passwd">]>',
    );
    expect(() => parseCamt053(xxe)).toThrow(CamtParseError);
    const bomb = doc('<!DOCTYPE l [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;&a;">]>');
    expect(() => parseCamt053(bomb)).toThrow(/DTD/);
  });
});
