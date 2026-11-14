import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

// scrypt from Node's core crypto: no native build step in the container, and
// memory-hard in a way plain PBKDF2 is not. Parameters follow the OWASP
// recommendation (N=2^17, r=8, p=1).
const SCRYPT_PARAMS = { N: 1 << 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const SCRYPT_KEYLEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password.normalize('NFKC'), salt, SCRYPT_KEYLEN, SCRYPT_PARAMS);
  return `scrypt$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${salt.toString(
    'base64',
  )}$${derived.toString('base64')}`;
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const parts = encoded.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, salt, digest] = parts as [string, string, string, string, string, string];

  const expected = Buffer.from(digest, 'base64');
  const derived = await scrypt(
    password.normalize('NFKC'),
    Buffer.from(salt, 'base64'),
    expected.length,
    {
      N: Number(n),
      r: Number(r),
      p: Number(p),
      maxmem: SCRYPT_PARAMS.maxmem,
    },
  );
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

/**
 * Opaque secret for magic links, session cookies, API keys and ICS feeds.
 * 32 bytes of CSPRNG output, base64url encoded.
 */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/**
 * Tokens are stored hashed. They are already high-entropy random values, so a
 * single SHA-256 is the right primitive here — no salt or work factor needed,
 * and lookups stay a single indexed equality.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

// --- Envelope encryption -----------------------------------------------------
// Used for values we must be able to read back: LDAP bind passwords, webhook
// signing secrets, TOTP seeds. Format: version | iv(12) | authTag(16) | data.

const ENCRYPTION_VERSION = 1;

function encryptionKey(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== 32) throw new Error('ENCRYPTION_KEY must decode to 32 bytes');
  return key;
}

export function encryptSecret(plaintext: string, base64Key: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(base64Key), iv);
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([ENCRYPTION_VERSION]), iv, cipher.getAuthTag(), data]);
}

export function decryptSecret(payload: Buffer, base64Key: string): string {
  if (payload.length < 29 || payload[0] !== ENCRYPTION_VERSION) {
    throw new Error('Unsupported ciphertext');
  }
  const iv = payload.subarray(1, 13);
  const authTag = payload.subarray(13, 29);
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(base64Key), iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(payload.subarray(29)), decipher.final()]).toString('utf8');
}

/**
 * Deterministic keyed hash for looking up a value that is stored encrypted
 * (IBAN matching). HMAC-SHA256 under a key derived from the encryption key, so
 * the index leaks nothing without the key and the two uses never share a key.
 */
export function blindIndex(value: string, base64Key: string): string {
  const key = createHmac('sha256', encryptionKey(base64Key)).update('blind-index-v1').digest();
  return createHmac('sha256', key).update(value).digest('hex');
}

// --- Webhook signatures ------------------------------------------------------

/**
 * `t=<unix seconds>,v1=<hex hmac>` over `${timestamp}.${body}`. Including the
 * timestamp in the signed material is what makes replay detection possible on
 * the receiving end.
 */
export function signWebhookPayload(
  body: string,
  secret: string,
  timestamp = Math.floor(Date.now() / 1000),
): string {
  const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${signature}`;
}
