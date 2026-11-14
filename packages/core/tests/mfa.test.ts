import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, verifyTotpCode } from '../src/services/mfa-service';

describe('base32', () => {
  it('round-trips arbitrary bytes', () => {
    const bytes = randomBytes(20);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
  });
});

describe('TOTP', () => {
  // RFC 6238 Appendix B, T=59s, SHA-1, ASCII secret "12345678901234567890".
  // The reference vector is 8 digits (94287082); our 6-digit truncation is the
  // low-order 6 digits of the same computation.
  const secret = Buffer.from('12345678901234567890', 'ascii');

  it('matches the RFC 6238 SHA-1 test vector', () => {
    expect(verifyTotpCode(secret, '287082', 59_000)).toBe(true);
  });

  it('rejects a code from a different time step', () => {
    // Two steps (60s) away is outside the +/-1 step window.
    expect(verifyTotpCode(secret, '287082', 59_000 + 90_000)).toBe(false);
  });

  it('rejects an incorrect code at the right time', () => {
    expect(verifyTotpCode(secret, '000000', 59_000)).toBe(false);
  });
});
