type ClassValue = string | number | false | null | undefined | ClassValue[]

/** Joins class names, skipping falsy values. */
export function cn(...values: ClassValue[]): string {
  let out = ''
  for (const value of values) {
    if (!value) continue
    const part = Array.isArray(value) ? cn(...value) : String(value)
    if (part) out += (out ? ' ' : '') + part
  }
  return out
}
