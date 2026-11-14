import { ValidationError } from '../errors';

/**
 * Sparse fieldsets and expansion for public API resources.
 *
 * `fields=` selects top-level properties of the resource (plus `id`, always).
 * `expand=` names related resources to inline; unknown names are a 400 rather
 * than silently ignored so a typo or an unsupported expansion is visible.
 */
export function parseExpand<T extends string>(
  requested: string[] | undefined,
  allowed: readonly T[],
): Set<T> {
  const out = new Set<T>();
  const bad: string[] = [];
  for (const name of requested ?? []) {
    if ((allowed as readonly string[]).includes(name)) out.add(name as T);
    else bad.push(name);
  }
  if (bad.length > 0) {
    throw new ValidationError(
      `Unknown expand: ${bad.join(', ')}`,
      bad.map((name) => ({
        path: 'expand',
        message: `"${name}" cannot be expanded here; allowed: ${allowed.join(', ') || 'none'}`,
      })),
    );
  }
  return out;
}

/** Keys that exist on the resource, for validating `fields=`. */
export function applyFields<T extends object>(
  resource: T,
  fields: string[] | undefined,
  knownKeys: readonly string[],
): Partial<T> {
  if (!fields || fields.length === 0) return resource;
  const unknown = fields.filter((field) => !knownKeys.includes(field));
  if (unknown.length > 0) {
    throw new ValidationError(
      `Unknown fields: ${unknown.join(', ')}`,
      unknown.map((name) => ({
        path: 'fields',
        message: `"${name}" is not a field of this resource; known: ${knownKeys.join(', ')}`,
      })),
    );
  }
  const wanted = new Set(['id', ...fields]);
  return Object.fromEntries(
    Object.entries(resource).filter(([key]) => wanted.has(key)),
  ) as Partial<T>;
}

export const iso = (date: Date): string => date.toISOString();
export const isoOrNull = (date: Date | null | undefined): string | null =>
  date ? date.toISOString() : null;
export const dateOnly = (date: Date): string => date.toISOString().slice(0, 10);
