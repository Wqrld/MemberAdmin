import { createHmac, timingSafeEqual } from 'node:crypto';
import { loadEnv, tenantUrl, type TenantUrlTarget } from '../config/env';

/**
 * Check-in tickets: the text inside a signup's QR code.
 *
 * Binary on purpose (a QR code scans faster and more reliably the fewer modules
 * it has): `version | tenant | activity | signup | mac`, 65 bytes, 87 base64url
 * characters. No name, email or other personal data, only three ids. The MAC is
 * an HMAC-SHA256 truncated to 128 bits with a key derived from `ENCRYPTION_KEY`,
 * the same scheme as the unsubscribe tokens.
 *
 * Stateless and without expiry: whether a ticket still means anything depends
 * on the signup's current state (cancelled, activity cancelled, ...), which is
 * checked at scan time. Guessing a valid token needs the key.
 */

const VERSION = 1;
const ID_BYTES = 16;
const MAC_BYTES = 16;
const BODY_BYTES = 1 + 3 * ID_BYTES;

export interface TicketClaims {
  tenantId: string;
  activityId: string;
  signupId: string;
}

const uuidToBytes = (uuid: string): Buffer => Buffer.from(uuid.replace(/-/g, ''), 'hex');

function bytesToUuid(bytes: Buffer): string {
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function mac(body: Buffer): Buffer {
  const key = Buffer.from(loadEnv().ENCRYPTION_KEY, 'base64');
  return createHmac('sha256', key)
    .update('checkin.v1:')
    .update(body)
    .digest()
    .subarray(0, MAC_BYTES);
}

export function signTicketToken(claims: TicketClaims): string {
  const body = Buffer.concat([
    Buffer.from([VERSION]),
    uuidToBytes(claims.tenantId),
    uuidToBytes(claims.activityId),
    uuidToBytes(claims.signupId),
  ]);
  return Buffer.concat([body, mac(body)]).toString('base64url');
}

/** Returns the claims of a genuine token, or null for anything else. */
export function verifyTicketToken(token: string): TicketClaims | null {
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const raw = Buffer.from(token, 'base64url');
  if (raw.length !== BODY_BYTES + MAC_BYTES || raw[0] !== VERSION) return null;
  const body = raw.subarray(0, BODY_BYTES);
  const given = raw.subarray(BODY_BYTES);
  const expected = mac(body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return {
    tenantId: bytesToUuid(body.subarray(1, 1 + ID_BYTES)),
    activityId: bytesToUuid(body.subarray(1 + ID_BYTES, 1 + 2 * ID_BYTES)),
    signupId: bytesToUuid(body.subarray(1 + 2 * ID_BYTES)),
  };
}

/**
 * Accepts what a scanner hands over: the bare token or the ticket URL
 * (`https://club.example/ticket/<token>`, or `/tickets/<token>` for a public ticket order), with or without a trailing slash or
 * query string.
 */
export function extractTicketToken(scanned: string): string {
  const text = scanned.trim();
  const match = /\/(?:tickets?|checkin)\/([A-Za-z0-9_-]+)\/?(?:[?#].*)?$/.exec(text);
  return match?.[1] ?? text;
}

/** The URL encoded in the QR code and linked from emails. */
export function ticketUrl(tenant: string | TenantUrlTarget, token: string): string {
  return tenantUrl(loadEnv(), tenant, `/ticket/${token}`);
}

// --- public ticket orders (docs/public-ticketing.md) ------------------------------

/**
 * Version 2: the same layout and key, but the third id is a `ticket_orders` row.
 * The version byte is covered by the MAC, so a signup token can never be read
 * as an order token or the other way round.
 */
const ORDER_VERSION = 2;

export interface TicketOrderClaims {
  tenantId: string;
  activityId: string;
  orderId: string;
}

export function signTicketOrderToken(claims: TicketOrderClaims): string {
  const body = Buffer.concat([
    Buffer.from([ORDER_VERSION]),
    uuidToBytes(claims.tenantId),
    uuidToBytes(claims.activityId),
    uuidToBytes(claims.orderId),
  ]);
  return Buffer.concat([body, mac(body)]).toString('base64url');
}

export function verifyTicketOrderToken(token: string): TicketOrderClaims | null {
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const raw = Buffer.from(token, 'base64url');
  if (raw.length !== BODY_BYTES + MAC_BYTES || raw[0] !== ORDER_VERSION) return null;
  const body = raw.subarray(0, BODY_BYTES);
  const given = raw.subarray(BODY_BYTES);
  const expected = mac(body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return {
    tenantId: bytesToUuid(body.subarray(1, 1 + ID_BYTES)),
    activityId: bytesToUuid(body.subarray(1 + ID_BYTES, 1 + 2 * ID_BYTES)),
    orderId: bytesToUuid(body.subarray(1 + 2 * ID_BYTES)),
  };
}

/** The buyer's ticket page, also the text in the QR code. */
export function ticketOrderUrl(tenant: string | TenantUrlTarget, token: string): string {
  return tenantUrl(loadEnv(), tenant, `/tickets/${token}`);
}
