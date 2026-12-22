/** What code run in the game returned, short enough to read: objects of the engine by name and place, vectors as lists, cycles and long lists cut (and said). */
const DEPTH = 5
const LIST = 200
const KEYS = 60

const round = (n: number) => (Number.isInteger(n) ? n : Number(n.toPrecision(6)))

function plain(value: unknown, depth: number, seen: Set<object>): unknown {
  if (value === null || value === undefined || typeof value === 'boolean') return value ?? null
  if (typeof value === 'number') return Number.isFinite(value) ? round(value) : String(value)
  if (typeof value === 'string') return value.length > 4000 ? `${value.slice(0, 4000)}… (${value.length} characters)` : value
  if (typeof value === 'bigint' || typeof value === 'symbol') return String(value)
  if (typeof value === 'function') return `function ${value.name || '(unnamed)'}`
  const o = value as Record<string, unknown> & { toArray?: () => unknown; id?: unknown; name?: unknown }
  if (o instanceof Error) return `${o.name}: ${o.message}`
  if (o.isVector2 || o.isVector3 || o.isVector4 || o.isQuaternion || o.isMatrix4) return (o.toArray!() as number[]).map(round)
  if (o.isEuler) return ['x', 'y', 'z'].map((k) => round(o[k] as number))
  if (o.isColor) return `#${(o as unknown as { getHexString(): string }).getHexString()}`
  if (o.object3D && typeof o.id === 'string') {
    const p = (o as unknown as { getWorldPosition?: (v?: unknown) => { toArray(): number[] } }).getWorldPosition
    let at: number[] | undefined
    try { at = p ? p.call(o).toArray().map(round) : undefined } catch { /* no place */ }
    return { entity: o.id, name: o.name, ...(at ? { at } : {}) }
  }
  if (o.isObject3D || o.isMaterial || o.isTexture || o.isBufferGeometry) return `${String(o.type ?? o.constructor?.name)}${o.name ? ` "${String(o.name)}"` : ''}`
  if (typeof Element !== 'undefined' && o instanceof Element) return `<${o.tagName.toLowerCase()}> ${(o.textContent ?? '').trim().slice(0, 80)}`
  if (seen.has(o)) return '(again)'
  if (depth <= 0) return Array.isArray(o) ? `[${o.length} items]` : `{${Object.keys(o).slice(0, 12).join(', ')}}`
  seen.add(o)
  try {
    if (ArrayBuffer.isView(o) || Array.isArray(o) || o instanceof Set) {
      const list = Array.from(o as unknown as Iterable<unknown>)
      const out = list.slice(0, LIST).map((v) => plain(v, depth - 1, seen))
      return list.length > LIST ? [...out, `… ${list.length - LIST} more`] : out
    }
    const entries = o instanceof Map ? [...o.entries()].map(([k, v]) => [String(k), v] as const) : Object.keys(o).map((k) => [k, get(o, k)] as const)
    const out = Object.fromEntries(entries.slice(0, KEYS).map(([k, v]) => [k, plain(v, depth - 1, seen)]))
    if (entries.length > KEYS) out['…'] = `${entries.length - KEYS} more`
    return out
  } finally {
    seen.delete(o)
  }
}

function get(o: Record<string, unknown>, key: string): unknown {
  try {
    return o[key]
  } catch (error) {
    return `(${error instanceof Error ? error.message : 'could not be read'})`
  }
}

export function describeValue(value: unknown): string {
  if (value === undefined) return 'nothing returned'
  if (typeof value === 'string') return value.slice(0, 20_000)
  const text = JSON.stringify(plain(value, DEPTH, new Set()))
  return text.length > 20_000 ? `${text.slice(0, 20_000)}… (${text.length} characters: return less)` : text
}
