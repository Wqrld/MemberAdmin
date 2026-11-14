/** Form value → what the API stores for this field; undefined means "not answered". */
export function customFieldPayload(
  type: string,
  value: unknown
): unknown | undefined {
  if (type === "BOOLEAN") return value === true
  if (type === "MULTI_SELECT")
    return Array.isArray(value) && value.length > 0 ? value : undefined
  if (value === undefined || value === null || value === "") return undefined
  if (type === "NUMBER") {
    const n = Number(value)
    return Number.isFinite(n) ? n : undefined
  }
  return String(value).trim() || undefined
}
