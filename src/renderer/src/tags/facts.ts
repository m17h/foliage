/** Values as the agent gets them: exact, but never pages of them (pure). */
import type { Vec3 } from '@shared/scene'

export const round = (n: number): number => {
  const r = Math.round(n * 100) / 100
  return Object.is(r, -0) ? 0 : r
}
export const point = (v: readonly number[]): Vec3 => [round(v[0] ?? 0), round(v[1] ?? 0), round(v[2] ?? 0)]

const MAX_TEXT = 160
const MAX_LIST = 12
const MAX_KEYS = 40

/** A copy with long texts cut and long lists (tiles, path points, pixels) told by their length. */
export function compact(value: unknown, depth = 5): unknown {
  if (typeof value === 'number') return Number.isInteger(value) ? value : Math.round(value * 1000) / 1000
  if (typeof value === 'string') return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}… (${value.length} characters)` : value
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    if (value.length > MAX_LIST || (depth <= 0 && value.length)) return `(${value.length} values)`
    return value.map((v) => compact(v, depth - 1))
  }
  const entries = Object.entries(value).filter(([, v]) => v !== undefined)
  if (depth <= 0 && entries.length) return `(${entries.length} settings)`
  const kept = Object.fromEntries(entries.slice(0, MAX_KEYS).map(([k, v]) => [k, compact(v, depth - 1)]))
  return entries.length > MAX_KEYS ? { ...kept, more: `${entries.length - MAX_KEYS} more` } : kept
}
