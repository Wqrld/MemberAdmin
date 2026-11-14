/**
 * SEPA XML text hygiene. Banks reject files with characters outside the SEPA
 * Latin set, so everything free-form is transliterated and truncated.
 */
const ALLOWED = /[^A-Za-z0-9/\-?:().,'+ ]/g;

export function sepaText(value: string, maxLength: number): string {
  const stripped = value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, '+')
    .replace(/ß/g, 'ss')
    .replace(/[Øø]/g, 'o')
    .replace(ALLOWED, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped.slice(0, maxLength).trim();
}

/** Identifiers (MsgId, EndToEndId, mandate id): no leading/trailing or doubled slash. */
export function sepaId(value: string, maxLength = 35): string {
  const cleaned = sepaText(value, maxLength * 2)
    .replace(/ /g, '-')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .slice(0, maxLength);
  return cleaned || 'NOTPROVIDED';
}

export function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function parseCents(amount: string): number {
  const match = /^(-)?(\d+)(?:\.(\d{1,}))?$/.exec(amount.trim());
  if (!match) throw new Error(`Invalid amount: ${amount}`);
  const fraction = (match[3] ?? '').padEnd(2, '0').slice(0, 2);
  const cents = Number(match[2]) * 100 + Number(fraction);
  return match[1] ? -cents : cents;
}

export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
