/**
 * A map's description changed on disk (Claude rewrote the file) while the
 * editor holds changes not saved yet (a water color, a sway amount set by
 * hand a moment ago): both are kept. Compared with the description as it
 * was on disk before (`base`), each field takes whoever changed it; a field
 * both changed keeps the hand-set value for the map's settings (water, sway,
 * cycles, light, look...) and takes the file's for its structure (size,
 * layers, terrains, places), which the cells on disk are written against.
 * `water` and `sway` merge key by key.
 */
import type { TilemapDoc } from './format'

/** Settings the person sets by hand (inspector): the hand-set value wins when both changed. */
export const TILEMAP_SETTING_KEYS = ['water', 'sway', 'cycles', 'blocksLight', 'tileLight', 'tileLightReach', 'liquidFront', 'ends', 'look'] as const
const SETTINGS = new Set<string>(TILEMAP_SETTING_KEYS)
/** Settings merged key by key. */
const NESTED = new Set(['water', 'sway'])

/** JSON with object keys sorted, so the same value written in another key order compares equal. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, v: unknown) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v
    const o = v as Record<string, unknown>
    return Object.fromEntries(Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => [k, o[k]]))
  })
}

const same = (a: unknown, b: unknown) => stableJson(a) === stableJson(b)

export interface TilemapMerge {
  doc: TilemapDoc
  /** Fields where the editor's unsaved value was kept (the result differs from the file: save it). */
  kept: string[]
  /** Of those, the fields the file changed too (the hand-set value won). */
  conflicts: string[]
}

function mergeObject(base: Record<string, unknown> | undefined, mine: Record<string, unknown> | undefined, theirs: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  // Both changed it: taken away by hand stays away; taken away in the file keeps the hand-set one.
  if (mine === undefined || theirs === undefined) return mine
  const out: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(base ?? {}), ...Object.keys(mine), ...Object.keys(theirs)])) {
    const b = base?.[key]
    const value = same(mine[key], b) ? theirs[key] : mine[key]
    if (value !== undefined) out[key] = value
  }
  return out
}

/** Merges the editor's description (`mine`) with the file's new one (`theirs`), both changed from `base`. */
export function mergeTilemapDoc(base: TilemapDoc, mine: TilemapDoc, theirs: TilemapDoc): TilemapMerge {
  const out: Record<string, unknown> = {}
  const kept: string[] = []
  const conflicts: string[] = []
  const b = base as unknown as Record<string, unknown>
  const m = mine as unknown as Record<string, unknown>
  const t = theirs as unknown as Record<string, unknown>
  for (const key of new Set([...Object.keys(b), ...Object.keys(m), ...Object.keys(t)])) {
    let value: unknown
    if (same(m[key], b[key])) value = t[key]
    else if (same(t[key], b[key])) {
      value = m[key]
      kept.push(key)
    } else if (SETTINGS.has(key)) {
      value = NESTED.has(key) ? mergeObject(b[key] as Record<string, unknown>, m[key] as Record<string, unknown>, t[key] as Record<string, unknown>) : m[key]
      if (!same(value, t[key])) {
        kept.push(key)
        conflicts.push(key)
      }
    } else value = t[key]
    if (value !== undefined) out[key] = value
  }
  return { doc: out as unknown as TilemapDoc, kept, conflicts }
}

/** The settings the editor changed from `base` (to carry onto a map reloaded from disk). */
export function changedTilemapSettings(base: TilemapDoc, mine: TilemapDoc): Partial<TilemapDoc> {
  const out: Record<string, unknown> = {}
  for (const key of TILEMAP_SETTING_KEYS) if (!same(base[key], mine[key])) out[key] = mine[key]
  return out as Partial<TilemapDoc>
}
