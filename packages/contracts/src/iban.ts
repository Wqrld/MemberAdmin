import { z } from 'zod';

/** Strips spaces and upper-cases, the canonical stored form. */
export function normalizeIban(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase();
}

/** ISO 13616 mod-97 check. Expects an already normalised string. */
export function isValidIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const digits = char >= 'A' ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

/** `NL91 ABNA 0417 1643 00` for display. */
export function formatIban(iban: string): string {
  return normalizeIban(iban)
    .replace(/(.{4})/g, '$1 ')
    .trim();
}

/** `NL91 •••• •••• 00`: enough for a board member to recognise it. */
export function maskIban(iban: string): string {
  const n = normalizeIban(iban);
  return `${n.slice(0, 4)} ${'•'.repeat(4)} ${'•'.repeat(4)} ${n.slice(-2)}`;
}

export const ibanSchema = z
  .string()
  .trim()
  .min(1)
  .max(42)
  .transform(normalizeIban)
  .refine(isValidIban, 'Not a valid IBAN');

/** Empty string clears the field, like null. */
export const optionalIbanSchema = z.preprocess(
  (value) => (value === '' ? null : value),
  ibanSchema.nullish(),
);

export const bicSchema = z.preprocess(
  (value) => (value === '' ? null : value),
  z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/, 'Not a valid BIC')
    .nullish(),
);
