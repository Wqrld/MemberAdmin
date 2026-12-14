/**
 * Placeholder rendering shared by campaigns and the editable system templates.
 *
 * Syntax (deliberately tiny, no code execution):
 *   {{first_name}}                          value, HTML-escaped when rendering HTML
 *   {{#if open_amount}}..{{else}}..{{/if}}  block shown when the value is non-empty
 *
 * Names are snake_case. Variables supplied in camelCase (`firstName`) are also
 * reachable as `first_name`, so code can keep its natural naming. Unknown
 * names render as the empty string; authors are told about them up front by
 * `findPlaceholders` + the variable list, not at send time.
 */
export type TemplateVars = Record<string, unknown>;

export const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export function toSnake(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

export function buildVarMap(vars: TemplateVars): Map<string, unknown> {
  const map = new Map<string, unknown>();
  for (const [key, value] of Object.entries(vars)) {
    map.set(key, value);
    map.set(toSnake(key), value);
  }
  return map;
}

const isPresent = (value: unknown): boolean =>
  value !== null && value !== undefined && value !== '' && value !== false && value !== 0;

const BLOCK_TOKEN = /(\{\{#if\s+[A-Za-z0-9_]+\s*\}\}|\{\{else\}\}|\{\{\/if\}\})/;
const VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

/** Resolves `{{#if}}` blocks (nesting allowed) and returns the surviving text. */
function resolveBlocks(template: string, map: Map<string, unknown>): string {
  const stack: Array<{ show: boolean; inElse: boolean }> = [];
  const visible = () => stack.every((frame) => (frame.inElse ? !frame.show : frame.show));
  let out = '';
  for (const token of template.split(BLOCK_TOKEN)) {
    const open = /^\{\{#if\s+([A-Za-z0-9_]+)\s*\}\}$/.exec(token);
    if (open) {
      stack.push({
        show: isPresent(map.get(open[1]!) ?? map.get(toSnake(open[1]!))),
        inElse: false,
      });
    } else if (token === '{{else}}') {
      const top = stack.at(-1);
      if (top) top.inElse = true;
    } else if (token === '{{/if}}') {
      stack.pop();
    } else if (visible()) {
      out += token;
    }
  }
  return out;
}

export function renderPlaceholders(
  template: string,
  vars: TemplateVars | Map<string, unknown>,
  options: { html: boolean },
): string {
  const map = vars instanceof Map ? vars : buildVarMap(vars);
  const withBlocks = resolveBlocks(template, map);
  return withBlocks.replace(VARIABLE, (_match, name: string) => {
    const value = map.get(name) ?? map.get(toSnake(name));
    if (value === null || value === undefined) return '';
    return options.html ? escapeHtml(value) : String(value);
  });
}

/** Every variable name a template mentions, in snake_case, deduplicated. */
export function findPlaceholders(template: string): string[] {
  const names = new Set<string>();
  for (const match of template.matchAll(/\{\{#if\s+([A-Za-z0-9_]+)\s*\}\}/g))
    names.add(toSnake(match[1]!));
  for (const match of template.matchAll(VARIABLE)) names.add(toSnake(match[1]!));
  names.delete('else');
  return [...names];
}
