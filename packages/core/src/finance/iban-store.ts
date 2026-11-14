import { loadEnv } from '../config/env';
import { blindIndex, decryptSecret, encryptSecret } from '../security/crypto';

/** IBANs are personal data: AES-GCM at rest plus an HMAC blind index for matching. */
export function encryptIban(iban: string): { encrypted: Uint8Array<ArrayBuffer>; hash: string } {
  const key = loadEnv().ENCRYPTION_KEY;
  return { encrypted: new Uint8Array(encryptSecret(iban, key)), hash: blindIndex(iban, key) };
}

export function hashIban(iban: string): string {
  return blindIndex(iban, loadEnv().ENCRYPTION_KEY);
}

export function decryptIban(bytes: Uint8Array | Buffer): string {
  return decryptSecret(Buffer.from(bytes), loadEnv().ENCRYPTION_KEY);
}
