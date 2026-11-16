/**
 * After the AI makes something, where it now lives and how to change it by
 * hand: "Knight: how it moves is on its card (Inspector, Top Down
 * Character)". Compares the scene before and after a turn; a line can take
 * the person there (select the object, open its card). This is how people
 * learn that every piece the AI makes is theirs to adjust. Pure.
 */
import type { Entity, SceneDoc } from '@shared/scene'
import { humanizeBehaviorName } from '@/panels/inspector/behavior-model'

export interface WhereLine {
  /** What to say. */
  text: string
  /** The object to select (none: the scene's own settings). */
  entityId: string | null
  /** The inspector card or section to open there ("Top Down Character", "Look"). */
  section: string
}

/** What a part of an object is called in the inspector, and what people change there. */
const PARTS: [key: string, section: string, what: string][] = [
  ['sprite', 'Sprite', 'its picture and animation'],
  ['model', 'Model', 'its model and animations'],
  ['effect', 'Effect', 'how much of the effect plays'],
  ['light', 'Light', 'its brightness and color'],
  ['sound', 'Sound', 'how loud it is'],
  ['terrain', 'Terrain', 'its brushes'],
  ['mesh', 'Shape', 'its shape and material'],
  ['body', 'Physics', 'how it falls and is pushed'],
]

/** What people tune on the engine's own behavior cards. */
const CARD_WORDS: Record<string, string> = {
  PlatformerCharacter: 'how it runs and jumps',
  TopDownCharacter: 'how it moves',
  ThirdPersonCharacter: 'how it moves',
  FirstPersonCharacter: 'how it moves',
  Patroller: 'how it patrols and chases',
  Wanderer: 'how it wanders',
  FollowCamera2D: 'how the camera follows',
  ThirdPersonCamera: 'how the camera follows',
  Spawner: 'what it spawns and how often',
  MovingPlatform: 'how it moves',
}

const behaviorsOf = (e: Entity) => Object.keys((e.components.behaviors ?? {}) as Record<string, unknown>)

/** The line for one object: its first behavior card, else its main part. */
function lineFor(entity: Entity, made: boolean): WhereLine | null {
  const name = entity.name || 'The new object'
  const behavior = behaviorsOf(entity)[0]
  if (behavior) {
    const card = humanizeBehaviorName(behavior)
    const what = CARD_WORDS[behavior] ?? 'its settings'
    return { text: `${name}: ${what} is on its card (Inspector, ${card}).`, entityId: entity.id, section: card }
  }
  for (const [key, section, what] of PARTS) {
    if ((entity.components as Record<string, unknown>)[key]) {
      return { text: `${name}${made ? '' : ' changed'}: ${what} ${what.startsWith('how') ? 'is' : 'are'} in Inspector, ${section}.`, entityId: entity.id, section }
    }
  }
  return null
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Where the things a turn made or changed live, most important first, at most `limit` lines. */
export function whereItLives(before: SceneDoc | null, after: SceneDoc | null, limit = 3): WhereLine[] {
  if (!after) return []
  const old = new Map((before?.entities ?? []).map((e) => [e.id, e]))
  const fresh = after.entities.filter((e) => !old.has(e.id))
  const freshIds = new Set(fresh.map((e) => e.id))
  // Things the person thinks of as one: an object and not its parts.
  const roots = fresh.filter((e) => !e.parent || !freshIds.has(e.parent))
  // Objects with a behavior first: they are what people want to tune.
  roots.sort((a, b) => Number(behaviorsOf(b).length > 0) - Number(behaviorsOf(a).length > 0))
  const lines: WhereLine[] = []
  for (const e of roots) {
    const line = lineFor(e, true)
    if (line) lines.push(line)
  }
  if (roots.length > lines.length + 2) lines.push({ text: `${roots.length} new objects in all: they are in the Objects panel.`, entityId: null, section: 'Objects' })
  for (const e of after.entities) {
    const was = old.get(e.id)
    if (!was || same(was.components, e.components)) continue
    const line = lineFor(e, false)
    if (line && !lines.some((l) => l.entityId === e.id)) lines.push(line)
  }
  if (before && !same(before.environment, after.environment)) {
    lines.push({ text: 'The scene’s look changed: its mood, weather and light are in Inspector, Look (select nothing).', entityId: null, section: 'Look' })
  }
  return lines.slice(0, limit)
}
