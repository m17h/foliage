/**
 * Sequences: a short timeline for scene moments (a door opening with a
 * creak, a bridge lowering, a camera sweeping to a boss, a light flickering
 * on, a short cutscene). A Sequence is an ordinary scene object with a
 * `sequence` component: tracks, each one property of one object (found by
 * its id, so renaming never breaks it) or a cue lane (camera shots, sounds,
 * animations, actions, waits), with keys at times in seconds.
 *
 *   "sequence": { "length": 2, "tracks": [
 *     { "target": "door", "property": "rotation", "keys": [{ "time": 0.8, "value": [0, 90, 0], "ease": "backOut" }] },
 *     { "target": "door", "property": "sound", "keys": [{ "time": 0, "sound": "builtin:door" }] }
 *   ] }
 *
 * Value tracks (position, rotation in degrees, scale, visible, opacity,
 * color, light intensity and color, the screen fade) change between keys; a
 * key's `ease` is how the value arrives at it from the key before. Before
 * the first key the value is what the object had when the sequence started
 * (an implicit key at 0), so one key is enough for "open the door". Cue
 * tracks happen at their keys' times.
 *
 * Why a component and not a file: a sequence speaks about one scene's
 * objects (by id), so it lives with them; undo, saving, the AI's merging
 * edits, locks and links (the Sequence behavior's play/stop and its events)
 * come from the scene like every other component.
 *
 * Old projects may keep their own data under `sequence`: only a plain
 * object with a `tracks` list is read as a Sequence (see `SequenceFieldSchema`).
 */
import { z } from 'zod'
import { EASE_NAMES, easeNameOf } from '../tween/ease'
import { TRANSITION_KINDS, type TransitionKind } from '../transition/format'

export const SEQUENCE_KEY = 'sequence'

/** Longest sequence (seconds). */
export const SEQUENCE_MAX_SECONDS = 600
export const SEQUENCE_MAX_TRACKS = 100
export const SEQUENCE_MAX_KEYS = 500
/** Length of a new sequence, and of one with no length and no keys. */
export const SEQUENCE_DEFAULT_LENGTH = 3

export const SEQUENCE_PROPERTIES = [
  'position',
  'rotation',
  'scale',
  'visible',
  'opacity',
  'color',
  'dissolve',
  'light.intensity',
  'light.color',
  'fade',
  'camera',
  'sound',
  'animation',
  'action',
  'wait',
] as const
export type SequenceProperty = (typeof SEQUENCE_PROPERTIES)[number]

export type PropertyKind = 'vec3' | 'number' | 'color' | 'bool' | 'cue'

export interface PropertyInfo {
  /** Plain words (the timeline, the AI's messages). */
  label: string
  kind: PropertyKind
  /** Whether the track names an object: needed, optional (sound: where it plays from) or none (each key names its own). */
  target: 'needed' | 'optional' | 'none'
  /** Value tracks: the value's range. */
  min?: number
  max?: number
}

export const PROPERTY_INFO: Record<SequenceProperty, PropertyInfo> = {
  position: { label: 'Move', kind: 'vec3', target: 'needed' },
  rotation: { label: 'Turn', kind: 'vec3', target: 'needed' },
  scale: { label: 'Size', kind: 'vec3', target: 'needed' },
  visible: { label: 'Shown', kind: 'bool', target: 'needed' },
  opacity: { label: 'Opacity', kind: 'number', target: 'needed', min: 0, max: 1 },
  color: { label: 'Color', kind: 'color', target: 'needed' },
  dissolve: { label: 'Dissolve', kind: 'number', target: 'needed', min: 0, max: 1 },
  'light.intensity': { label: 'Light brightness', kind: 'number', target: 'needed', min: 0 },
  'light.color': { label: 'Light color', kind: 'color', target: 'needed' },
  fade: { label: 'Screen fade', kind: 'number', target: 'none', min: 0, max: 1 },
  camera: { label: 'Camera', kind: 'cue', target: 'none' },
  sound: { label: 'Sounds', kind: 'cue', target: 'optional' },
  animation: { label: 'Animation', kind: 'cue', target: 'needed' },
  action: { label: 'Actions', kind: 'cue', target: 'none' },
  wait: { label: 'Waits', kind: 'cue', target: 'none' },
}

/** Value tracks change between keys; cue tracks happen at their keys. */
export const isValueProperty = (p: SequenceProperty): boolean => PROPERTY_INFO[p].kind !== 'cue'

/** Other names people (and the AI) use for a property. */
export const PROPERTY_ALIASES: Record<string, SequenceProperty> = {
  move: 'position',
  turn: 'rotation',
  rotate: 'rotation',
  size: 'scale',
  shown: 'visible',
  visibility: 'visible',
  alpha: 'opacity',
  tint: 'color',
  disintegrate: 'dissolve',
  intensity: 'light.intensity',
  brightness: 'light.intensity',
  lightIntensity: 'light.intensity',
  lightColor: 'light.color',
  'screen-fade': 'fade',
  sounds: 'sound',
  clip: 'animation',
  actions: 'action',
  event: 'action',
  events: 'action',
  waits: 'wait',
}

export type Vec3Value = [number, number, number] | [number, number]
export type KeyValue = Vec3Value | number | string | boolean

/**
 * A key: when it happens and, by the track's kind, what it holds. Value
 * tracks: `value` and `ease`. Camera: `camera` (an object with a camera, or
 * "game" for the game's own), `follow` (a Path object) for `seconds`,
 * `lookAt`. Sound: `sound`, `volume`. Animation: `clip`, `loop`. Action: `do`
 * (a link action) on `target` with `value`, or `event` (a named moment for
 * code). Wait: `press` (an input action) or `event`.
 */
export interface SequenceKey {
  /** Seconds from the start. */
  time: number
  /** How the value arrives here from the key before (value tracks; a camera `follow`). Default "smooth". */
  ease?: string
  /** Set by hand in the editor: the AI's later edits keep it unless they say `force`. */
  hand?: boolean
  value?: KeyValue
  camera?: string
  follow?: string
  seconds?: number
  lookAt?: string | null
  sound?: string
  volume?: number
  clip?: string
  loop?: boolean
  do?: string
  target?: string
  event?: string
  press?: string
}

export interface SequenceTrack {
  /** The object (its id) this track changes; cue lanes without one name objects in their keys. */
  target?: string
  property: SequenceProperty
  keys: SequenceKey[]
  /** Screen fade: the color it fades to. Default black. */
  color?: string
  /** Screen fade: how it covers the view, as a scene transition does ("dissolve", "iris", "wipe", "pixelate", "shutter"); the value is how far. Default the fade. */
  style?: TransitionKind
}

export interface SequenceComponent {
  /** Seconds. Omitted: up to the last key. */
  length?: number
  /** Starts over at the end (a light flickering, a fan turning). Default false. */
  loop?: boolean
  tracks: SequenceTrack[]
}

// --- schema -----------------------------------------------------------------------------------

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
const hex = z.string().regex(HEX, 'Expected a hex color like "#ffcc88"')
const n = z.number()
const id = z.string().min(1).max(200)

const keyBase = {
  time: z.number().min(0).max(SEQUENCE_MAX_SECONDS),
  ease: z.string().min(1).max(40).optional(),
  hand: z.boolean().optional(),
}

const vec3 = z.union([z.tuple([n, n, n]), z.tuple([n, n])])

/** The key shape of each property. Fields that are not part of it are dropped (the file check says so). */
const KEY_SCHEMAS: Record<SequenceProperty, z.ZodType> = {
  position: z.object({ ...keyBase, value: vec3 }),
  rotation: z.object({ ...keyBase, value: vec3 }),
  scale: z.object({ ...keyBase, value: z.union([vec3, n.positive()]) }),
  visible: z.object({ time: keyBase.time, hand: keyBase.hand, value: z.boolean() }),
  opacity: z.object({ ...keyBase, value: n.min(0).max(1) }),
  color: z.object({ ...keyBase, value: hex }),
  dissolve: z.object({ ...keyBase, value: n.min(0).max(1) }),
  'light.intensity': z.object({ ...keyBase, value: n.min(0) }),
  'light.color': z.object({ ...keyBase, value: hex }),
  fade: z.object({ ...keyBase, value: n.min(0).max(1) }),
  camera: z
    .object({
      ...keyBase,
      camera: id.optional(),
      follow: id.optional(),
      seconds: n.positive().max(SEQUENCE_MAX_SECONDS).optional(),
      lookAt: id.nullable().optional(),
    })
    .refine((k) => k.camera !== undefined || k.follow !== undefined || k.lookAt !== undefined, 'A camera key needs `camera` (an object with a camera, or "game"), `follow` (a Path object) or `lookAt` (an object)'),
  sound: z.object({ time: keyBase.time, hand: keyBase.hand, sound: z.string().min(1).max(500), volume: n.min(0).max(4).optional() }),
  animation: z.object({ time: keyBase.time, hand: keyBase.hand, clip: z.string().min(1).max(200), loop: z.boolean().optional() }),
  action: z
    .object({
      time: keyBase.time,
      hand: keyBase.hand,
      do: z.string().min(1).max(40).optional(),
      target: z.string().max(200).optional(),
      value: z.union([z.string().max(2000), n, z.boolean()]).optional(),
      event: z.string().min(1).max(60).optional(),
    })
    .refine((k) => k.do !== undefined || k.event !== undefined, 'An action key needs `do` (an action, as in links: "open" on `target`, "message"...) or `event` (a name game code hears)'),
  wait: z
    .object({ time: keyBase.time, hand: keyBase.hand, press: z.string().min(1).max(40).optional(), event: z.string().min(1).max(60).optional() })
    .refine((k) => k.press !== undefined || k.event !== undefined, 'A wait key needs `press` (an input action, e.g. "interact") or `event` (a game event it waits for)'),
}

const propertyOf = (value: unknown): SequenceProperty | null => {
  if (typeof value !== 'string') return null
  if ((SEQUENCE_PROPERTIES as readonly string[]).includes(value)) return value as SequenceProperty
  return PROPERTY_ALIASES[value] ?? null
}

const TrackShape = z.object({
  target: id.optional(),
  property: z.string().min(1).max(40),
  keys: z.array(z.unknown()).max(SEQUENCE_MAX_KEYS).default([]),
  color: hex.optional(),
  style: z.enum(TRANSITION_KINDS).optional(),
})

/** The track's identity: one track per object and property (and one of each lane without an object). */
export function trackKey(track: { target?: string | null; property: string }): string {
  return `${track.target ?? ''}/${track.property}`
}

export const SequenceComponentSchema = z
  .object({
    length: z.number().positive().max(SEQUENCE_MAX_SECONDS).optional(),
    loop: z.boolean().optional(),
    tracks: z.array(TrackShape).max(SEQUENCE_MAX_TRACKS),
  })
  .transform((raw, ctx): SequenceComponent => {
    const tracks: SequenceTrack[] = []
    const seen = new Map<string, number>()
    raw.tracks.forEach((t, ti) => {
      const where = (...rest: (string | number)[]) => ['tracks', ti, ...rest]
      const property = propertyOf(t.property)
      if (!property) {
        ctx.issues.push({ code: 'custom', path: where('property'), message: `"${t.property}" is not a sequence property. Use one of: ${SEQUENCE_PROPERTIES.join(', ')}`, input: t.property })
        return
      }
      const info = PROPERTY_INFO[property]
      if (info.target === 'needed' && !t.target) ctx.issues.push({ code: 'custom', path: where('target'), message: `A ${property} track needs \`target\`: the id of the object it changes`, input: t })
      if (info.target === 'none' && t.target) ctx.issues.push({ code: 'custom', path: where('target'), message: `A ${property} track has no \`target\`${property === 'action' ? ': each key names its own' : property === 'camera' ? ': each key names its camera (`camera`), Path (`follow`) or what to look at (`lookAt`)' : ''}`, input: t.target })
      const key = trackKey({ target: info.target === 'none' ? undefined : t.target, property })
      if (seen.has(key)) {
        ctx.issues.push({ code: 'custom', path: where('property'), message: `There is already a ${property} track${t.target ? ` for "${t.target}"` : ''} (track ${seen.get(key)! + 1}): put these keys in that one`, input: t })
        return
      }
      seen.set(key, ti)
      const keys: SequenceKey[] = []
      t.keys.forEach((k, ki) => {
        const parsed = KEY_SCHEMAS[property].safeParse(k)
        if (!parsed.success) {
          for (const issue of parsed.error.issues) ctx.issues.push({ ...issue, path: where('keys', ki, ...issue.path.map((p) => (typeof p === 'symbol' ? String(p) : p))) } as never)
          return
        }
        const key = parsed.data as SequenceKey
        if (key.ease !== undefined && !easeNameOf(key.ease)) {
          ctx.issues.push({ code: 'custom', path: where('keys', ki, 'ease'), message: `There is no ease "${key.ease}". Eases: ${EASE_NAMES.join(', ')}`, input: key.ease })
          return
        }
        keys.push(dropUndefined(key))
      })
      const track: SequenceTrack = { ...(t.target && info.target !== 'none' ? { target: t.target } : {}), property, keys }
      if (property === 'fade' && t.color) track.color = t.color
      if (property === 'fade' && t.style && t.style !== 'fade') track.style = t.style
      tracks.push(track)
    })
    return { ...(raw.length !== undefined ? { length: raw.length } : {}), ...(raw.loop !== undefined ? { loop: raw.loop } : {}), tracks }
  })

function dropUndefined<T extends object>(value: T): T {
  const out = {} as T
  for (const [k, v] of Object.entries(value)) if (v !== undefined) (out as Record<string, unknown>)[k] = v
  return out
}

/** True for a value meant as a Sequence (a plain object with a `tracks` list). */
export function looksLikeSequence(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Array.isArray((value as { tracks?: unknown }).tracks)
}

/**
 * The scene's `sequence` field: a Sequence is checked (its mistakes are
 * reported); anything not meant as one stays untouched as custom data, so
 * projects that used the key for their own data keep loading.
 */
export const SequenceFieldSchema = z.unknown().transform((value, ctx) => {
  if (!looksLikeSequence(value)) return value
  const parsed = SequenceComponentSchema.safeParse(value)
  if (parsed.success) return parsed.data
  for (const issue of parsed.error.issues) ctx.issues.push({ ...issue, input: value } as never)
  return z.NEVER
})

/** The object's Sequence, or null when its `sequence` is missing or not a Sequence. */
export function sequenceOf(components: Record<string, unknown> | undefined | null): SequenceComponent | null {
  const value = components?.[SEQUENCE_KEY]
  if (!looksLikeSequence(value)) return null
  const parsed = SequenceComponentSchema.safeParse(value)
  return parsed.success ? inTimeOrder(parsed.data) : null
}

/**
 * Keys in time order (keys at the same time keep their order: a cut and a sound at once). The scene
 * keeps them as written; everything that plays or edits a sequence reads it through here.
 */
export function inTimeOrder(sequence: SequenceComponent): SequenceComponent {
  let sorted = true
  for (const t of sequence.tracks) for (let i = 1; i < t.keys.length; i++) if (t.keys[i]!.time < t.keys[i - 1]!.time) sorted = false
  if (sorted) return sequence
  return { ...sequence, tracks: sequence.tracks.map((t) => ({ ...t, keys: [...t.keys].sort((a, b) => a.time - b.time) })) }
}

/** Checks a sequence; the first problems in plain words. */
export function validateSequence(value: unknown): { ok: true; sequence: SequenceComponent } | { ok: false; error: string } {
  const parsed = SequenceComponentSchema.safeParse(value)
  if (parsed.success) return { ok: true, sequence: inTimeOrder(parsed.data) }
  return { ok: false, error: parsed.error.issues.slice(0, 6).map((i) => `${i.path.map(String).join('.') || '(sequence)'}: ${i.message}`).join('; ') }
}

/** The last key's time (0 without keys). */
export function lastKeyTime(sequence: Pick<SequenceComponent, 'tracks'>): number {
  let last = 0
  for (const track of sequence.tracks) for (const key of track.keys) if (key.time > last) last = key.time
  return last
}

/** How long the sequence plays: its `length`, else up to its last key (a camera follow counts to its end). */
export function sequenceLength(sequence: Pick<SequenceComponent, 'length' | 'tracks'>): number {
  if (sequence.length !== undefined && sequence.length > 0) return sequence.length
  let last = lastKeyTime(sequence)
  for (const track of sequence.tracks) if (track.property === 'camera') for (const key of track.keys) if (key.follow && key.seconds) last = Math.max(last, key.time + key.seconds)
  return last > 0 ? last : SEQUENCE_DEFAULT_LENGTH
}

/** A new, empty sequence. */
export function defaultSequence(length = SEQUENCE_DEFAULT_LENGTH): SequenceComponent {
  return { length, tracks: [] }
}

/** Object ids a sequence names (track targets and the objects its keys name). */
export function sequenceTargets(sequence: SequenceComponent): string[] {
  const out = new Set<string>()
  for (const track of sequence.tracks) {
    if (track.target) out.add(track.target)
    for (const key of track.keys) {
      if (track.property === 'camera') {
        if (key.camera && key.camera !== 'game') out.add(key.camera)
        if (key.follow) out.add(key.follow)
        if (key.lookAt) out.add(key.lookAt)
      } else if (track.property === 'action' && key.target && key.target !== 'self' && key.target !== 'player') out.add(key.target)
    }
  }
  return [...out]
}

/** What a missing or unfit object does to a track, in plain words (the timeline and the AI). */
export interface SequenceProblem {
  /** Index of the track (-1: the sequence itself). */
  track: number
  /** The key, when it is one key's. */
  key?: number
  message: string
}

/** What the check needs of a scene object. */
export interface SequenceCheckEntity {
  id: string
  name: string
  components: Record<string, unknown>
}

/**
 * Tracks and keys whose objects are missing, or that can't do what the
 * track asks (a light track on an object without a light, a camera cut to an
 * object without a camera, a follow of an object without a path). The game
 * skips them (nothing breaks); the timeline shows them and the AI reads them.
 */
export function checkSequence(sequence: SequenceComponent, entities: readonly SequenceCheckEntity[]): SequenceProblem[] {
  const byId = new Map(entities.map((e) => [e.id, e]))
  const out: SequenceProblem[] = []
  const missing = (idText: string) => `there is no object "${idText}" in this scene`
  sequence.tracks.forEach((track, ti) => {
    const info = PROPERTY_INFO[track.property]
    if (track.target && track.target !== 'self') {
      const e = byId.get(track.target)
      if (!e) {
        out.push({ track: ti, message: `${info.label}: ${missing(track.target)}` })
        return
      }
      const c = e.components
      if ((track.property === 'light.intensity' || track.property === 'light.color') && !c.light) out.push({ track: ti, message: `${info.label}: “${e.name}” has no light` })
      if ((track.property === 'color' || track.property === 'opacity') && !c.sprite && !c.mesh && !c.model) out.push({ track: ti, message: `${info.label}: “${e.name}” has no picture, shape or model to change` })
      if (track.property === 'animation' && !c.sprite && !c.model) out.push({ track: ti, message: `${info.label}: “${e.name}” has no sprite or model to animate` })
    }
    track.keys.forEach((key, ki) => {
      if (track.property === 'camera') {
        if (key.camera && key.camera !== 'game') {
          const e = byId.get(key.camera)
          if (!e) out.push({ track: ti, key: ki, message: `Camera at ${key.time}s: ${missing(key.camera)}` })
          else if (!e.components.camera) out.push({ track: ti, key: ki, message: `Camera at ${key.time}s: “${e.name}” has no camera` })
        }
        if (key.follow) {
          const e = byId.get(key.follow)
          if (!e) out.push({ track: ti, key: ki, message: `Camera at ${key.time}s: ${missing(key.follow)}` })
          else if (!looksLikePathValue(e.components.path)) out.push({ track: ti, key: ki, message: `Camera at ${key.time}s: “${e.name}” is not a Path` })
        }
        if (key.lookAt && !byId.has(key.lookAt)) out.push({ track: ti, key: ki, message: `Camera at ${key.time}s looks at ${missing(key.lookAt)}` })
      }
      if (track.property === 'action' && key.target && key.target !== 'self' && key.target !== 'player' && !byId.has(key.target) && !entities.some((e) => e.name === key.target)) {
        out.push({ track: ti, key: ki, message: `Action at ${key.time}s acts on ${missing(key.target)}` })
      }
    })
  })
  return out
}

const looksLikePathValue = (v: unknown) => !!v && typeof v === 'object' && Array.isArray((v as { points?: unknown }).points)
