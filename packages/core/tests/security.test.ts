import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  generateToken,
  hashPassword,
  hashToken,
  safeEqual,
  signWebhookPayload,
  verifyPassword,
} from '../src/security/crypto';

const KEY = randomBytes(32).toString('base64');

describe('password hashing', () => {
  it('verifies the right password and rejects the wrong one', async () => {
    const encoded = await hashPassword('correct horse battery staple');
    await expect(verifyPassword('correct horse battery staple', encoded)).resolves.toBe(true);
    await expect(verifyPassword('correct horse battery stapl', encoded)).resolves.toBe(false);
  });

  it('salts, so the same password never produces the same hash', async () => {
    const [a, b] = await Promise.all([hashPassword('same'), hashPassword('same')]);
    expect(a).not.toBe(b);
  });

  it('normalises unicode, so a password typed on another keyboard still works', async () => {
    // Same string, composed vs decomposed forms.
    const encoded = await hashPassword('wachtwoord-één');
    await expect(verifyPassword('wachtwoord-één', encoded)).resolves.toBe(true);
  });

  it('does not blow up on a malformed stored hash', async () => {
    await expect(verifyPassword('x', 'nonsense')).resolves.toBe(false);
    await expect(verifyPassword('x', '')).resolves.toBe(false);
  });
});

describe('tokens', () => {
  it('produces URL-safe values with no padding', () => {
    for (let i = 0; i < 20; i += 1) {
      expect(generateToken()).toMatch(/^[A-Za-z0-9_-]+$/);
    }
  });

  it('hashes deterministically', () => {
    const token = generateToken();
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).toHaveLength(64);
    expect(hashToken(token)).not.toBe(hashToken(generateToken()));
  });

  it('compares without leaking length mismatches as exceptions', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcdef')).toBe(false);
  });
});

describe('envelope encryption', () => {
  it('round-trips a secret', () => {
    const plaintext = 'ldap-bind-password';
    expect(decryptSecret(encryptSecret(plaintext, KEY), KEY)).toBe(plaintext);
  });

  it('produces a different ciphertext each time (random IV)', () => {
    expect(encryptSecret('same', KEY).equals(encryptSecret('same', KEY))).toBe(false);
  });

  it('refuses to decrypt with the wrong key', () => {
    const other = randomBytes(32).toString('base64');
    expect(() => decryptSecret(encryptSecret('secret', KEY), other)).toThrow();
  });

  it('detects tampering (GCM auth tag)', () => {
    const payload = encryptSecret('secret', KEY);
    const i = payload.length - 1;
    payload[i] = (payload[i] ?? 0) ^ 0xff;
    expect(() => decryptSecret(payload, KEY)).toThrow();
  });

  it('rejects a key of the wrong size rather than silently truncating', () => {
    expect(() => encryptSecret('x', randomBytes(16).toString('base64'))).toThrow(/32 bytes/);
  });
});

describe('webhook signatures', () => {
  it('signs over timestamp and body together', () => {
    const signature = signWebhookPayload('{"a":1}', 'secret', 1_700_000_000);
    expect(signature).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
    // A different body at the same timestamp must not reuse the signature.
    expect(signWebhookPayload('{"a":2}', 'secret', 1_700_000_000)).not.toBe(signature);
    // Nor the same body at a different timestamp — that is what blocks replay.
    expect(signWebhookPayload('{"a":1}', 'secret', 1_700_000_001)).not.toBe(signature);
  });
});
