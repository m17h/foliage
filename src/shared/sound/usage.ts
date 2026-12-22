/**
 * Where a project's sounds are used, read from its files (the Sounds page; main/music/sound-uses
 * runs it over the project, main/music/code-uses reads the game code). Scenes, reusable objects,
 * effects, sequences, screens, data tables and recipes name sounds in fields the engine knows;
 * anything else that names a sound file counts too, so nothing that plays is left out.
 */
import type { Environment, SceneDoc } from '../scene'
import { isSongRef } from '../music/rendered'
import { isAudioPath, isBuiltinSound, isSoundPath, soundRef } from './format'
import { BUILTIN_SOUND_IDS, EFFECT_SOUNDS, footstepSound, SURFACES } from './library'
import { AMBIENCES, sceneAmbience, sceneSound, weatherSounds } from './scene'

export type SoundUseKind = 'music' | 'object' | 'behavior' | 'effect' | 'automatic' | 'timeline' | 'screen' | 'data' | 'sound' | 'code'

export interface SoundUse {
  /** `builtin:<id>` or a project path, as the game asks for it. */
  ref: string
  kind: SoundUseKind
  /** In plain words: "Music of Village", "Coin in Village (its effect)". */
  where: string
  /** The project file it is written in. */
  file: string
  line?: number
  /** The object, for scene files. */
  entity?: string
  /** Played by code that does not go through the engine: replacing the sound has no effect here. */
  direct?: boolean
}

/** A behavior on an object: its sounds are parameters, whose defaults only the editor knows. */
export interface BehaviorUse {
  behavior: string
  params: Record<string, unknown>
  object: string
  file: string
  entity: string
}

/** Code whose sound cannot be told by reading it. */
export interface UnclearSound {
  file: string
  line: number
  /** name: plays a sound whose name is worked out while the game runs. opens: opens such a file without the engine. made: makes sound itself (Web Audio). */
  why: 'name' | 'opens' | 'made'
  text: string
}

export interface SoundUses {
  uses: SoundUse[]
  behaviors: BehaviorUse[]
  unclear: UnclearSound[]
}

const BUILTIN = new Set<string>(BUILTIN_SOUND_IDS)
/** Behaviors whose feet are heard. */
const WALKERS = /^(?:PlatformerCharacter|TopDownCharacter|ThirdPersonCharacter|FirstPersonCharacter|Enemy|Patroller|Companion)$/

export const isSoundFile = (path: string): boolean => isSongRef(path) || isSoundPath(path) || isAudioPath(path)
const isProjectFile = (value: string): boolean => isSoundFile(value) && !/^(?:https?|data|blob):/i.test(value)
/** A project path as every list has it: forward slashes, nothing in front. */
export const cleanPath = (path: string): string => path.replaceAll('\\', '/').replace(/^\.?\//, '')

/** The sound a string names, where only a sound is expected ("coin" too). */
export function namedSound(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null
  const ref = soundRef(value)
  if (isBuiltinSound(ref)) return BUILTIN.has(ref.slice(8)) ? ref : null
  return isProjectFile(ref) ? cleanPath(ref) : null
}

/** The sound a built-in effect brings, by the effect's name as behaviors and code write it. */
export function effectSound(effect: unknown): string | null {
  return typeof effect === 'string' ? (EFFECT_SOUNDS[effect.replace(/^builtin:/, '')] ?? null) : null
}

type Json = Record<string, unknown>
type Add = (value: unknown, kind: SoundUseKind, where: string, more?: Partial<SoundUse>) => void
const object = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const baseName = (path: string): string => (path.split('/').pop() ?? path).replace(/\.[a-z]+\.json$/i, '').replace(/\.[^.]+$/, '')

/** The sounds one project document names. */
export function documentSounds(path: string, raw: unknown): { uses: SoundUse[]; behaviors: BehaviorUse[] } {
  const uses: SoundUse[] = []
  const behaviors: BehaviorUse[] = []
  const file = cleanPath(path)
  const doc = object(raw)
  const name = typeof doc.name === 'string' && doc.name ? doc.name : baseName(file)
  const add: Add = (value, kind, where, more = {}) => {
    const ref = namedSound(value)
    if (ref && !uses.some((u) => u.ref === ref && u.where === where && u.entity === more.entity)) uses.push({ ref, kind, where, file, ...more })
  }
  const kind = /\.([a-z]+)\.json$/i.exec(file)?.[1]?.toLowerCase()
  const scene = kind === 'scene'
  const places = scene || kind === 'object'

  if (places) {
    if (scene) sceneSounds(doc as unknown as SceneDoc, name, add)
    const automatic = !scene || !!sceneSound(doc.environment as Environment)?.automatic
    for (const item of list(doc.entities)) {
      const entity = object(item)
      const id = String(entity.id ?? '')
      const called = typeof entity.name === 'string' && entity.name ? entity.name : id
      const at = scene ? `${called} in ${name}` : `The reusable object ${name}`
      const here = { entity: id }
      const c = object(entity.components)
      add(object(c.sound).sound, 'object', at, here)
      const effect = object(c.effect)
      if (typeof effect.sound === 'string') add(effect.sound, 'effect', `${at} (its effect)`, here)
      else if (effect.sound !== false && automatic) add(effectSound(effect.effect), 'effect', `${at} (its effect)`, here)
      for (const [behavior, params] of Object.entries(object(c.behaviors))) behaviors.push({ behavior, params: object(params), object: at, file, entity: id })
      for (const link of list(c.links).map(object)) if (link.do === 'sound') add(link.value, 'object', `${at} (when ${String(link.when)})`, here)
      timeline(c.sequence, `${at} (its timeline)`, here, add)
    }
  } else if (kind === 'effect') add(doc.sound, 'effect', `The effect ${name}`)
  else if (kind === 'sound') for (const f of list(doc.files)) add(f, 'sound', `A version of the sound ${name}`)
  else if (kind === 'sequence') timeline(doc, `The timeline ${name}`, {}, add)
  // Audio made elsewhere that is a part of a song or sound.
  if (kind === 'sound' || kind === 'song') for (const part of list(doc.parts).map(object)) add(part.file, 'sound', `The part ${typeof part.name === 'string' ? part.name : ''} of ${name}`)

  if (kind === 'song' || kind === 'board') return { uses, behaviors }
  // Everything else that names one: screen buttons, table cells, components of the game's own.
  const other: [SoundUseKind, string] = kind === 'ui' ? ['screen', `The screen ${name}`] : kind === 'data' || kind === 'inventory' ? ['data', `The table ${name}`] : ['object', file]
  const known = new Set(uses.map((u) => u.ref))
  const walk = (value: unknown, key: string, holder: Json): void => {
    if (typeof value === 'string') {
      const expected = /sound|music|sfx|audio/i.test(key) || (holder.do === 'sound' && (key === 'id' || key === 'value'))
      const ref = expected || isProjectFile(value) ? namedSound(value) : null
      if (ref && !known.has(ref) && !/\n/.test(value)) add(ref, ...other)
    } else if (Array.isArray(value)) for (const item of value) walk(item, key, holder)
    else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        // The editor resolves behavior parameters with their defaults.
        if (!(k === 'behaviors' && places)) walk(v, k, value as Json)
      }
    }
  }
  walk(raw, '', {})
  return { uses, behaviors }
}

function timeline(raw: unknown, where: string, more: Partial<SoundUse>, add: Add): void {
  for (const track of list(object(raw).tracks)) {
    for (const key of list(object(track).keys).map(object)) add(key.do === 'sound' ? key.value : key.sound, 'timeline', where, more)
  }
}

/** What a scene plays by itself: its music, the ambience, the weather, steps. */
function sceneSounds(doc: SceneDoc, name: string, add: Add): void {
  const settings = sceneSound(doc.environment)
  if (!settings) return
  add(settings.music, 'music', `Music of ${name}`)
  const entities = list(doc.entities).map((e) => object(object(e).components))
  const terrain = entities.some((c) => !!c.terrain)
  const ambience = sceneAmbience(doc.environment, { mode: doc.mode, terrain, trees: terrain })
  if (ambience) for (const { sound } of [...AMBIENCES[ambience].beds, ...AMBIENCES[ambience].spots]) add(sound, 'automatic', `The ${ambience} ambience of ${name}`)
  if (!settings.automatic) return
  if (terrain) add('builtin:lapping', 'automatic', `The water's edge in ${name}, if it has water`)
  for (const { sound } of weatherSounds(doc.environment)) add(sound, 'automatic', `The weather of ${name}`)
  if (entities.some((c) => Object.keys(object(c.behaviors)).some((b) => WALKERS.test(b)))) {
    for (const surface of SURFACES) add(footstepSound(surface), 'automatic', `Steps on ${surface} in ${name}`)
  }
}
