/**
 * Clip bookkeeping for models: finding clips by name, listing them, and
 * making "in place" copies whose skeleton root does not travel.
 *
 * Root motion: walk and run clips often move the skeleton's root forward
 * (the character walks away from where it stands). Games move the entity
 * with code and physics instead, so by default the root's horizontal
 * movement is removed: the root keeps the X and Z of the clip's first frame
 * (its height still bobs). `inPlace: false` plays the file as authored; the
 * entity does not follow the root.
 */
import { AnimationClip, PropertyBinding, VectorKeyframeTrack, type KeyframeTrack, type Object3D } from 'three'
import { sanitizeName } from './gltf-info'

export interface ClipInfo {
  name: string
  /** Seconds. */
  duration: number
}

/** A clip by exact name, then ignoring case and the characters three removes from names. */
export function findClip<T extends { name: string }>(clips: readonly T[], name: string): T | null {
  const exact = clips.find((clip) => clip.name === name)
  if (exact) return exact
  const key = sanitizeName(name).toLowerCase()
  return clips.find((clip) => sanitizeName(clip.name).toLowerCase() === key) ?? null
}

/** "Idle (2.0 s)" style list for messages: names with durations. */
export function describeClips(clips: readonly ClipInfo[]): string {
  return clips.map((clip) => `${clip.name} (${clip.duration.toFixed(clip.duration < 10 ? 2 : 1)} s)`).join(', ')
}

/** Names of the topmost bones of every skeleton under `root` (where root motion lives). */
export function skeletonRoots(root: Object3D): string[] {
  const names = new Set<string>()
  root.traverse((object) => {
    if (!(object as { isBone?: boolean }).isBone) return
    const parent = object.parent as { isBone?: boolean } | null
    if (!parent?.isBone && object.name) names.add(object.name)
  })
  return [...names]
}

/**
 * A copy of `clip` where the position tracks of `roots` keep the X and Z of
 * their first keyframe. Returns the clip itself when nothing changes.
 */
export function makeInPlace(clip: AnimationClip, roots: readonly string[]): AnimationClip {
  if (roots.length === 0) return clip
  const rootSet = new Set(roots)
  let changed = false
  const tracks: KeyframeTrack[] = clip.tracks.map((track) => {
    const parsed = PropertyBinding.parseTrackName(track.name)
    if (parsed.propertyName !== 'position' || !rootSet.has(parsed.nodeName) || track.getValueSize() !== 3) return track
    const values = track.values.slice()
    const x0 = values[0]!
    const z0 = values[2]!
    let moves = false
    for (let i = 0; i < values.length; i += 3) {
      if (values[i] !== x0 || values[i + 2] !== z0) moves = true
      values[i] = x0
      values[i + 2] = z0
    }
    if (!moves) return track
    changed = true
    const copy = new VectorKeyframeTrack(track.name, track.times.slice(), values)
    copy.setInterpolation(track.getInterpolation())
    return copy
  })
  return changed ? new AnimationClip(clip.name, clip.duration, tracks, clip.blendMode) : clip
}

/** How far the roots of a clip travel horizontally over one cycle, in model units (for tools and tests). */
export function rootTravel(clip: AnimationClip, roots: readonly string[]): number {
  let best = 0
  for (const track of clip.tracks) {
    const parsed = PropertyBinding.parseTrackName(track.name)
    if (parsed.propertyName !== 'position' || !roots.includes(parsed.nodeName) || track.getValueSize() !== 3) continue
    const v = track.values
    const n = v.length
    if (n < 6) continue
    best = Math.max(best, Math.hypot(v[n - 3]! - v[0]!, v[n - 1]! - v[2]!))
  }
  return best
}
