import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  extractTicketToken,
  signTicketToken,
  verifyTicketToken,
} from '../src/services/checkin-token';

const claims = () => ({ tenantId: randomUUID(), activityId: randomUUID(), signupId: randomUUID() });

describe('check-in ticket tokens', () => {
  it('round-trips the three ids', () => {
    const c = claims();
    expect(verifyTicketToken(signTicketToken(c))).toEqual(c);
  });

  it('is compact enough for a forgiving QR code and carries no personal data', () => {
    const token = signTicketToken(claims());
    expect(token).toHaveLength(87);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('rejects a tampered id, a tampered signature, truncation and junk', () => {
    const token = signTicketToken(claims());
    const raw = Buffer.from(token, 'base64url');

    const flippedBody = Buffer.from(raw);
    flippedBody[5] = flippedBody[5]! ^ 1;
    const flippedMac = Buffer.from(raw);
    flippedMac[raw.length - 1] = flippedMac[raw.length - 1]! ^ 1;

    expect(verifyTicketToken(flippedBody.toString('base64url'))).toBeNull();
    expect(verifyTicketToken(flippedMac.toString('base64url'))).toBeNull();
    expect(verifyTicketToken(token.slice(0, -2))).toBeNull();
    expect(verifyTicketToken(`${token}AA`)).toBeNull();
    expect(verifyTicketToken('')).toBeNull();
    expect(verifyTicketToken('not a token!')).toBeNull();
  });

  it('does not accept a token whose ids were swapped for another valid signup', () => {
    const a = signTicketToken(claims());
    const b = signTicketToken(claims());
    const mixed = Buffer.concat([
      Buffer.from(a, 'base64url').subarray(0, 49),
      Buffer.from(b, 'base64url').subarray(49),
    ]);
    expect(verifyTicketToken(mixed.toString('base64url'))).toBeNull();
  });

  it('extracts the token from a scanned URL or a bare code', () => {
    const token = signTicketToken(claims());
    expect(extractTicketToken(token)).toBe(token);
    expect(extractTicketToken(`  ${token}\n`)).toBe(token);
    expect(extractTicketToken(`https://club.example/ticket/${token}`)).toBe(token);
    expect(extractTicketToken(`https://club.example/ticket/${token}/?utm=x#y`)).toBe(token);
    expect(extractTicketToken(`https://club.example/checkin/${token}`)).toBe(token);
  });
});
