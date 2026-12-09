/**
 * Pose evaluation: what every part does at a given frame of an animation.
 * Pure and deterministic.
 *
 * Poses and per-part tracks are merged into one key list per part and
 * property (a track key at the same frame as a pose wins). Numbers are
 * interpolated with the easing of the key they leave; variants, visibility
 * and draw order hold until the next key. Loops wrap: between the last key
 * and the end, values travel back to the first key.
 */
import { NUMERIC_PROPS, type Vec2, type RigAnimation, type RigDoc, type RigEase, type RigKeyValue, type RigPart, type RigProp } from './format'
import { parseHex } from './image'

/** A part's animated state: offsets and factors on top of its rest values. */
export interface PartState {
  /** Offset from the rest position (pixels, in the parent's frame). */
  x: number
  y: number
  /** Added to the rest rotation (degrees). */
  rot: number
  /** Multiplied with the rest scale. */
  sx: number
  sy: number
  /** Squash (> 0) or stretch (< 0), keeping the area. */
  squash: number
  /** Absolute rotation on screen (degrees), or null to follow the parents. */
  worldRot: number | null
  /** IK target for the end of this part (relative to the origin), or null. */
  reach: Vec2 | null
  /** Bend direction of the IK middle joint. */
  bend: number
  /** Variant shown; null shows the part's image. */
  variant: string | null
  visible: boolean
  order: number
  /** Tint multiplied with the part, or null. */
  tint: string | null
  opacity: number
  /** 0..1 mix towards white. */
  flash: number
  /** Arc of the smear drawn behind the part (degrees). */
  smear: number
  /** Breathing of a part that flexes, -1 (out) .. 1 (in); set by the motion of `flex.breathe`, not by keys. */
  breath?: number
}

/** Part name -> state, for every part of the rig. */
export type Pose = Record<string, PartState>

export function restState(part: RigPart): PartState {
  return { x: 0, y: 0, rot: 0, sx: 1, sy: 1, squash: 0, worldRot: null, reach: null, bend: 1, variant: part.variant ?? null, visible: part.visible, order: part.order, tint: part.tint ?? null, opacity: 1, flash: 0, smear: 0 }
}

export function restPose(rig: Pick<RigDoc, 'parts'>): Pose {
  const pose: Pose = {}
  for (const part of rig.parts) pose[part.name] = restState(part)
  return pose
}

export function ease(kind: RigEase, t: number): number {
  const u = Math.min(1, Math.max(0, t))
  switch (kind) {
    case 'linear':
      return u
    case 'step':
      return 0
    case 'smooth':
      return 0.5 - 0.5 * Math.cos(Math.PI * u)
    case 'in':
      return u * u
    case 'out':
      return 1 - (1 - u) * (1 - u)
    case 'inOut':
      return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2
    case 'back': {
      const c1 = 1.70158
      const c3 = c1 + 1
      return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2)
    }
  }
}

interface Key {
  f: number
  v: RigKeyValue
  ease: RigEase
}

/** Merged key lists of an animation, cached per animation object. */
type Merged = Map<string, Map<RigProp, Key[]>>
const mergedCache = new WeakMap<RigAnimation, Merged>()

export function mergedKeys(anim: RigAnimation): Merged {
  const cached = mergedCache.get(anim)
  if (cached) return cached
  const out: Merged = new Map()
  const put = (part: string, prop: RigProp, key: Key) => {
    let props = out.get(part)
    if (!props) out.set(part, (props = new Map()))
    let keys = props.get(prop)
    if (!keys) props.set(prop, (keys = []))
    const at = keys.findIndex((k) => k.f === key.f)
    if (at >= 0) keys[at] = key
    else keys.push(key)
  }
  for (const pose of anim.poses) {
    for (const [part, values] of Object.entries(pose.parts)) {
      for (const [prop, v] of Object.entries(values) as [RigProp, RigKeyValue | undefined][]) {
        if (v !== undefined) put(part, prop, { f: pose.f, v, ease: pose.ease ?? anim.ease })
      }
    }
  }
  for (const [part, props] of Object.entries(anim.tracks)) {
    for (const [prop, keys] of Object.entries(props) as [RigProp, [number, RigKeyValue, RigEase?][]][]) {
      for (const k of keys) put(part, prop, { f: k[0], v: k[1], ease: k[2] ?? anim.ease })
    }
  }
  for (const props of out.values()) for (const keys of props.values()) keys.sort((a, b) => a.f - b.f)
  mergedCache.set(anim, out)
  return out
}

function mixColor(a: string, b: string, t: number): string {
  const ca = parseHex(a)
  const cb = parseHex(b)
  const hex = (n: number) => Math.round(n).toString(16).padStart(2, '0')
  return `#${hex(ca[0] + (cb[0] - ca[0]) * t)}${hex(ca[1] + (cb[1] - ca[1]) * t)}${hex(ca[2] + (cb[2] - ca[2]) * t)}`
}

/** Value of one key list at frame `t`. */
function sample(keys: Key[], t: number, prop: RigProp, length: number, loop: boolean): RigKeyValue {
  const first = keys[0]!
  if (keys.length === 1 && !((prop === 'smear' || prop === 'flash') && t < first.f)) return first.v
  let from: Key
  let to: Key
  let fromF: number
  let toF: number
  if (t < first.f) {
    // One-off effects (a smear, a flash) are off until their first key.
    if (prop === 'smear' || prop === 'flash') return 0
    if (!loop) return first.v
    from = keys[keys.length - 1]!
    to = first
    fromF = from.f - length
    toF = first.f
  } else {
    let i = keys.length - 1
    while (i > 0 && keys[i]!.f > t) i--
    from = keys[i]!
    fromF = from.f
    if (i === keys.length - 1) {
      if (!loop) return from.v
      to = first
      toF = first.f + length
    } else {
      to = keys[i + 1]!
      toF = to.f
    }
  }
  const span = toF - fromF
  if (span <= 1e-9) return to.v
  const u = ease(from.ease, (t - fromF) / span)
  if ((NUMERIC_PROPS as readonly string[]).includes(prop) && typeof from.v === 'number' && typeof to.v === 'number') return from.v + (to.v - from.v) * u
  if (prop === 'reach' && Array.isArray(from.v) && Array.isArray(to.v)) return [from.v[0] + (to.v[0] - from.v[0]) * u, from.v[1] + (to.v[1] - from.v[1]) * u]
  if (prop === 'tint' && typeof from.v === 'string' && typeof to.v === 'string' && from.ease !== 'step') return mixColor(from.v, to.v, u)
  // Held values switch when the next key is reached.
  return u >= 1 ? to.v : from.v
}

/**
 * Pose of a rig at frame `t` of an animation (fractional frames are fine;
 * loops wrap `t` into 0..frames). Parts the animation does not mention stay
 * at rest; keys for parts the rig does not have are ignored.
 */
export function evaluate(rig: Pick<RigDoc, 'parts'>, anim: RigAnimation | null, t: number): Pose {
  const pose = restPose(rig)
  if (!anim) return pose
  const length = Math.max(1, anim.frames)
  const time = anim.loop ? ((t % length) + length) % length : Math.max(0, t)
  const merged = mergedKeys(anim)
  for (const part of rig.parts) {
    const props = merged.get(part.name)
    if (!props) continue
    const state = pose[part.name]!
    for (const [prop, keys] of props) {
      if (!keys.length) continue
      const v = sample(keys, time, prop, length, anim.loop)
      switch (prop) {
        case 'variant':
          state.variant = typeof v === 'string' && v ? v : null
          break
        case 'visible':
          state.visible = v === true
          break
        case 'tint':
          state.tint = typeof v === 'string' ? v : null
          break
        case 'reach':
          state.reach = Array.isArray(v) ? [v[0], v[1]] : null
          break
        case 'worldRot':
          state.worldRot = typeof v === 'number' ? v : null
          break
        default:
          if (typeof v === 'number') state[prop] = v
      }
    }
  }
  return pose
}

/** Events that fire when frame `frame` is shown. */
export function eventsAt(anim: RigAnimation, frame: number): string[] {
  return anim.events.filter(([f]) => f === frame).map(([, name]) => name)
}

/** Part names an animation mentions that the rig does not have. */
export function unknownParts(rig: Pick<RigDoc, 'parts'>, anim: RigAnimation): string[] {
  const names = new Set(rig.parts.map((p) => p.name))
  return [...mergedKeys(anim).keys()].filter((name) => !names.has(name))
}

/**
 * Pose of a frame of an animation that may play `over` another one: the
 * base animation runs at its own fps (time = frame / fps) and loops; the
 * layer's parts replace the base's.
 */
export function evaluateLayered(rig: Pick<RigDoc, 'parts'>, anim: RigAnimation, frame: number, animations: Record<string, RigAnimation>, depth = 0): Pose {
  const top = evaluate(rig, anim, frame)
  const baseAnim = anim.over ? animations[anim.over.animation] : undefined
  if (!baseAnim || baseAnim === anim || depth > 3) return top
  const baseFrame = (frame / anim.fps) * baseAnim.fps
  const base = evaluateLayered(rig, baseAnim, baseFrame, animations, depth + 1)
  const mine = new Set(anim.over!.parts ?? [...mergedKeys(anim).keys()])
  for (const part of rig.parts) if (mine.has(part.name)) base[part.name] = top[part.name]!
  return base
}
