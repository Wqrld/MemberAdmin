import {
  formatIban,
  isValidIban,
  maskIban,
  memberSelfEditableSchema,
  normalizeIban,
} from '@memberadmin/contracts';
import { describe, expect, it } from 'vitest';
import { blindIndex, decryptSecret } from '../src/security/crypto';
import { ibanColumns } from '../src/services/member-service';
import { currentGroupMembership } from '../src/services/group-membership';

const KEY = Buffer.alloc(32, 7).toString('base64');
const OTHER_KEY = Buffer.alloc(32, 9).toString('base64');

describe('IBAN validation', () => {
  it('accepts well-known valid IBANs', () => {
    for (const iban of ['NL91ABNA0417164300', 'DE89370400440532013000', 'GB82WEST12345698765432']) {
      expect(isValidIban(iban)).toBe(true);
    }
  });

  it('rejects a wrong check digit, wrong shape and junk', () => {
    expect(isValidIban('NL92ABNA0417164300')).toBe(false);
    expect(isValidIban('NL91ABNA041716430')).toBe(false);
    expect(isValidIban('1234')).toBe(false);
    expect(isValidIban('')).toBe(false);
  });

  it('normalises spacing and case through the self-edit schema', () => {
    const parsed = memberSelfEditableSchema.partial().parse({ iban: 'nl91 abna 0417 1643 00' });
    expect(parsed.iban).toBe('NL91ABNA0417164300');
    expect(normalizeIban(' nl91 abna ')).toBe('NL91ABNA');
  });

  it('treats an empty string as clearing, and rejects an invalid value', () => {
    expect(memberSelfEditableSchema.partial().parse({ iban: '' }).iban).toBeNull();
    expect(memberSelfEditableSchema.partial().safeParse({ iban: 'NL00BOGUS' }).success).toBe(false);
  });

  it('validates BIC', () => {
    expect(memberSelfEditableSchema.partial().parse({ bic: 'abnanl2a' }).bic).toBe('ABNANL2A');
    expect(memberSelfEditableSchema.partial().safeParse({ bic: 'nope' }).success).toBe(false);
  });

  it('formats and masks without leaking the middle', () => {
    expect(formatIban('NL91ABNA0417164300')).toBe('NL91 ABNA 0417 1643 00');
    const masked = maskIban('NL91ABNA0417164300');
    expect(masked).not.toContain('0417');
    expect(masked.endsWith('00')).toBe(true);
  });
});

describe('IBAN storage', () => {
  it('encrypts at rest and keeps a deterministic keyed hash for matching', () => {
    const a = ibanColumns('NL91ABNA0417164300', KEY);
    const b = ibanColumns('NL91ABNA0417164300', KEY);
    expect(Buffer.from(a.ibanEncrypted!).toString('utf8')).not.toContain('ABNA');
    expect(decryptSecret(Buffer.from(a.ibanEncrypted!), KEY)).toBe('NL91ABNA0417164300');
    // Random IV: ciphertexts differ, the blind index does not.
    expect(Buffer.from(a.ibanEncrypted!).equals(Buffer.from(b.ibanEncrypted!))).toBe(false);
    expect(a.ibanHash).toBe(b.ibanHash);
    expect(a.ibanHash).toBe(blindIndex('NL91ABNA0417164300', KEY));
    expect(blindIndex('NL91ABNA0417164300', OTHER_KEY)).not.toBe(a.ibanHash);
  });

  it('leaves columns alone for undefined and clears them for null', () => {
    expect(ibanColumns(undefined, KEY)).toEqual({});
    expect(ibanColumns(null, KEY)).toEqual({ ibanEncrypted: null, ibanHash: null });
  });
});

describe('currentGroupMembership', () => {
  it('means started and not ended', () => {
    const now = new Date('2026-06-01');
    expect(currentGroupMembership(now)).toEqual({
      startedAt: { lte: now },
      OR: [{ endedAt: null }, { endedAt: { gt: now } }],
    });
  });
});
