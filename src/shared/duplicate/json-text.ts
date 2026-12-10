/**
 * Changes string values inside JSON text and leaves every other character
 * alone, so a copied file keeps its layout (one tile, cel or fix per line)
 * and only the names that had to change differ.
 */

export type JsonPath = readonly (string | number)[]

/**
 * `text` with each string VALUE (never a key) `visit` returns something else
 * for replaced. `undefined` keeps it. Returns the same text when nothing
 * changed; throws when the text is not valid JSON.
 */
export function mapJsonStrings(text: string, visit: (value: string, path: JsonPath) => string | undefined): string {
  // Checked first: the walk below may then trust the structure.
  JSON.parse(text)
  const out: string[] = []
  let kept = 0
  let at = text.charCodeAt(0) === 0xfeff ? 1 : 0

  const space = () => {
    while (at < text.length && text.charCodeAt(at) <= 32) at++
  }
  /** The end of the string starting at `at` (just past its closing quote). */
  const stringEnd = (): number => {
    let end = at + 1
    for (;;) {
      const quote = text.indexOf('"', end)
      let slashes = 0
      while (text[quote - 1 - slashes] === '\\') slashes++
      end = quote + 1
      if (slashes % 2 === 0) return end
    }
  }
  const value = (path: (string | number)[]): void => {
    space()
    const c = text[at]
    if (c === '"') {
      const end = stringEnd()
      const current = JSON.parse(text.slice(at, end)) as string
      const next = visit(current, path)
      if (next !== undefined && next !== current) {
        out.push(text.slice(kept, at), JSON.stringify(next))
        kept = end
      }
      at = end
    } else if (c === '{') {
      at++
      for (space(); text[at] !== '}'; space()) {
        if (text[at] === ',') {
          at++
          continue
        }
        const end = stringEnd()
        const key = JSON.parse(text.slice(at, end)) as string
        at = end
        space()
        at++ // ":"
        path.push(key)
        value(path)
        path.pop()
      }
      at++
    } else if (c === '[') {
      at++
      let index = 0
      for (space(); text[at] !== ']'; space()) {
        if (text[at] === ',') {
          at++
          continue
        }
        path.push(index++)
        value(path)
        path.pop()
      }
      at++
    } else {
      // A number, true, false or null.
      while (at < text.length && !/[\s,\]}]/.test(text[at]!)) at++
    }
  }
  value([])
  return out.length ? out.join('') + text.slice(kept) : text
}

/** The same for a JSON value in memory: a copy with the strings `visit` answers for replaced (the same value when none were). */
export function mapStrings<T>(value: T, visit: (value: string, path: JsonPath) => string | undefined, path: (string | number)[] = []): T {
  if (typeof value === 'string') return (visit(value, path) ?? value) as T
  if (!value || typeof value !== 'object') return value
  let changed = false
  const inner = (v: unknown, key: string | number) => {
    path.push(key)
    const next = mapStrings(v, visit, path)
    path.pop()
    if (next !== v) changed = true
    return next
  }
  const next = Array.isArray(value) ? value.map(inner) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, inner(v, k)]))
  return (changed ? next : value) as T
}
