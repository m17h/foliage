/**
 * Project upgrades: what keeps an older game playing as it did when the
 * engine changes a default.
 *
 * A behavior stores only the settings someone changed; the rest follow the
 * behavior's defaults. So when a default changes (the effect an attack lands
 * with, a pickup's sparkle), every object that never chose that setting would
 * change with it: a game made before would look, sound and even play
 * differently (the built-in Hit has a hit-stop). Each upgrade below lists the
 * defaults as they were before it; when a project made before it opens, those
 * values are written into the behaviors its scenes and reusable objects
 * already have (only where nothing was chosen), so they keep working exactly
 * as they did. Objects added afterwards get the new defaults.
 *
 * The project's manifest says which upgrades it has had (`upgrades` in
 * foliage.project.json; missing: none). New projects start with all of them
 * (main/project/templates.ts). The main process applies them when a project
 * opens (main/project/upgrade.ts). Pure and unit tested.
 *
 * To change a behavior's default later: add an upgrade with the old value
 * (never edit or remove an upgrade that shipped).
 */

export interface ProjectUpgrade {
  /** What changed, for the note the person sees. */
  label: string
  /** Behavior -> setting -> its default before this upgrade. */
  defaultsBefore: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

/** The attack settings every character with attacks has (runtime/gameplay/actions.ts FIGHT_PARAMS). */
const FIGHT_BEFORE_EFFECTS = { hitEffect: 'hit-spark' } as const

export const PROJECT_UPGRADES: readonly ProjectUpgrade[] = [
  {
    // 2026-12: the effects starter kit became the behaviors' defaults.
    label: 'the effects its behaviors play',
    defaultsBefore: {
      Health: { hurtEffect: '', defeatEffect: 'dust-puff' },
      Pickup: { effect: 'magic-sparkle' },
      PlatformerCharacter: { ...FIGHT_BEFORE_EFFECTS, jumpDust: 'footstep-dust', landDust: 'footstep-dust' },
      TopDownCharacter: FIGHT_BEFORE_EFFECTS,
      ThirdPersonCharacter: FIGHT_BEFORE_EFFECTS,
    },
  },
]

/** The upgrade level of a project made now (all of them). */
export const PROJECT_UPGRADE_LEVEL = PROJECT_UPGRADES.length

/** The level a manifest says it has (missing or unreadable: 0, made before upgrades existed). */
export function upgradeLevelOf(manifest: unknown): number {
  const value = manifest && typeof manifest === 'object' ? (manifest as { upgrades?: unknown }).upgrades : undefined
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The defaults to write for a project at `from`, merged over the upgrades it has not had (the oldest value wins). */
export function defaultsToKeep(from: number): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>()
  // Newest first, so an older upgrade's value (what the project really had) overwrites a newer one's.
  for (let i = PROJECT_UPGRADES.length - 1; i >= Math.max(0, from); i--) {
    for (const [behavior, values] of Object.entries(PROJECT_UPGRADES[i]!.defaultsBefore)) out.set(behavior, { ...(out.get(behavior) ?? {}), ...values })
  }
  return out
}

/** Writes the missing settings into one behavior's params; how many it wrote. */
function fill(params: Record<string, unknown>, keep: Readonly<Record<string, unknown>>): number {
  let n = 0
  for (const [key, value] of Object.entries(keep)) {
    if (Object.hasOwn(params, key)) continue
    params[key] = value
    n++
  }
  return n
}

/** A reusable object copy's change that adds a whole behavior: "behaviors.Health" or "part/path:behaviors.Health". */
const WHOLE_BEHAVIOR_CHANGE = /(?:^|:)behaviors\.([^.]+)$/

/**
 * Writes the old defaults into every behavior of a scene or reusable object file's JSON (in place):
 * entities' `components.behaviors`, and behaviors a reusable object's copy adds in its `changes`.
 * Returns how many settings it wrote (0: the file stays as it is).
 */
export function keepOldDefaults(json: unknown, keep: ReadonlyMap<string, Readonly<Record<string, unknown>>>): number {
  if (!keep.size) return 0
  let written = 0
  const visit = (value: unknown, depth: number): void => {
    if (depth > 64) return
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1)
      return
    }
    if (!isRecord(value)) return
    const components = value.components
    if (isRecord(components)) {
      const behaviors = components.behaviors
      if (isRecord(behaviors)) {
        for (const [name, params] of Object.entries(behaviors)) {
          const old = keep.get(name)
          if (old && isRecord(params)) written += fill(params, old)
        }
      }
      const copyOf = components.copyOf
      if (isRecord(copyOf) && isRecord(copyOf.changes)) {
        for (const [key, params] of Object.entries(copyOf.changes)) {
          const old = keep.get(WHOLE_BEHAVIOR_CHANGE.exec(key)?.[1] ?? '')
          if (old && isRecord(params)) written += fill(params, old)
        }
      }
    }
    for (const child of Object.values(value)) visit(child, depth + 1)
  }
  visit(json, 0)
  return written
}
