/**
 * Pure edit operations on layered characters (the store, the editor screen
 * and agent tools all use these), plus a three-way merge for files changed
 * outside the editor. Every function returns a new document (or the same
 * object when nothing changed) and never mutates its input.
 */
import {
  RIG_NAME_PATTERN,
  readRig,
  splitAnimationName,
  type RigAnimation,
  type RigDoc,
  type RigKey,
  type RigPart,
  type RigPartPose,
  type RigPose,
  type RigProp,
} from './format'

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

export class RigEditError extends Error {}

/** An animation name: letters, digits, _ and -, optionally a facing's version ("walk@up"), as the file reader accepts. */
export function validAnimationName(name: string): boolean {
  const { name: base, view } = splitAnimationName(name)
  return RIG_NAME_PATTERN.test(base) && (!name.includes('@') || view !== null)
}

function requirePart(doc: RigDoc, name: string): RigPart {
  const part = doc.parts.find((p) => p.name === name)
  if (!part) throw new RigEditError(`There is no part "${name}". Parts: ${doc.parts.map((p) => p.name).join(', ') || '(none)'}.`)
  return part
}

function requireAnimation(doc: RigDoc, name: string): RigAnimation {
  const anim = doc.animations[name]
  if (!anim) throw new RigEditError(`There is no animation "${name}" in this file. Animations: ${Object.keys(doc.animations).join(', ') || '(none)'}.`)
  return anim
}

/** Re-validates a document through the lenient reader (normalises and repairs). */
export function normalizeRig(doc: RigDoc): RigDoc {
  const parsed = readRig(clone(doc))
  if (!parsed.ok) throw new RigEditError(parsed.error)
  return parsed.rig
}

export type PartPatch = Partial<Omit<RigPart, 'name'>> & { name?: string }

/** Adds a part (or replaces one with the same name). */
export function addPart(doc: RigDoc, part: Partial<RigPart> & { name: string }): RigDoc {
  if (!RIG_NAME_PATTERN.test(part.name)) throw new RigEditError(`Part name "${part.name}" must start with a letter and use letters, digits, _ or -.`)
  if (part.parent && !doc.parts.some((p) => p.name === part.parent)) throw new RigEditError(`Parent "${part.parent}" does not exist. Add the parent first.`)
  const parsed = readRig({ parts: [part] })
  if (!parsed.ok || !parsed.rig.parts[0]) throw new RigEditError('That part is not valid.')
  const fresh = { ...parsed.rig.parts[0], parent: part.parent ?? null }
  const at = doc.parts.findIndex((p) => p.name === part.name)
  const parts = at >= 0 ? doc.parts.map((p, i) => (i === at ? fresh : p)) : [...doc.parts, fresh]
  return { ...doc, parts }
}

/** Changes fields of a part. Renaming updates children and every animation that names it. */
export function updatePart(doc: RigDoc, name: string, patch: PartPatch): RigDoc {
  const part = requirePart(doc, name)
  let next: RigDoc = doc
  if (patch.parent !== undefined && patch.parent !== null) {
    requirePart(doc, patch.parent)
    let p: string | null = patch.parent
    while (p) {
      if (p === name) throw new RigEditError(`"${patch.parent}" is inside "${name}"; a part cannot hang from its own child.`)
      p = doc.parts.find((x) => x.name === p)?.parent ?? null
    }
  }
  const merged: RigPart = { ...part, ...patch, name: part.name } as RigPart
  for (const key of Object.keys(patch) as (keyof PartPatch)[]) if (patch[key] === undefined) delete (merged as Partial<RigPart>)[key as keyof RigPart]
  next = { ...next, parts: next.parts.map((p) => (p.name === name ? merged : p)) }
  if (patch.name && patch.name !== name) next = renamePart(next, name, patch.name)
  return normalizeRig(next)
}

export function renamePart(doc: RigDoc, from: string, to: string): RigDoc {
  if (!RIG_NAME_PATTERN.test(to)) throw new RigEditError(`Part name "${to}" must start with a letter and use letters, digits, _ or -.`)
  if (doc.parts.some((p) => p.name === to)) throw new RigEditError(`A part named "${to}" already exists.`)
  const parts = doc.parts.map((p) => ({ ...p, name: p.name === from ? to : p.name, parent: p.parent === from ? to : p.parent }))
  const animations = Object.fromEntries(Object.entries(doc.animations).map(([n, a]) => [n, renameInAnimation(a, from, to)]))
  const legs = doc.legs ? { ...doc.legs, feet: doc.legs.feet.map((f) => (f === from ? to : f)), ...(doc.legs.body === from ? { body: to } : {}) } : undefined
  return legs ? { ...doc, parts, animations, legs } : { ...doc, parts, animations }
}

function renameInAnimation(anim: RigAnimation, from: string, to: string): RigAnimation {
  const poses = anim.poses.map((pose) => ({ ...pose, parts: Object.fromEntries(Object.entries(pose.parts).map(([k, v]) => [k === from ? to : k, v])) }))
  const tracks = Object.fromEntries(Object.entries(anim.tracks).map(([k, v]) => [k === from ? to : k, v]))
  return { ...anim, poses, tracks }
}

/** Removes parts (their children move to the removed part's parent) and their keys. */
export function removeParts(doc: RigDoc, names: string[]): RigDoc {
  for (const name of names) requirePart(doc, name)
  const gone = new Set(names)
  const parentOf = (name: string | null): string | null => {
    let p = name
    while (p && gone.has(p)) p = doc.parts.find((x) => x.name === p)?.parent ?? null
    return p
  }
  const parts = doc.parts.filter((p) => !gone.has(p.name)).map((p) => ({ ...p, parent: parentOf(p.parent) }))
  const animations = Object.fromEntries(
    Object.entries(doc.animations).map(([n, a]) => [
      n,
      {
        ...a,
        poses: a.poses.map((pose) => ({ ...pose, parts: Object.fromEntries(Object.entries(pose.parts).filter(([k]) => !gone.has(k))) })),
        tracks: Object.fromEntries(Object.entries(a.tracks).filter(([k]) => !gone.has(k))),
      },
    ]),
  )
  if (!doc.legs) return { ...doc, parts, animations }
  // Stepping legs lose removed feet (and go when none is left).
  const keep = doc.legs.feet.map((f, i) => [f, doc.legs!.groups?.[i] ?? i % 2] as const).filter(([f]) => !gone.has(f))
  const { legs: _legs, ...rest } = doc
  if (!keep.length) return { ...rest, parts, animations }
  const legs = { ...doc.legs, feet: keep.map(([f]) => f), groups: keep.map(([, g]) => g) }
  if (legs.body && gone.has(legs.body)) delete legs.body
  return { ...rest, parts, animations, legs }
}

/** Sets or replaces a whole animation. */
export function setAnimation(doc: RigDoc, name: string, anim: RigAnimation): RigDoc {
  if (!validAnimationName(name)) throw new RigEditError(`Animation name "${name}" must start with a letter and use letters, digits, _ or - (a facing's own version adds @ and the facing: "walk@up").`)
  return normalizeRig({ ...doc, animations: { ...doc.animations, [name]: anim } })
}

export function removeAnimation(doc: RigDoc, name: string): RigDoc {
  requireAnimation(doc, name)
  const { [name]: _gone, ...animations } = doc.animations
  return { ...doc, animations }
}

export function renameAnimation(doc: RigDoc, from: string, to: string): RigDoc {
  const anim = requireAnimation(doc, from)
  if (!validAnimationName(to)) throw new RigEditError(`Animation name "${to}" must start with a letter and use letters, digits, _ or - (a facing's own version adds @ and the facing: "walk@up").`)
  if (doc.animations[to]) throw new RigEditError(`An animation named "${to}" already exists.`)
  const animations: Record<string, RigAnimation> = {}
  for (const [n, a] of Object.entries(doc.animations)) animations[n === from ? to : n] = n === from ? anim : a
  return { ...doc, animations }
}

/**
 * Writes key poses into an animation: for each pose, the given parts and
 * properties at that frame (merged into an existing pose at the same frame;
 * `replace` drops the frame's old values first).
 */
export function setPoses(doc: RigDoc, animation: string, poses: RigPose[], options: { replace?: boolean } = {}): RigDoc {
  const anim = requireAnimation(doc, animation)
  const list = anim.poses.map((p) => ({ ...p, parts: { ...p.parts } }))
  for (const pose of poses) {
    const at = list.findIndex((p) => p.f === pose.f)
    if (at < 0) list.push(clone(pose))
    else {
      const existing = list[at]!
      const parts: Record<string, RigPartPose> = options.replace ? {} : existing.parts
      for (const [part, values] of Object.entries(pose.parts)) parts[part] = options.replace ? { ...values } : { ...(parts[part] ?? {}), ...values }
      list[at] = { ...existing, parts, ...(pose.ease ? { ease: pose.ease } : {}) }
    }
  }
  list.sort((a, b) => a.f - b.f)
  return setAnimation(doc, animation, { ...anim, poses: list })
}

/** Sets the keys of one part property (replacing that track), or clears it with an empty list. */
export function setTrack(doc: RigDoc, animation: string, part: string, prop: RigProp, keys: RigKey[]): RigDoc {
  const anim = requireAnimation(doc, animation)
  const tracks = { ...anim.tracks, [part]: { ...(anim.tracks[part] ?? {}) } }
  if (keys.length) tracks[part]![prop] = [...keys].sort((a, b) => a[0] - b[0])
  else delete tracks[part]![prop]
  if (!Object.keys(tracks[part]!).length) delete tracks[part]
  return setAnimation(doc, animation, { ...anim, tracks })
}

/** Removes keys at frames (poses and tracks) of an animation, optionally only for some parts. */
export function removeKeys(doc: RigDoc, animation: string, frames: number[], parts?: string[]): RigDoc {
  const anim = requireAnimation(doc, animation)
  const at = new Set(frames)
  const only = parts ? new Set(parts) : null
  const poses = anim.poses
    .map((p) => (at.has(p.f) ? { ...p, parts: only ? Object.fromEntries(Object.entries(p.parts).filter(([k]) => !only.has(k))) : {} } : p))
    .filter((p) => Object.keys(p.parts).length > 0)
  const tracks: RigAnimation['tracks'] = {}
  for (const [part, props] of Object.entries(anim.tracks)) {
    const keep: Partial<Record<RigProp, RigKey[]>> = {}
    for (const [prop, keys] of Object.entries(props) as [RigProp, RigKey[]][]) {
      const list = only && !only.has(part) ? keys : keys.filter((k) => !at.has(k[0]))
      if (list.length) keep[prop] = list
    }
    if (Object.keys(keep).length) tracks[part] = keep
  }
  return setAnimation(doc, animation, { ...anim, poses, tracks })
}

// --- merging outside edits ----------------------------------------------------------------

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Three-way merge: what changed on disk (`theirs`, relative to `base`) is
 * applied to the open document (`ours`), part by part and animation by
 * animation; where both changed the same part or animation, theirs wins
 * (the file is what the other writer meant). Settings likewise.
 */
export function mergeRigs(base: RigDoc, ours: RigDoc, theirs: RigDoc): RigDoc {
  if (same(base, ours)) return theirs
  if (same(base, theirs)) return ours
  const out: RigDoc = { ...ours }
  for (const key of ['name', 'size', 'origin', 'pixelsPerUnit', 'style', 'outline', 'normals', 'use'] as const) {
    if (!same(base[key], theirs[key])) (out as unknown as Record<string, unknown>)[key] = theirs[key]
  }
  const byName = (doc: RigDoc) => new Map(doc.parts.map((p) => [p.name, p]))
  const b = byName(base)
  const t = byName(theirs)
  const parts: RigPart[] = []
  for (const part of ours.parts) {
    const inBase = b.get(part.name)
    const inTheirs = t.get(part.name)
    if (inBase && !inTheirs) continue // they removed it
    parts.push(inTheirs && !same(inBase, inTheirs) ? inTheirs : part)
  }
  for (const part of theirs.parts) if (!b.has(part.name) && !parts.some((p) => p.name === part.name)) parts.push(part)
  out.parts = parts
  const animations: Record<string, RigAnimation> = {}
  for (const [name, anim] of Object.entries(ours.animations)) {
    const inBase = base.animations[name]
    const inTheirs = theirs.animations[name]
    if (inBase && !inTheirs) continue
    animations[name] = inTheirs && !same(inBase, inTheirs) ? inTheirs : anim
  }
  for (const [name, anim] of Object.entries(theirs.animations)) if (!(name in base.animations) && !(name in animations)) animations[name] = anim
  out.animations = animations
  return normalizeRig(out)
}
