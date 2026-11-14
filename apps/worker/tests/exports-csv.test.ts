import { describe, expect, it } from 'vitest';
import { csvField, toCsv } from '../src/processors/exports.processor';

describe('csvField', () => {
  it('leaves plain values untouched', () => {
    expect(csvField('active')).toBe('active');
    expect(csvField(42)).toBe('42');
  });

  it('renders null and undefined as empty', () => {
    expect(csvField(null)).toBe('');
    expect(csvField(undefined)).toBe('');
  });

  it('quotes and escapes values containing commas, quotes or newlines', () => {
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('line1\nline2')).toBe('"line1\nline2"');
  });

  it('neutralises spreadsheet formulas (CSV injection)', () => {
    expect(csvField('=1+1')).toBe("'=1+1");
    expect(csvField('+31612345678')).toBe("'+31612345678");
    expect(csvField('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvField('-cmd')).toBe("'-cmd");
    expect(csvField(-5)).toBe('-5');
  });

  it('serialises dates as ISO strings', () => {
    const date = new Date('2026-01-15T10:00:00.000Z');
    expect(csvField(date)).toBe('2026-01-15T10:00:00.000Z');
  });
});

describe('toCsv', () => {
  it('joins a header and rows into a well-formed CSV document', () => {
    const csv = toCsv(
      ['id', 'name'],
      [
        ['1', 'Alpha'],
        ['2', 'Bravo, Inc.'],
      ],
    );
    expect(csv).toBe('id,name\n1,Alpha\n2,"Bravo, Inc."');
  });
});
