/**
 * "What the sequence shows at time t": pure, shared by the runtime's player
 * (runtime/sequence.ts) and the editor's preview (renderer/sequences), so
 * scrubbing in the editor shows exactly what the game plays.
 *
 * Value tracks: before the first key the value goes from what the object
 * had when the sequence started (`base`, an implicit key at 0) to the first
 * key; between keys it goes from one to the next with the later key's ease
 * ("how it arrives"); after the last key it holds. `visible` holds each
 * value until the next key. Colors mix in RGB; rotations are degrees per
 * axis (so 0 to 720 spins twice).
 *
 * Cue tracks: keys happen when the playhead passes them (`keysPassed`);
 * the camera's shot at any time comes from every key up to then (`shotAt`).
 */
import { easeFunction } from '../tween/ease'
import { PROPERTY_INFO, type KeyValue, type SequenceKey, type SequenceTrack } from './format'

export type Vec3 = [number, number, number]
/** A track's value in its full form: vec3 tracks always 3 numbers, colors "#rrggbb". */
export type FullValue = Vec3 | number | string | boolean

const clamp01 = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t)

/** "#abc" / "#aabbcc" -> [r, g, b] 0..1 (black for anything else). */
export function hexToRgb(hex: string): Vec3 {
  let h = hex.trim().replace(/^#/, '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const v = /^[0-9a-f]{6}$/i.test(h) ? parseInt(h, 16) : 0
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]
}

export function rgbToHex(rgb: readonly number[]): string {
  const c = (x: number) => Math.round(clamp01(x) * 255).toString(16).padStart(2, '0')
  return `#${c(rgb[0]!)}${c(rgb[1]!)}${c(rgb[2]!)}`
}

/**
 * A key's value in full: [x, y] gets z from `base` (2D: depth stays), one
 * number for scale is every axis, colors are "#rrggbb".
 */
export function fullValue(track: Pick<SequenceTrack, 'property'>, value: KeyValue | undefined, base?: FullValue): FullValue {
  const kind = PROPERTY_INFO[track.property].kind
  if (kind === 'vec3') {
    const b = Array.isArray(base) ? (base as Vec3) : ([0, 0, 0] as Vec3)
    if (typeof value === 'number') return [value, value, value]
    if (Array.isArray(value)) return [Number(value[0] ?? b[0]), Number(value[1] ?? b[1]), value.length > 2 ? Number(value[2]) : b[2]]
    return [b[0], b[1], b[2]]
  }
  if (kind === 'color') return typeof value === 'string' ? rgbToHex(hexToRgb(value)) : typeof base === 'string' ? base : '#ffffff'
  if (kind === 'bool') return typeof value === 'boolean' ? value : typeof base === 'boolean' ? base : true
  if (typeof value === 'number') return value
  return typeof base === 'number' ? base : track.property === 'fade' ? 0 : 1
}

/** `a` to `b` by `u` (past 0..1 for overshooting eases), for a track's kind. */
export function mixValues(track: Pick<SequenceTrack, 'property'>, a: FullValue, b: FullValue, u: number): FullValue {
  const kind = PROPERTY_INFO[track.property].kind
  if (kind === 'bool') return u >= 1 ? b : a
  if (kind === 'vec3') {
    const x = a as Vec3
    const y = b as Vec3
    return [x[0] + (y[0] - x[0]) * u, x[1] + (y[1] - x[1]) * u, x[2] + (y[2] - x[2]) * u]
  }
  if (kind === 'color') {
    const x = hexToRgb(a as string)
    const y = hexToRgb(b as string)
    return rgbToHex([x[0] + (y[0] - x[0]) * u, x[1] + (y[1] - x[1]) * u, x[2] + (y[2] - x[2]) * u])
  }
  const v = (a as number) + ((b as number) - (a as number)) * u
  const info = PROPERTY_INFO[track.property]
  // Overshooting eases may go past a range's edge (opacity below 0): kept in range.
  return info.min !== undefined || info.max !== undefined ? Math.min(info.max ?? Infinity, Math.max(info.min ?? -Infinity, v)) : v
}

/** Eased progress from key `a` (at `ta`) to key `to` at `t`. */
function arrive(to: SequenceKey, ta: number, t: number): number {
  const span = to.time - ta
  if (span <= 0) return 1
  const fn = easeFunction(to.ease) ?? easeFunction('smooth')!
  return fn(clamp01((t - ta) / span))
}

/**
 * A value track at `t` seconds. `base` is the value the object had when
 * the sequence started (the implicit key at 0); without one, the first
 * key's value holds before it. Null for a track without keys.
 */
export function valueAt(track: SequenceTrack, t: number, base?: FullValue): FullValue | null {
  const keys = track.keys
  if (!keys.length) return base ?? null
  const first = keys[0]!
  const firstValue = fullValue(track, first.value, base)
  if (t < first.time) {
    if (base === undefined || first.time <= 0) return firstValue
    if (track.property === 'visible') return base
    return mixValues(track, base, firstValue, arrive(first, 0, Math.max(0, t)))
  }
  // The last key at or before t.
  let i = 0
  for (let k = keys.length - 1; k >= 0; k--) {
    if (keys[k]!.time <= t) {
      i = k
      break
    }
  }
  const from = keys[i]!
  const fromValue = i === 0 ? firstValue : fullValue(track, from.value, base)
  const next = keys[i + 1]
  if (!next || track.property === 'visible') return fromValue
  return mixValues(track, fromValue, fullValue(track, next.value, base), arrive(next, from.time, t))
}

/**
 * Indexes of the keys the playhead passes going from `from` to `to`
 * (after `from`, up to and including `to`). Pass -1 for `from` at the start
 * so keys at 0 happen.
 */
export function keysPassed(track: Pick<SequenceTrack, 'keys'>, from: number, to: number): number[] {
  const out: number[] = []
  if (to <= from) return out
  track.keys.forEach((k, i) => {
    if (k.time > from && k.time <= to) out.push(i)
  })
  return out
}

/** The last key at or before `t` (-1: none yet). */
export function lastKeyAt(track: Pick<SequenceTrack, 'keys'>, t: number): number {
  let found = -1
  track.keys.forEach((k, i) => {
    if (k.time <= t) found = i
  })
  return found
}

/** Where the camera is at a time, from the camera track's keys up to then. */
export interface CameraShot {
  /**
   * 'game': the game's own camera (no key yet, or `camera: "game"`);
   * 'object': looking through a camera object; 'own': the sequence's own
   * camera, starting where the game's camera was (a `follow` or `lookAt`
   * without a camera object).
   */
  mode: 'game' | 'object' | 'own'
  /** The camera object ('object'). */
  camera?: string
  /** The Path it travels along, and how far (0..1 of the path, eased). */
  follow?: string
  along?: number
  /** The object it keeps turned to (null: none). */
  lookAt?: string | null
  /** Index of the key the shot comes from. */
  key: number
}

/**
 * The camera track's shot at `t`. Each key changes what it names: `camera`
 * cuts (and ends a follow), `follow` travels a Path over `seconds` (default:
 * until the next key, else the end) and stays at its end after, `lookAt`
 * turns to an object (null stops). `camera: "game"` hands the view back.
 */
export function shotAt(track: Pick<SequenceTrack, 'keys'>, t: number, length: number): CameraShot {
  const shot: CameraShot = { mode: 'game', key: -1 }
  const keys = track.keys
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]!
    if (k.time > t) break
    shot.key = i
    if (k.camera !== undefined) {
      delete shot.follow
      delete shot.along
      if (k.camera === 'game') {
        shot.mode = 'game'
        delete shot.camera
        delete shot.lookAt
      } else {
        shot.mode = 'object'
        shot.camera = k.camera
      }
    }
    if (k.follow) {
      if (shot.mode === 'game') shot.mode = 'own'
      shot.follow = k.follow
      const next = keys.slice(i + 1).find((x) => x.time > k.time)
      const seconds = k.seconds ?? Math.max(0, (next ? next.time : length) - k.time)
      const fn = easeFunction(k.ease) ?? easeFunction('smooth')!
      shot.along = seconds > 0 ? fn(clamp01((t - k.time) / seconds)) : 1
    }
    if (k.lookAt !== undefined) {
      if (k.lookAt !== null && shot.mode === 'game') shot.mode = 'own'
      shot.lookAt = k.lookAt
    }
  }
  return shot
}

/** The animation a track shows at `t`: the last clip started, and how far into it. */
export function clipAt(track: Pick<SequenceTrack, 'keys'>, t: number): { clip: string; loop: boolean; time: number; key: number } | null {
  const i = lastKeyAt(track, t)
  if (i < 0) return null
  const k = track.keys[i]!
  if (!k.clip) return null
  return { clip: k.clip, loop: k.loop ?? false, time: t - k.time, key: i }
}

/** A time inside the sequence: wrapped when it loops, else held at the ends. */
export function sequenceTime(t: number, length: number, loop: boolean): number {
  if (!(length > 0)) return 0
  if (loop) {
    const w = t % length
    return w < 0 ? w + length : w
  }
  return Math.min(length, Math.max(0, t))
}
