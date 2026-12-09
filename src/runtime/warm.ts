/**
 * What a scene will use the first time something happens in it (a coin
 * picked up, an enemy defeated, the first landing), so it can be made ready
 * while the scene loads instead of freezing the game at that moment: the
 * first spawn of an effect builds its particle textures and compiles its
 * shader (70-80 ms in a platformer's first coin), the first play of a sound
 * decodes or renders it.
 *
 * Read from the scene, so it is the same for every game: effect components,
 * every behavior parameter that names a sound (`type: 'sound'`) or an
 * effect (`type: 'effect'`, or text naming a built-in effect or an
 * `.effect.json` path, defaults included), and what the engine's own behaviors spawn by themselves
 * (footstep dust, jump and landing sounds). Capped, so a scene with hundreds
 * of objects warms what matters first and its start stays quick.
 */
import { isEffectPath } from '@shared/effects/format'
import { BUILTIN_EFFECT_IDS } from '@shared/effects/library'
import type { BehaviorInfo } from '@shared/behavior'
import { resolveParams } from '@shared/behavior'
import type { SceneDoc } from '@shared/scene'

/** At most this many effects are warmed per scene (each is a few ms of loading, its shader compiles in the background). */
export const WARM_EFFECT_LIMIT = 16
/** At most this many sounds are decoded ahead per scene. */
export const WARM_SOUND_LIMIT = 32

/** Effects and sounds the engine's behaviors play by themselves (not named in a parameter). */
export const BUILTIN_BEHAVIOR_USES: Readonly<Record<string, { effects?: readonly string[]; sounds?: readonly string[] }>> = {
  PlatformerCharacter: { effects: ['jump-dust', 'land-dust'], sounds: ['jump', 'land', 'hurt'] },
  ThirdPersonCharacter: { effects: ['footstep-dust'], sounds: ['jump', 'land'] },
  FirstPersonCharacter: { sounds: ['jump', 'land'] },
  TopDownCharacter: { sounds: ['hurt'] },
  Patroller: { sounds: ['hit'] },
  Breakable: { sounds: ['builtin:hit'] },
  Chest: { sounds: ['builtin:power-up'] },
  Door: { sounds: ['builtin:thud'] },
}

const BUILTIN_EFFECTS = new Set(BUILTIN_EFFECT_IDS)

/** A string that names an effect: a built-in ("magic-sparkle", "builtin:explosion") or a project effect file. */
export function namesEffect(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false
  if (value.startsWith('builtin:')) return BUILTIN_EFFECTS.has(value.slice(8))
  return BUILTIN_EFFECTS.has(value) || isEffectPath(value)
}

export interface WarmList {
  /** Effect names as behaviors spawn them ("magic-sparkle", "effects/zap.effect.json"), most used first. */
  effects: string[]
  /** Sound names as behaviors play them ("builtin:coin", "jump"), most used first. */
  sounds: string[]
}

/**
 * The effects and sounds a scene's objects will use, most used first (so the
 * cap keeps the ones many objects share), at most the limits.
 */
export function sceneWarmList(doc: Pick<SceneDoc, 'entities'>, behaviorInfo: (name: string) => BehaviorInfo | undefined, limits = { effects: WARM_EFFECT_LIMIT, sounds: WARM_SOUND_LIMIT }): WarmList {
  const effects = new Map<string, number>()
  const sounds = new Map<string, number>()
  const add = (to: Map<string, number>, name: string) => to.set(name, (to.get(name) ?? 0) + 1)
  for (const entity of doc.entities) {
    if (entity.enabled === false) continue
    const components = entity.components as Record<string, unknown>
    const effect = components.effect as { effect?: unknown } | undefined
    if (effect && typeof effect.effect === 'string' && effect.effect) add(effects, effect.effect)
    const behaviors = components.behaviors as Record<string, Record<string, unknown> | undefined> | undefined
    for (const [name, stored] of Object.entries(behaviors ?? {})) {
      const own = BUILTIN_BEHAVIOR_USES[name]
      for (const e of own?.effects ?? []) add(effects, e)
      for (const s of own?.sounds ?? []) add(sounds, s)
      const info = behaviorInfo(name)
      if (!info) continue
      const values = resolveParams(info, stored)
      for (const [key, spec] of Object.entries(info.params)) {
        const value = values[key]
        // Lists: each sound item, or each sound / effect-naming text field of each row.
        if (spec.type === 'list' && Array.isArray(value)) {
          for (const entry of value) {
            const cells = spec.fields ? Object.entries(spec.fields).map(([f, s]) => [s.type, (entry as Record<string, unknown>)[f]] as const) : [[spec.item?.type, entry] as const]
            for (const [type, cell] of cells) {
              if (typeof cell !== 'string' || !cell) continue
              if (type === 'sound') add(sounds, cell)
              else if ((type === 'string' || type === 'effect') && namesEffect(cell)) add(effects, cell)
            }
          }
          continue
        }
        if (typeof value !== 'string' || !value) continue
        if (spec.type === 'sound') add(sounds, value)
        else if ((spec.type === 'string' || spec.type === 'effect') && namesEffect(value)) add(effects, value)
      }
    }
  }
  const top = (m: Map<string, number>, n: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k)
  return { effects: top(effects, limits.effects), sounds: top(sounds, limits.sounds) }
}
