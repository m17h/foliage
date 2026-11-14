/**
 * Animation craft as one-step actions: follow-through on chains, squash and
 * stretch, anticipation, overshoot and smears on a key. Each returns the
 * changed document or animation plus a short plain-words note, or an
 * `error` saying why it does not apply (nothing moves there, no room...).
 * Pure; the editor and agents call them the same way.
 */
import type { RigAnimation, RigDoc, RigKeyValue, RigPartPose, RigProp, RigSpring } from './format'
import { evaluate, mergedKeys, type PartState } from './evaluate'
import { insertFrames, setHold, writeKeys, holdOf } from './keys'
import { updatePart } from './ops'

export type CraftResult<T> = { ok: true; value: T; note: string; frame?: number } | { ok: false; error: string }

/** Follow-through presets (spring settings) people choose by feel. */
export const SPRING_PRESETS = {
  floppy: { label: 'Floppy', hint: 'Cloth, long hair: lags a lot and swings', spring: { stiffness: 0.12, damping: 0.18, gravity: 0.12, drag: 1.4 } },
  soft: { label: 'Soft', hint: 'A scarf or a tail: trails and settles', spring: { stiffness: 0.25, damping: 0.25, gravity: 0.08, drag: 1 } },
  stiff: { label: 'Stiff', hint: 'Ears, a feather: a small bounce', spring: { stiffness: 0.5, damping: 0.4, gravity: 0.04, drag: 0.6 } },
} as const satisfies Record<string, { label: string; hint: string; spring: RigSpring }>
export type SpringPreset = keyof typeof SPRING_PRESETS

/** Gives parts a spring (follow-through), or removes it with `null`. */
export function setFollowThrough(doc: RigDoc, parts: readonly string[], spring: RigSpring | null): CraftResult<RigDoc> {
  if (!parts.length) return { ok: false, error: 'Pick the parts of the chain first (a scarf, a tail, a cape).' }
  let next = doc
  for (const name of parts) next = updatePart(next, name, { spring: spring ?? undefined })
  return { ok: true, value: next, note: spring ? `${parts.length === 1 ? parts[0] : `${parts.length} parts`} now trail behind and settle` : 'Follow-through removed' }
}

/** Which preset a spring is closest to (for showing it), or null. */
export function springPreset(spring: RigSpring | undefined): SpringPreset | null {
  if (!spring) return null
  let best: SpringPreset = 'soft'
  let diff = Infinity
  for (const [id, p] of Object.entries(SPRING_PRESETS) as [SpringPreset, (typeof SPRING_PRESETS)[SpringPreset]][]) {
    const d = Math.abs(p.spring.stiffness - spring.stiffness) + Math.abs(p.spring.damping - spring.damping)
    if (d < diff) [diff, best] = [d, id]
  }
  return best
}

const MOTION_PROPS = ['x', 'y', 'rot', 'reach'] as const

function valueOf(state: PartState, prop: (typeof MOTION_PROPS)[number]): number | [number, number] | null {
  if (prop === 'reach') return state.reach ? [state.reach[0], state.reach[1]] : null
  return state[prop]
}

/** Key frames of some parts (any property). */
function partKeyFrames(anim: RigAnimation, parts: readonly string[]): number[] {
  const merged = mergedKeys(anim)
  const set = new Set<number>()
  for (const part of parts) for (const keys of merged.get(part)?.values() ?? []) for (const k of keys) set.add(k.f)
  return [...set].sort((a, b) => a - b)
}

/** Values of a motion from one pose to another, pushed `amount` beyond `to` (negative: back before `from`). */
function push(from: PartState, to: PartState, base: PartState, amount: number, prop: (typeof MOTION_PROPS)[number]): RigKeyValue | null {
  const a = valueOf(from, prop)
  const b = valueOf(to, prop)
  const c = valueOf(base, prop)
  if (a === null || b === null || c === null) return null
  const round = (v: number) => (prop === 'rot' ? Math.round(v) : Math.round(v))
  if (Array.isArray(a) && Array.isArray(b) && Array.isArray(c)) {
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return null
    return [round(c[0] + dx * amount), round(c[1] + dy * amount)]
  }
  const d = (b as number) - (a as number)
  if (Math.abs(d) < (prop === 'rot' ? 2 : 0.5)) return null
  return round((c as number) + d * amount)
}

function motionKeys(rig: Pick<RigDoc, 'parts'>, anim: RigAnimation, parts: readonly string[], from: number, to: number, base: number, amount: number): Record<string, RigPartPose> {
  const a = evaluate(rig, anim, from)
  const b = evaluate(rig, anim, to)
  const c = evaluate(rig, anim, base)
  const out: Record<string, RigPartPose> = {}
  for (const part of parts) {
    if (!a[part] || !b[part] || !c[part]) continue
    const values: RigPartPose = {}
    for (const prop of MOTION_PROPS) {
      const v = push(a[part]!, b[part]!, c[part]!, amount, prop)
      if (v !== null) (values as Record<string, RigKeyValue>)[prop] = v
    }
    if (Object.keys(values).length) out[part] = values
  }
  return out
}

/**
 * Anticipation: just before the key at `frame`, the parts first move a little
 * the other way (a wind-up), held a beat. Uses the frame before when the
 * previous key is at least two frames back, else inserts a frame.
 */
export function anticipate(rig: Pick<RigDoc, 'parts'>, anim: RigAnimation, frame: number, parts: readonly string[], strength = 0.3): CraftResult<RigAnimation> {
  if (!parts.length) return { ok: false, error: 'Select the parts that move first.' }
  const keys = partKeyFrames(anim, parts)
  const prev = [...keys].reverse().find((f) => f < frame) ?? (anim.loop ? keys.at(-1) : undefined)
  if (prev === undefined || prev === frame) return { ok: false, error: 'There is no earlier key to move away from: key the pose before this one first.' }
  const values = motionKeys(rig, anim, parts, prev, frame, prev, -strength)
  if (!Object.keys(values).length) return { ok: false, error: 'The selected parts do not move into this key, so there is nothing to wind up.' }
  let out = anim
  let at = frame - 1
  let target = frame
  if (frame - prev < 2 || at < 0) {
    out = insertFrames(anim, frame, 1)
    at = frame
    target = frame + 1
  }
  out = writeKeys(out, at, values)
  out = setHold(out, at, Math.max(2, holdOf(out, at)))
  return { ok: true, value: out, frame: target, note: `Wind-up added on frame ${at}, held 2 beats` }
}

/**
 * Overshoot: right after the key at `frame` the parts go a little past it,
 * then settle back on the next frame.
 */
export function overshoot(rig: Pick<RigDoc, 'parts'>, anim: RigAnimation, frame: number, parts: readonly string[], strength = 0.2): CraftResult<RigAnimation> {
  if (!parts.length) return { ok: false, error: 'Select the parts that should overshoot.' }
  const keys = partKeyFrames(anim, parts)
  const prev = [...keys].reverse().find((f) => f < frame)
  if (prev === undefined) return { ok: false, error: 'There is no earlier key, so the parts do not arrive here from anywhere: overshoot needs a move into this key.' }
  const values = motionKeys(rig, anim, parts, prev, frame, frame, strength)
  if (!Object.keys(values).length) return { ok: false, error: 'The selected parts do not move into this key, so there is nothing to overshoot.' }
  const settle = evaluate(rig, anim, frame)
  const next = keys.find((f) => f > frame)
  let out = anim
  if (next !== undefined && next - frame < 3) out = insertFrames(anim, frame + 1, 3 - (next - frame))
  else if (frame + 2 >= out.frames) out = { ...out, frames: Math.min(512, frame + 3) }
  out = writeKeys(out, frame + 1, values)
  const back: Record<string, RigPartPose> = {}
  for (const part of Object.keys(values)) {
    const s = settle[part]!
    back[part] = Object.fromEntries(Object.keys(values[part]!).map((p) => [p, p === 'reach' ? s.reach : s[p as 'x' | 'y' | 'rot']]))
  }
  out = writeKeys(out, frame + 2, back)
  return { ok: true, value: out, frame: frame + 1, note: `Overshoot on frame ${frame + 1}, settling on frame ${frame + 2}` }
}

/**
 * Squash and stretch on a part (usually the body) around an impact at
 * `frame`: stretched on the way in, squashed on the frame, back after.
 */
export function squashAndStretch(anim: RigAnimation, frame: number, part: string, amount = 0.25): CraftResult<RigAnimation> {
  if (!part) return { ok: false, error: 'Select the part to squash (usually the body).' }
  const a = Math.max(0.05, Math.min(0.6, amount))
  let out = writeKeys(anim, frame, { [part]: { squash: Math.round(a * 100) / 100 } })
  if (frame > 0) out = writeKeys(out, frame - 1, { [part]: { squash: -Math.round(a * 50) / 100 } })
  if (frame + 1 < out.frames) out = writeKeys(out, frame + 1, { [part]: { squash: 0 } })
  return { ok: true, value: out, note: `${part} stretches into frame ${frame}, squashes on it and springs back` }
}

/**
 * A smear on a fast swing: on `frame` the part (and what it holds) leaves an
 * arc of copies back towards where it was the frame before. `angleAt(f)` is
 * the part's angle on screen at an animation frame (the composer knows it,
 * IK included).
 */
export function smearOn(anim: RigAnimation, frame: number, part: string, angleAt: (frame: number) => number | null): CraftResult<RigAnimation> {
  if (!part) return { ok: false, error: 'Select the swinging part (an arm, a sword).' }
  const before = frame > 0 ? angleAt(frame - 1) : anim.loop ? angleAt(anim.frames - 1) : null
  const now = angleAt(frame)
  if (before === null || now === null) return { ok: false, error: 'There is no frame before this one to swing from.' }
  const turn = ((((now - before + 180) % 360) + 360) % 360) - 180
  if (Math.abs(turn) < 20) return { ok: false, error: `${part} only turns ${Math.round(Math.abs(turn))}° into this frame; smears are for fast swings (40° or more).` }
  const value = Math.round(Math.max(-160, Math.min(160, turn)))
  const tracks = { ...anim.tracks, [part]: { ...(anim.tracks[part] ?? {}) } }
  const keys = (tracks[part]!.smear ?? []).filter((k) => k[0] !== frame && k[0] !== frame + 1)
  keys.push([frame, value, 'step'])
  if (frame + 1 < anim.frames) keys.push([frame + 1, 0, 'step'])
  tracks[part]!.smear = keys.sort((a, b) => a[0] - b[0])
  return { ok: true, value: { ...anim, tracks }, note: `Smear of ${Math.abs(value)}° on frame ${frame}` }
}

/** Properties that a value of a pose part sets (for summaries). */
export function posePropNames(pose: RigPartPose): RigProp[] {
  return Object.keys(pose) as RigProp[]
}
