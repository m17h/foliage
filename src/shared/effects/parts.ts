/**
 * The parts of an effect (its emitters) edited as a list: add a blank part or
 * one copied from another effect (with the parts it starts), duplicate,
 * rename, remove, reorder; the chains between parts ("when a particle ends,
 * start part …") and each part's list of bursts. Pure and unit tested; the
 * effect workbench (renderer/effects/workbench) calls these and saves the
 * result as one undo step.
 *
 * Every operation works on the file's own JSON (`EffectRaw`, as written),
 * keeps the links between parts valid (a renamed part is renamed where other
 * parts start it, a removed part is no longer started by anyone) and keeps the
 * file's `hand` record in step (a renamed part's hand-set fields stay marked).
 */
import { emitterNameOf, HAND_EFFECT_KEY, isPlainObject, readField, renameEmitterRaw, unmarkHand, type EffectRaw, type FieldOp, type FieldTarget } from './edit'
import { SUB_EVENTS, type SubEvent } from './format'

/** The format's limit on parts in one effect. */
export const MAX_PARTS = 64
/** The format's limits on chains per part and bursts per part. */
export const MAX_CHAINS = 64
export const MAX_BURSTS = 500

type Part = Record<string, unknown>

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** The parts as written (entries that are not objects are kept out). */
export function partsOf(raw: EffectRaw): Part[] {
  return Array.isArray(raw.emitters) ? (raw.emitters.filter(isPlainObject) as Part[]) : []
}

export function partNames(raw: EffectRaw): string[] {
  return partsOf(raw).map(emitterNameOf)
}

const withParts = (raw: EffectRaw, parts: Part[]): EffectRaw => ({ ...raw, emitters: parts })

/** A name not taken yet: "sparks", then "sparks 2", "sparks 3"... */
export function freePartName(taken: Iterable<string>, base: string): string {
  const names = new Set(taken)
  const stem = base.trim().slice(0, 56) || 'part'
  if (!names.has(stem)) return stem
  const bare = stem.replace(/ \d+$/, '')
  for (let i = 2; ; i++) {
    const next = `${bare} ${i}`
    if (!names.has(next)) return next
  }
}

/** The links (sub-emitters) a part has, as written. */
export function chainsOf(raw: EffectRaw, part: string): Part[] {
  const list = readField(raw, { emitter: part, path: ['subEmitters'] })
  return Array.isArray(list) ? (list.filter(isPlainObject) as Part[]) : []
}

const targetOf = (link: Part): string => (typeof link.emitter === 'string' ? link.emitter : '')

/** Parts that `part` starts, directly or through others (in no particular order). */
export function descendants(raw: EffectRaw, part: string): string[] {
  const out: string[] = []
  const visit = (name: string) => {
    for (const link of chainsOf(raw, name)) {
      const next = targetOf(link)
      if (!next || next === part || out.includes(next)) continue
      out.push(next)
      visit(next)
    }
  }
  visit(part)
  return out
}

/** Parts that start `part` (their links name it). */
export function startedBy(raw: EffectRaw, part: string): string[] {
  return partNames(raw).filter((name) => chainsOf(raw, name).some((link) => targetOf(link) === part))
}

// --- the list of parts -----------------------------------------------------------------------

/** A plain new part: a gentle stream of soft dots in the effect's main color. */
export function blankPart(name: string, color = '#ffffff'): Part {
  return {
    name,
    rate: 12,
    lifetime: [0.8, 1.2],
    speed: [0.6, 1.2],
    spread: 20,
    size: [0.12, 0.2],
    color: [color, color],
    opacity: [0, 1, 0],
    render: { shape: 'soft' },
  }
}

/** A new beam part: one glowing beam each cycle from the object to a point beside it (aimed by game code or the object's target). */
export function blankBeam(name: string, color = '#ffffff'): Part {
  return {
    name,
    rate: 0,
    bursts: [{ time: 0, count: 1 }],
    max: 4,
    lifetime: 0.6,
    speed: 0,
    size: 0.08,
    color: ['#ffffff', color],
    opacity: [1, 1, 0],
    brightness: 4,
    beam: { to: [3, 0.5, 0], glow: 2 },
    render: { blend: 'add' },
  }
}

/** A new trail of the object's path: a soft streak that fades behind it while it moves. */
export function blankTrail(name: string, color = '#ffffff'): Part {
  return {
    name,
    rate: 0,
    size: 0.3,
    sizeOverLife: [1, 0.2],
    color: ['#ffffff', color],
    opacity: [0.9, 0],
    brightness: 2,
    ribbon: { length: 0.3 },
    render: { blend: 'add' },
  }
}

/** A new bending part: a gentle heat haze rising from the object (bends the picture behind it; no color). */
export function blankBend(name: string): Part {
  return {
    name,
    rate: 4,
    lifetime: [1.2, 1.8],
    speed: [0.3, 0.5],
    spread: 8,
    size: [0.7, 1],
    sizeOverLife: [0.7, 1.2],
    opacity: [0, 1, 0],
    forces: { gravity: -0.4 },
    distort: { kind: 'haze' },
  }
}

/** A new part that breaks the object's own picture into its pixels, which burst out and fall. */
export function blankPictureBreak(name: string): Part {
  return {
    name,
    rate: 0,
    bursts: [{ time: 0, count: 5000 }],
    max: 2048,
    lifetime: [0.7, 1.2],
    speed: [1.2, 2.6],
    spread: 30,
    shape: { type: 'picture', outward: 0.8 },
    rotation: 0,
    opacity: [1, 1, 0],
    forces: { gravity: 6, drag: 1 },
    render: { shape: 'square', blend: 'normal' },
  }
}

/** Adds a part (after `after`, else at the end) under a free name. Returns the file and the name it got. */
export function addPart(raw: EffectRaw, part: Part, after?: string | null): { raw: EffectRaw; name: string } {
  const parts = partsOf(raw)
  const name = freePartName(parts.map(emitterNameOf), emitterNameOf(part))
  const fresh = { ...clone(part), name }
  const at = after ? parts.findIndex((p) => emitterNameOf(p) === after) : -1
  const next = at >= 0 ? [...parts.slice(0, at + 1), fresh, ...parts.slice(at + 1)] : [...parts, fresh]
  return { raw: withParts(raw, next), name }
}

/**
 * The part called `name` of another effect's JSON, with the parts it starts
 * (a firework's rocket comes with its burst), ready for `addParts`.
 */
export function partWithChain(source: EffectRaw, name: string): Part[] {
  const keep = new Set([name, ...descendants(source, name)])
  return partsOf(source)
    .filter((p) => keep.has(emitterNameOf(p)))
    .map((p) => clone(p))
}

/**
 * Adds parts copied from elsewhere (`partWithChain`): each gets a free name,
 * and their links to each other follow the new names; links to parts that did
 * not come along are dropped. Returns the file and the names given (in order).
 */
export function addParts(raw: EffectRaw, incoming: readonly Part[]): { raw: EffectRaw; names: string[] } {
  const taken = partNames(raw)
  const renamed = new Map<string, string>()
  for (const part of incoming) {
    const next = freePartName(taken, emitterNameOf(part))
    renamed.set(emitterNameOf(part), next)
    taken.push(next)
  }
  const fresh = incoming.map((part) => {
    const copy: Part = { ...clone(part), name: renamed.get(emitterNameOf(part))! }
    const links = Array.isArray(copy.subEmitters) ? (copy.subEmitters.filter(isPlainObject) as Part[]) : []
    const kept = links.filter((l) => renamed.has(targetOf(l))).map((l) => ({ ...l, emitter: renamed.get(targetOf(l)) }))
    if (kept.length) copy.subEmitters = kept
    else delete copy.subEmitters
    return copy
  })
  return { raw: withParts(raw, [...partsOf(raw), ...fresh]), names: fresh.map(emitterNameOf) }
}

/** A copy of a part right after it; it starts the same parts as the original. */
export function duplicatePart(raw: EffectRaw, name: string): { raw: EffectRaw; name: string } | null {
  const source = partsOf(raw).find((p) => emitterNameOf(p) === name)
  if (!source) return null
  return addPart(raw, source, name)
}

/** Why a name cannot be used for a part (null when it can). */
export function partNameProblem(raw: EffectRaw, from: string, to: string): string | null {
  const name = to.trim()
  if (!name) return 'A part needs a name.'
  if (name.length > 60) return 'Part names are at most 60 letters long.'
  if (name !== from && partNames(raw).includes(name)) return `Another part is called “${name}”.`
  return null
}

/** Renames a part, and every link that starts it, and its marks in the file's `hand` record. Null when the name cannot be used. */
export function renamePart(raw: EffectRaw, from: string, to: string): EffectRaw | null {
  const name = to.trim()
  if (partNameProblem(raw, from, name) || !partNames(raw).includes(from)) return null
  return renameEmitterRaw(raw, from, name)
}

/** Whether a part can be removed: an effect keeps at least one part. */
export function canRemovePart(raw: EffectRaw, name: string): boolean {
  return partsOf(raw).length > 1 && partNames(raw).includes(name)
}

/**
 * The parts removed with `name` when its chained parts go too: those it
 * starts that nothing else (staying) starts.
 */
export function chainedOnlyBy(raw: EffectRaw, name: string): string[] {
  const going = new Set([name])
  // Grow the set until stable: a part goes when every part that starts it goes.
  for (let changed = true; changed; ) {
    changed = false
    for (const candidate of descendants(raw, name)) {
      if (going.has(candidate)) continue
      const starters = startedBy(raw, candidate)
      if (starters.length && starters.every((s) => going.has(s))) {
        going.add(candidate)
        changed = true
      }
    }
  }
  going.delete(name)
  return partNames(raw).filter((n) => going.has(n))
}

/**
 * Removes a part (and, with `withChained`, the parts only it starts). Links to
 * removed parts are dropped from the parts that stay, so nothing is left
 * starting a part that is gone. Null when it would leave no part.
 */
export function removePart(raw: EffectRaw, name: string, options: { withChained?: boolean } = {}): EffectRaw | null {
  if (!canRemovePart(raw, name)) return null
  const going = new Set([name, ...(options.withChained ? chainedOnlyBy(raw, name) : [])])
  const left = partsOf(raw).filter((p) => !going.has(emitterNameOf(p)))
  if (!left.length) return null
  // Parts whose last chain went with the removed part: the mark that the person set their chains goes too.
  const unlinked: FieldTarget[] = []
  const parts = left.map((p) => {
    if (!Array.isArray(p.subEmitters)) return p
    const links = (p.subEmitters.filter(isPlainObject) as Part[]).filter((l) => !going.has(targetOf(l)))
    const copy = { ...p }
    if (links.length) copy.subEmitters = links
    else {
      delete copy.subEmitters
      unlinked.push({ emitter: emitterNameOf(p), path: ['subEmitters'] })
    }
    return copy
  })
  return unmarkHand(withParts(raw, parts), unlinked)
}

/** Moves a part to position `to` in the list (clamped). */
export function movePart(raw: EffectRaw, name: string, to: number): EffectRaw {
  const parts = partsOf(raw)
  const from = parts.findIndex((p) => emitterNameOf(p) === name)
  if (from < 0) return raw
  const index = Math.max(0, Math.min(parts.length - 1, Math.round(to)))
  if (index === from) return raw
  const next = [...parts]
  const [part] = next.splice(from, 1)
  next.splice(index, 0, part!)
  return withParts(raw, next)
}

// --- chains ----------------------------------------------------------------------------------

/** Plain words for when a chain starts its part. */
export const CHAIN_EVENT_LABELS: Record<SubEvent, string> = {
  death: 'When a particle ends',
  collide: 'When a particle hits the ground',
  birth: 'When a particle starts',
}

/**
 * Parts `from` may start: not itself, not one it already starts, and none
 * that starts `from` (directly or through others): a chain must end.
 */
export function chainTargets(raw: EffectRaw, from: string, keep?: string): string[] {
  const already = new Set(chainsOf(raw, from).map(targetOf))
  if (keep) already.delete(keep)
  return partNames(raw).filter((name) => name !== from && !already.has(name) && !descendants(raw, name).includes(from))
}

/** The change that sets a part's list of links (an empty list removes it). */
function chainListOp(part: string, list: readonly Part[]): FieldOp {
  return { emitter: part, path: ['subEmitters'], value: list.length ? list.map((l) => ({ ...l })) : undefined }
}

/** A new chain from `from`: the first part it may start, when a particle ends, 10 particles. Null when there is none to start. */
export function addChainOps(raw: EffectRaw, from: string, event: SubEvent = 'death'): FieldOp[] | null {
  const links = chainsOf(raw, from)
  if (links.length >= MAX_CHAINS) return null
  const target = chainTargets(raw, from)[0]
  if (!target) return null
  return [chainListOp(from, [...links, { on: event, emitter: target, count: 10 }])]
}

/** Changes one chain of `from` (its event, part, count, chance or speed kept). */
export function setChainOps(raw: EffectRaw, from: string, index: number, patch: Record<string, unknown>): FieldOp[] {
  const links = chainsOf(raw, from)
  if (!links[index]) return []
  const next = links.map((l, i) => {
    if (i !== index) return l
    const merged: Part = { ...l }
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete merged[key]
      else merged[key] = value
    }
    if (merged.on !== undefined && !(SUB_EVENTS as readonly unknown[]).includes(merged.on)) delete merged.on
    return merged
  })
  return [chainListOp(from, next)]
}

export function removeChainOps(raw: EffectRaw, from: string, index: number): FieldOp[] {
  const links = chainsOf(raw, from)
  if (!links[index]) return []
  return [chainListOp(from, links.filter((_, i) => i !== index))]
}

// --- bursts ----------------------------------------------------------------------------------

/** A part's bursts as written. */
export function burstsOf(raw: EffectRaw, part: string): Part[] {
  const list = readField(raw, { emitter: part, path: ['bursts'] })
  return Array.isArray(list) ? (list.filter(isPlainObject) as Part[]) : []
}

function burstListOp(part: string, list: readonly Part[]): FieldOp {
  return { emitter: part, path: ['bursts'], value: list.length ? list.map((b) => ({ ...b })) : undefined }
}

/** A new burst after the last one (a quarter second later, as many particles), or 10 at the start. */
export function addBurstOps(raw: EffectRaw, part: string): FieldOp[] | null {
  const list = burstsOf(raw, part)
  if (list.length >= MAX_BURSTS) return null
  const last = list[list.length - 1]
  const time = last ? Math.round(((Number(last.time ?? 0) || 0) + 0.25) * 100) / 100 : 0
  const count = last && typeof last.count === 'number' ? last.count : 10
  return [burstListOp(part, [...list, { time, count }])]
}

/**
 * Changes one burst. Values equal to the format's defaults (repeats 1, every
 * 0.1 s, chance 1) are left out of the file, so it stays short.
 */
export function setBurstOps(raw: EffectRaw, part: string, index: number, patch: Record<string, unknown>): FieldOp[] {
  const list = burstsOf(raw, part)
  if (!list[index]) return []
  const defaults: Record<string, unknown> = { cycles: 1, interval: 0.1, chance: 1 }
  const next = list.map((b, i) => {
    if (i !== index) return b
    const merged: Part = { ...b }
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || (key in defaults && defaults[key] === value)) delete merged[key]
      else merged[key] = value
    }
    if (merged.count === undefined) merged.count = 10
    return merged
  })
  return [burstListOp(part, next)]
}

export function removeBurstOps(raw: EffectRaw, part: string, index: number): FieldOp[] {
  const list = burstsOf(raw, part)
  if (!list[index]) return []
  return [burstListOp(part, list.filter((_, i) => i !== index))]
}
