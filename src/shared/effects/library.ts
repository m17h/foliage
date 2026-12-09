/**
 * The built-in effects (`builtin:<id>`), written in the same format as
 * project effect files (./format), so "Make my own from this…" copies one
 * into the project unchanged and it can be edited by hand or by the AI.
 * Each one is tuned to look right untouched at size 1 (meters), scales with
 * the component's size, recolors with its color and turns into pixel art in
 * 2D scenes.
 *
 * The effects live one file per picker category in `./library/` (fire.ts,
 * impacts.ts, rewards.ts...), so several people can add effects side by side.
 * To add one: write it in its category's file, give it tags, and run the
 * library checks (`library-gate.test.ts`) and the gallery
 * (`node scripts/effect-gallery.mjs`). Ids are forever: scenes and game code
 * name them. If one ever has to change, add the old id to RENAMED_BUILTINS.
 */
import { EffectDocSchema, type EffectCategory, type EffectDoc } from './format'
import type { Builtin } from './library/common'
import { FIRE_EFFECTS } from './library/fire'
import { SMOKE_EFFECTS } from './library/smoke'
import { WATER_EFFECTS } from './library/water'
import { MAGIC_EFFECTS } from './library/magic'
import { NATURE_EFFECTS } from './library/nature'
import { IMPACTS_EFFECTS } from './library/impacts'
import { MOVEMENT_EFFECTS } from './library/movement'
import { REWARDS_EFFECTS } from './library/rewards'
import { BEND_FIRE, BEND_IMPACTS, BEND_MAGIC, BEND_WATER } from './library/bends'
import { EFFECT_SOUNDS } from '../sound/library'

export type { Builtin } from './library/common'

/** Every built-in, in picker order (category by category). */
export const BUILTIN_EFFECTS: readonly Builtin[] = [
  ...FIRE_EFFECTS,
  ...BEND_FIRE,
  ...SMOKE_EFFECTS,
  ...WATER_EFFECTS,
  ...BEND_WATER,
  ...MAGIC_EFFECTS,
  ...BEND_MAGIC,
  ...NATURE_EFFECTS,
  ...IMPACTS_EFFECTS,
  ...BEND_IMPACTS,
  ...MOVEMENT_EFFECTS,
  ...REWARDS_EFFECTS,
]

export const BUILTIN_EFFECT_IDS = BUILTIN_EFFECTS.map((e) => e.id)

/**
 * Built-in ids that were renamed: old id -> current id. Scenes, behaviors and game code keep the old
 * name working. Empty so far; an id is only ever added here, never removed.
 */
export const RENAMED_BUILTINS: Readonly<Record<string, string>> = {}

/** The current id for a built-in id (follows RENAMED_BUILTINS). */
export function currentBuiltinId(id: string): string {
  return RENAMED_BUILTINS[id] ?? id
}

function builtinSource(id: string): Builtin | undefined {
  const current = currentBuiltinId(id)
  return BUILTIN_EFFECTS.find((e) => e.id === current)
}

const parsed = new Map<string, EffectDoc>()

/** A built-in effect as a parsed document (id without the `builtin:` prefix). */
export function builtinEffect(id: string): EffectDoc | null {
  const cached = parsed.get(id)
  if (cached) return cached
  const source = builtinSource(id)
  if (!source) return null
  const doc = EffectDocSchema.parse(fieldsOf(source))
  parsed.set(id, doc)
  return doc
}

/** A built-in's own fields, with the sound it carries (sound/library.ts EFFECT_SOUNDS) written in. */
function fieldsOf(source: Builtin): Record<string, unknown> {
  const { id, ...fields } = source
  const sound = (fields as { sound?: unknown }).sound ?? EFFECT_SOUNDS[id]
  return sound ? { ...fields, sound } : fields
}

/**
 * A built-in as file text for copying into a project ("Make my own from this…", Claude's copies,
 * My effects): with its sound, so the copy sounds like the built-in in the editor and the game.
 */
export function builtinEffectSource(id: string): Record<string, unknown> | null {
  const source = builtinSource(id)
  if (!source) return null
  return { format: 'foliage.effect', version: 1, ...fieldsOf(source) }
}

export interface EffectInfo {
  id: string
  ref: string
  name: string
  category: EffectCategory
  description: string
  loop: boolean
  tags: string[]
  /** Versions of one effect share a family (one card in the picker). */
  family: string | null
}

export function builtinEffectInfos(): EffectInfo[] {
  return BUILTIN_EFFECTS.map((e) => ({ id: e.id, ref: `builtin:${e.id}`, name: e.name ?? e.id, category: e.category, description: e.description ?? '', loop: e.loop ?? true, tags: [...(e.tags ?? [])], family: e.family ?? null }))
}

/** Category names as the interface shows them, in picker order. */
export const CATEGORY_LABELS: Record<EffectCategory, string> = {
  fire: 'Fire',
  smoke: 'Smoke',
  water: 'Water',
  magic: 'Magic',
  nature: 'Nature',
  impacts: 'Impacts',
  movement: 'Movement',
  rewards: 'Rewards',
  other: 'Other',
}
