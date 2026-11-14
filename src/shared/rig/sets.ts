/**
 * Sharing animations between characters.
 *
 * Animations name parts, not images, so an animation written for one
 * character works on any character with the same part names. A rig lists
 * sets of animations it uses (`use`): `*.anims.json` files, or other rigs
 * (their own animations). Per set it can rename parts (`map`, for sets
 * written for other names), scale position offsets and IK reach
 * (`offsetScale`, for very different proportions) and pick animations
 * (`only`). Rotations carry over unchanged, so limbs of other lengths swing
 * the same; feet placed with `reach` are offsets from each character's own
 * rest pose, so they stay on the ground whatever the leg length. The rig's
 * own animations win over a set's.
 */
import type { RigAnimation, RigAnimationSetRef, RigDoc, RigKey, RigPartPose, RigProp } from './format'

/** Renames parts and scales offsets of one animation. */
export function retargetAnimation(anim: RigAnimation, map: Record<string, string> = {}, offsetScale = 1): RigAnimation {
  const rename = (name: string) => map[name] ?? name
  const scaleValue = (prop: RigProp, v: unknown): unknown => {
    if (offsetScale === 1) return v
    if ((prop === 'x' || prop === 'y') && typeof v === 'number') return Math.round(v * offsetScale * 100) / 100
    if (prop === 'reach' && Array.isArray(v)) return [Math.round(v[0] * offsetScale * 100) / 100, Math.round(v[1] * offsetScale * 100) / 100]
    return v
  }
  const poses = anim.poses.map((pose) => ({
    ...pose,
    parts: Object.fromEntries(
      Object.entries(pose.parts).map(([part, values]) => [
        rename(part),
        Object.fromEntries(Object.entries(values).map(([prop, v]) => [prop, scaleValue(prop as RigProp, v)])) as RigPartPose,
      ]),
    ),
  }))
  const tracks: RigAnimation['tracks'] = {}
  for (const [part, props] of Object.entries(anim.tracks)) {
    tracks[rename(part)] = Object.fromEntries(
      Object.entries(props).map(([prop, keys]) => [prop, keys!.map((k) => [k[0], scaleValue(prop as RigProp, k[1]), ...(k[2] ? [k[2]] : [])] as RigKey)]),
    )
  }
  return { ...anim, poses, tracks, events: anim.events.map(([f, n]) => [f, n]) }
}

/** Animations a set or rig file offers. */
export interface AnimationSource {
  animations: Record<string, RigAnimation>
}

/**
 * Every animation of a rig: its sets' (in order, later sets win) and then
 * its own. `lookup` gives a set by the `file` written in `use` (null when it
 * is missing or broken; reported through `warn`).
 */
export function resolveAnimations(rig: Pick<RigDoc, 'animations' | 'use'>, lookup: (ref: RigAnimationSetRef) => AnimationSource | null, warn?: (message: string) => void): Record<string, RigAnimation> {
  const out: Record<string, RigAnimation> = {}
  for (const ref of rig.use) {
    const set = lookup(ref)
    if (!set) {
      warn?.(`animation set "${ref.file}" could not be loaded`)
      continue
    }
    for (const [name, anim] of Object.entries(set.animations)) {
      if (ref.only && !ref.only.includes(name)) continue
      out[name] = retargetAnimation(anim, ref.map, ref.offsetScale)
    }
    for (const name of ref.only ?? []) if (!(name in set.animations)) warn?.(`animation set "${ref.file}" has no animation "${name}"`)
  }
  for (const [name, anim] of Object.entries(rig.animations)) out[name] = anim
  return out
}
