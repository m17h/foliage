/**
 * Key editing on one animation: the operations behind a timeline (set,
 * delete, copy, paste and move keys, holds, inserting and removing frames,
 * easing, events). Pure: every function returns a new animation and never
 * mutates its input.
 *
 * Keys live in two places (see `format.ts`): key poses (`poses`, several
 * parts at one frame) and per-part tracks (`tracks`). A track key at the
 * same frame as a pose wins, so writing follows one rule: a value goes into
 * the track when that track already has a key at that frame, otherwise into
 * the pose at that frame (created when missing). Moving and copying keep
 * each key where it was.
 */
import { RIG_PROPS, type RigAnimation, type RigEase, type RigKey, type RigKeyValue, type RigPartPose, type RigPose, type RigProp } from './format'
import { mergedKeys } from './evaluate'

/** Properties grouped the way people think about them (timeline rows, the inspector). */
export const PROP_GROUPS = {
  move: { label: 'Move', props: ['x', 'y'] },
  turn: { label: 'Turn', props: ['rot', 'worldRot'] },
  reach: { label: 'Reach', props: ['reach', 'bend'] },
  size: { label: 'Size', props: ['sx', 'sy', 'squash'] },
  look: { label: 'Look', props: ['variant', 'visible', 'order', 'tint', 'opacity', 'flash'] },
  smear: { label: 'Smear', props: ['smear'] },
} as const satisfies Record<string, { label: string; props: readonly RigProp[] }>

export type PropGroup = keyof typeof PROP_GROUPS
export const PROP_GROUP_IDS = Object.keys(PROP_GROUPS) as PropGroup[]

export function groupOf(prop: RigProp): PropGroup {
  for (const id of PROP_GROUP_IDS) if ((PROP_GROUPS[id].props as readonly RigProp[]).includes(prop)) return id
  return 'look'
}

/** One key: a part, a frame and (optionally) only some of its properties. */
export interface KeyRef {
  part: string
  frame: number
  /** Only these properties (default: every property keyed at that frame). */
  props?: readonly RigProp[]
}

/** A copied key with where it came from. */
export interface ClipKey {
  part: string
  /** Frame relative to the first copied frame. */
  f: number
  prop: RigProp
  value: RigKeyValue
  ease?: RigEase
  inPose: boolean
}

export interface KeyClip {
  keys: ClipKey[]
  /** Frames spanned (last - first + 1). */
  span: number
}

const sortPoses = (poses: RigPose[]) => poses.sort((a, b) => a.f - b.f)
const cloneAnim = (anim: RigAnimation): RigAnimation => JSON.parse(JSON.stringify(anim)) as RigAnimation

/** Frames that have any key, per part (poses and tracks). */
export function partKeyFrames(anim: RigAnimation): Map<string, Map<RigProp, number[]>> {
  const out = new Map<string, Map<RigProp, number[]>>()
  for (const [part, props] of mergedKeys(anim)) {
    const m = new Map<RigProp, number[]>()
    for (const [prop, keys] of props) m.set(prop, keys.map((k) => k.f))
    out.set(part, m)
  }
  return out
}

/** Every frame with a key of any part. */
export function allKeyFrames(anim: RigAnimation): number[] {
  const set = new Set<number>()
  for (const props of mergedKeys(anim).values()) for (const keys of props.values()) for (const k of keys) set.add(k.f)
  return [...set].sort((a, b) => a - b)
}

/** The key of one part property at a frame, if any, and where it is stored. */
export function keyAt(anim: RigAnimation, part: string, prop: RigProp, frame: number): { value: RigKeyValue; ease: RigEase; inPose: boolean } | null {
  const track = anim.tracks[part]?.[prop]?.find((k) => k[0] === frame)
  if (track) return { value: track[1], ease: track[2] ?? anim.ease, inPose: false }
  const pose = anim.poses.find((p) => p.f === frame)
  const v = pose?.parts[part]?.[prop as keyof RigPartPose]
  if (pose && v !== undefined) return { value: v as RigKeyValue, ease: pose.ease ?? anim.ease, inPose: true }
  return null
}

/** Properties keyed for a part at a frame. */
export function propsKeyedAt(anim: RigAnimation, part: string, frame: number): RigProp[] {
  const props = mergedKeys(anim).get(part)
  if (!props) return []
  return [...props].filter(([, keys]) => keys.some((k) => k.f === frame)).map(([prop]) => prop)
}

function setTrackKey(anim: RigAnimation, part: string, prop: RigProp, key: RigKey): void {
  const tracks = (anim.tracks[part] ??= {})
  const list = (tracks[prop] ??= [])
  const at = list.findIndex((k) => k[0] === key[0])
  if (at >= 0) list[at] = key
  else list.push(key)
  list.sort((a, b) => a[0] - b[0])
}

function poseAt(anim: RigAnimation, frame: number, ease?: RigEase): RigPose {
  let pose = anim.poses.find((p) => p.f === frame)
  if (!pose) {
    pose = { f: frame, parts: {}, ...(ease ? { ease } : {}) }
    anim.poses.push(pose)
    sortPoses(anim.poses)
  }
  return pose
}

/**
 * Writes values as keys at a frame (auto-key): each value replaces the key
 * of that part property at that frame, in its track when the track has a key
 * there, else in the pose at that frame.
 */
export function writeKeys(anim: RigAnimation, frame: number, values: Record<string, RigPartPose>): RigAnimation {
  const out = cloneAnim(anim)
  const f = Math.max(0, Math.round(frame))
  for (const [part, pose] of Object.entries(values)) {
    for (const [prop, value] of Object.entries(pose) as [RigProp, RigKeyValue | undefined][]) {
      if (value === undefined) continue
      const track = out.tracks[part]?.[prop]?.find((k) => k[0] === f)
      if (track) setTrackKey(out, part, prop, track[2] ? [f, value, track[2]] : [f, value])
      else {
        const p = poseAt(out, f)
        p.parts[part] = { ...(p.parts[part] ?? {}), [prop]: value }
      }
    }
  }
  if (f >= out.frames) out.frames = f + 1
  return out
}

function dropEmpty(anim: RigAnimation): RigAnimation {
  anim.poses = anim.poses.filter((p) => {
    for (const [part, values] of Object.entries(p.parts)) if (!Object.keys(values).length) delete p.parts[part]
    return Object.keys(p.parts).length > 0
  })
  for (const [part, props] of Object.entries(anim.tracks)) {
    for (const [prop, keys] of Object.entries(props)) if (!keys?.length) delete props[prop as RigProp]
    if (!Object.keys(props).length) delete anim.tracks[part]
  }
  return anim
}

/** Removes keys (a part at a frame, optionally only some properties). */
export function deleteKeys(anim: RigAnimation, refs: readonly KeyRef[]): RigAnimation {
  const out = cloneAnim(anim)
  for (const ref of refs) {
    const only = ref.props ? new Set(ref.props) : null
    const pose = out.poses.find((p) => p.f === ref.frame)
    const values = pose?.parts[ref.part]
    if (values) for (const prop of Object.keys(values) as (keyof RigPartPose)[]) if (!only || only.has(prop as RigProp)) delete values[prop]
    const props = out.tracks[ref.part]
    if (props) for (const prop of Object.keys(props) as RigProp[]) if (!only || only.has(prop)) props[prop] = props[prop]!.filter((k) => k[0] !== ref.frame)
  }
  return dropEmpty(out)
}

/** Keys of some parts (default all) at some frames. */
export function keysAt(anim: RigAnimation, frames: readonly number[], parts?: readonly string[]): KeyRef[] {
  const want = new Set(frames)
  const only = parts ? new Set(parts) : null
  const out: KeyRef[] = []
  for (const [part, props] of mergedKeys(anim)) {
    if (only && !only.has(part)) continue
    const at = new Set<number>()
    for (const keys of props.values()) for (const k of keys) if (want.has(k.f)) at.add(k.f)
    for (const f of at) out.push({ part, frame: f })
  }
  return out
}

/** Copies keys (with their easing and where they are stored). */
export function copyKeys(anim: RigAnimation, refs: readonly KeyRef[]): KeyClip {
  const keys: ClipKey[] = []
  if (!refs.length) return { keys, span: 0 }
  const first = Math.min(...refs.map((r) => r.frame))
  const last = Math.max(...refs.map((r) => r.frame))
  const seen = new Set<string>()
  for (const ref of refs) {
    const props = ref.props ?? propsKeyedAt(anim, ref.part, ref.frame)
    for (const prop of props) {
      const id = `${ref.part}|${ref.frame}|${prop}`
      if (seen.has(id)) continue
      seen.add(id)
      const key = keyAt(anim, ref.part, prop, ref.frame)
      if (!key) continue
      const explicit = key.inPose ? anim.poses.find((p) => p.f === ref.frame)?.ease : anim.tracks[ref.part]?.[prop]?.find((k) => k[0] === ref.frame)?.[2]
      keys.push({ part: ref.part, f: ref.frame - first, prop, value: JSON.parse(JSON.stringify(key.value)) as RigKeyValue, ...(explicit ? { ease: explicit } : {}), inPose: key.inPose })
    }
  }
  return { keys, span: last - first + 1 }
}

/**
 * Pastes copied keys with the first copied frame at `at`. Keys copied from
 * poses go into poses, track keys into tracks (the write rule still applies:
 * a track key already at the target frame is replaced in its track).
 */
export function pasteKeys(anim: RigAnimation, clip: KeyClip, at: number): RigAnimation {
  const out = cloneAnim(anim)
  const base = Math.max(0, Math.round(at))
  for (const key of clip.keys) {
    const f = base + key.f
    const existingTrack = out.tracks[key.part]?.[key.prop]?.find((k) => k[0] === f)
    if (!key.inPose || existingTrack) {
      const ease = key.ease ?? existingTrack?.[2]
      setTrackKey(out, key.part, key.prop, ease ? [f, key.value, ease] : [f, key.value])
      // A pose value at this frame would be hidden by the track key anyway.
      const pose = out.poses.find((p) => p.f === f)
      if (pose?.parts[key.part]) delete (pose.parts[key.part] as Record<string, unknown>)[key.prop]
    } else {
      const pose = poseAt(out, f, key.ease)
      pose.parts[key.part] = { ...(pose.parts[key.part] ?? {}), [key.prop]: key.value }
    }
    if (f >= out.frames) out.frames = f + 1
  }
  return dropEmpty(out)
}

/** Moves keys by whole frames (frames below 0 are not allowed; keys at the destination are replaced). */
export function moveKeys(anim: RigAnimation, refs: readonly KeyRef[], delta: number): RigAnimation {
  const d = Math.round(delta)
  if (!d || !refs.length) return anim
  const lowest = Math.min(...refs.map((r) => r.frame))
  const shift = Math.max(d, -lowest)
  if (!shift) return anim
  const clip = copyKeys(anim, refs)
  const first = lowest
  let out = deleteKeys(anim, refs.map((r) => ({ part: r.part, frame: r.frame, props: clip.keys.filter((k) => k.part === r.part && k.f === r.frame - first).map((k) => k.prop) })))
  // Destination keys of the same part properties are replaced.
  const dest: KeyRef[] = clip.keys.map((k) => ({ part: k.part, frame: first + shift + k.f, props: [k.prop] }))
  out = deleteKeys(out, dest)
  return pasteKeys(out, clip, first + shift)
}

/** Sets how many ticks a frame shows (1 = normal). Clears `holds` when all are 1. */
export function setHold(anim: RigAnimation, frame: number, hold: number): RigAnimation {
  const frames = Math.max(1, Math.round(anim.frames))
  if (frame < 0 || frame >= frames) return anim
  const holds = Array.from({ length: frames }, (_, i) => Math.max(1, Math.round(anim.holds?.[i] ?? 1)))
  holds[frame] = Math.max(1, Math.min(60, Math.round(hold)))
  const out = { ...anim }
  if (holds.every((h) => h === 1)) delete out.holds
  else out.holds = holds
  return out
}

/** Ticks a frame shows. */
export function holdOf(anim: RigAnimation, frame: number): number {
  return Math.max(1, Math.round(anim.holds?.[frame] ?? 1))
}

/** Total length in ticks (frames with holds). */
export function totalTicks(anim: RigAnimation): number {
  let n = 0
  for (let f = 0; f < Math.max(1, Math.round(anim.frames)); f++) n += holdOf(anim, f)
  return n
}

function shiftFrames(anim: RigAnimation, from: number, by: number, dropBelow?: number): RigAnimation {
  const out = cloneAnim(anim)
  const move = (f: number) => (f >= from ? f + by : f)
  const gone = (f: number) => dropBelow !== undefined && f >= dropBelow && f < from
  out.poses = sortPoses(out.poses.filter((p) => !gone(p.f)).map((p) => ({ ...p, f: move(p.f) })))
  for (const props of Object.values(out.tracks)) {
    for (const prop of Object.keys(props) as RigProp[]) props[prop] = props[prop]!.filter((k) => !gone(k[0])).map((k) => [move(k[0]), ...k.slice(1)] as RigKey)
  }
  out.events = out.events.filter(([f]) => !gone(f)).map(([f, n]) => [move(f), n] as [number, string])
  return dropEmpty(out)
}

/** Inserts empty frames before `at` (keys, events and holds from `at` on move later). */
export function insertFrames(anim: RigAnimation, at: number, count = 1): RigAnimation {
  const n = Math.max(1, Math.round(count))
  const out = shiftFrames(anim, at, n)
  out.frames = Math.min(512, Math.round(anim.frames) + n)
  if (anim.holds) {
    const holds = [...anim.holds]
    while (holds.length < anim.frames) holds.push(1)
    holds.splice(at, 0, ...Array(n).fill(1))
    out.holds = holds.slice(0, out.frames)
  }
  return out
}

/** Removes frames `at`..`at + count - 1` with their keys and events; later ones move earlier. */
export function removeFrames(anim: RigAnimation, at: number, count = 1): RigAnimation {
  const frames = Math.round(anim.frames)
  const n = Math.max(0, Math.min(Math.round(count), frames - at, frames - 1))
  if (n <= 0 || at < 0 || at >= frames) return anim
  const out = shiftFrames(anim, at + n, -n, at)
  out.frames = frames - n
  if (anim.holds) {
    const holds = [...anim.holds]
    while (holds.length < frames) holds.push(1)
    holds.splice(at, n)
    if (holds.every((h) => h === 1)) delete out.holds
    else out.holds = holds
  }
  return out
}

/**
 * Sets the easing that leaves keys. For a whole pose (no part given, or every
 * part of the pose) the pose's ease; for single parts their keys are kept in
 * tracks with their own ease (a pose's values move to the tracks to do so).
 */
export function setKeyEase(anim: RigAnimation, refs: readonly KeyRef[], ease: RigEase): RigAnimation {
  let out = cloneAnim(anim)
  const byFrame = new Map<number, Set<string>>()
  for (const r of refs) byFrame.set(r.frame, (byFrame.get(r.frame) ?? new Set()).add(r.part))
  for (const [frame, parts] of byFrame) {
    const pose = out.poses.find((p) => p.f === frame)
    const wholePose = pose && Object.keys(pose.parts).every((p) => parts.has(p))
    if (pose && wholePose) pose.ease = ease
    for (const part of parts) {
      for (const prop of propsKeyedAt(out, part, frame)) {
        const key = keyAt(out, part, prop, frame)!
        if (key.inPose && wholePose) continue
        if (key.inPose) {
          delete (pose!.parts[part] as Record<string, unknown>)[prop]
          setTrackKey(out, part, prop, [frame, key.value, ease])
        } else setTrackKey(out, part, prop, [frame, key.value, ease])
      }
    }
    out = dropEmpty(out)
  }
  return out
}

/** The easing leaving a part's keys at a frame (the first keyed property's), or null. */
export function easeAt(anim: RigAnimation, part: string | null, frame: number): RigEase | null {
  if (part === null) {
    const pose = anim.poses.find((p) => p.f === frame)
    if (pose) return pose.ease ?? anim.ease
    for (const p of Object.keys(anim.tracks)) {
      const e = easeAt(anim, p, frame)
      if (e) return e
    }
    return null
  }
  for (const prop of RIG_PROPS) {
    const key = keyAt(anim, part, prop, frame)
    if (key) return key.ease
  }
  return null
}

// --- events ----------------------------------------------------------------------------------

export function addEvent(anim: RigAnimation, frame: number, name: string): RigAnimation {
  const n = name.trim()
  if (!n) return anim
  const events = anim.events.filter(([f, e]) => !(f === frame && e === n))
  events.push([Math.max(0, Math.round(frame)), n])
  return { ...anim, events: events.sort((a, b) => a[0] - b[0]) }
}

export function removeEvent(anim: RigAnimation, frame: number, name: string): RigAnimation {
  return { ...anim, events: anim.events.filter(([f, e]) => !(f === frame && e === name)) }
}

export function moveEvent(anim: RigAnimation, frame: number, name: string, to: number, rename?: string): RigAnimation {
  const target = Math.max(0, Math.min(Math.round(anim.frames) - 1, Math.round(to)))
  const next = (rename ?? name).trim() || name
  const events = anim.events.filter(([f, e]) => !(f === frame && e === name) && !(f === target && e === next))
  events.push([target, next])
  return { ...anim, events: events.sort((a, b) => a[0] - b[0]) }
}

/** Changes the length: frames past the end lose their keys and events. */
export function setLength(anim: RigAnimation, frames: number): RigAnimation {
  const n = Math.max(1, Math.min(512, Math.round(frames)))
  if (n === anim.frames) return anim
  if (n > anim.frames) return { ...anim, frames: n, ...(anim.holds ? { holds: [...anim.holds, ...Array(n - anim.holds.length).fill(1)].slice(0, n) } : {}) }
  const out = removeFrames(anim, n, anim.frames - n)
  return out
}
