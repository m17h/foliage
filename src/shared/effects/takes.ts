/**
 * Takes: variations of an effect made by the engine, instantly and without
 * AI (the workbench's Takes strip). Each take changes a few things about the
 * effect, the same way for all of its parts so it stays one effect: its
 * colors turned around the color wheel (snapped back onto the palette when
 * the effect or the project's effect style has one), swirl, speed, how many,
 * size, lifetime and spread, each within sensible bounds and the format's
 * limits. Nothing else changes: pictures, blending, pixel-art settings,
 * timing and chains stay as made.
 *
 * Pins: fields the person pinned or set by hand never change. Both are the
 * file's `hand` record (shared/effects/edit.ts): pinning a setting in the
 * workbench marks it as set by hand, so Claude's `set` keeps it too, and
 * unpinning takes the mark away. A mark on a field covers what is inside it
 * and what holds it (a pinned `forces.turbulence` keeps its strength).
 *
 * Takes are deterministic: the same effect, seed, amount and palette make
 * the same takes (tests check them; Shuffle is a new seed), and no two in a
 * strip change the same things the same way. Pure and unit tested.
 */
import { hexToRgb, hslToRgb, makeRecolor, rgbToHsl, seededRandom } from './curves'
import { applyOps, compactHandFields, handRecord, HAND_EFFECT_KEY, isPlainObject, markHand, mergeEffect, readField, sameValue, tidy, type EffectRaw, type FieldOp, type FieldTarget, type TunedValue } from './edit'
import { partKind, validateEffect, type EffectDoc, type Emitter, type Gradient, type Range } from './format'
import { paletteMatcher } from './picture'

/** Takes in the strip. */
export const TAKE_COUNT = 6
/** "How different" when nothing is chosen (0 barely, 1 a lot). */
export const DEFAULT_TAKE_AMOUNT = 0.5

/** What a take may change. */
export const TAKE_ASPECTS = ['hue', 'swirl', 'speed', 'count', 'size', 'lifetime', 'spread'] as const
export type TakeAspect = (typeof TAKE_ASPECTS)[number]

/** Largest change of a number at amount 1: times or divided by this. */
const MAX_FACTOR = 2.4
/** Largest turn of the colors at amount 1 (degrees). */
const MAX_HUE = 55
/** Largest change of the spread at amount 1 (degrees). */
const MAX_SPREAD = 35

export interface TakeOptions {
  seed: number
  /** How different the takes are: 0 barely, 1 a lot (default 0.5). */
  amount?: number
  /** Colors the takes keep to (the effect's `pixel.palette`, else the project's effect style), resolved by the caller. */
  palette?: readonly string[] | null
  count?: number
}

export interface Take {
  /** 0-based place in the strip. */
  index: number
  /** The changes, from the effect it was made from. */
  ops: FieldOp[]
  /** The effect with the take applied (the file's JSON). */
  raw: EffectRaw
  /** What changed, in a few words ("bluer", "faster", "more swirl"). */
  words: string[]
}

// --- pins ------------------------------------------------------------------------------------------

const keyOf = (target: FieldTarget) => target.emitter ?? HAND_EFFECT_KEY

/** Whether two dotted paths are the same field or one holds the other. */
export function pathsTouch(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`)
}

/** Whether the file pins this field (it, or a field holding it or inside it, is marked as set by hand). */
export function isPinned(raw: EffectRaw, target: FieldTarget): boolean {
  const field = target.path.join('.')
  return (handRecord(raw)[keyOf(target)] ?? []).some((f) => pathsTouch(f, field))
}

/** How many of these fields the file pins: none, some or all. */
export function pinState(raw: EffectRaw, targets: readonly FieldTarget[]): 'none' | 'some' | 'all' {
  if (!targets.length) return 'none'
  const pinned = targets.filter((t) => isPinned(raw, t)).length
  return pinned === 0 ? 'none' : pinned === targets.length ? 'all' : 'some'
}

/**
 * The `hand` record with these fields pinned (`on`) or unpinned. Unpinning takes away every mark
 * that touches the field (a mark on the object holding it too), so the field is free again.
 */
export function setPinned(raw: EffectRaw, targets: readonly FieldTarget[], on: boolean): EffectRaw {
  const hand = handRecord(raw)
  for (const t of targets) {
    const key = keyOf(t)
    const field = t.path.join('.')
    const list = hand[key] ?? []
    if (on) {
      if (!list.some((f) => pathsTouch(f, field))) hand[key] = compactHandFields([...list, field])
    } else hand[key] = list.filter((f) => !pathsTouch(f, field))
  }
  const tidyHand = Object.fromEntries(Object.entries(hand).filter(([, list]) => list.length > 0))
  const { hand: _old, ...rest } = raw
  void _old
  return Object.keys(tidyHand).length ? { ...rest, hand: tidyHand } : rest
}

// --- what a take changed ---------------------------------------------------------------------------

/**
 * The fields that differ between two versions of an effect, as the editor marks them: the
 * leaves of objects (`forces.turbulence`), lists and values whole (`color`, `bursts`), per part
 * present in both. Parts added or removed and the file's bookkeeping are not listed.
 */
export function changedFields(before: EffectRaw, after: EffectRaw): FieldTarget[] {
  const out: FieldTarget[] = []
  const walk = (a: unknown, b: unknown, emitter: string | null, path: string[]) => {
    if (sameValue(a, b)) return
    // An object on one side and nothing on the other (forces a take added): the fields inside it.
    if ((isPlainObject(a) || a === undefined) && (isPlainObject(b) || b === undefined)) {
      const x = (a ?? {}) as Record<string, unknown>
      const y = (b ?? {}) as Record<string, unknown>
      for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) walk(x[key], y[key], emitter, [...path, key])
      return
    }
    out.push({ emitter, path })
  }
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (key === 'emitters' || key === 'hand' || key === 'format' || key === 'version') continue
    walk(before[key], after[key], null, [key])
  }
  const list = (raw: EffectRaw) => (Array.isArray(raw.emitters) ? raw.emitters : [])
  const named = (e: unknown) => (isPlainObject(e) && typeof e.name === 'string' ? e.name : 'main')
  for (const b of list(after)) {
    const name = named(b)
    const a = list(before).find((e) => named(e) === name)
    if (!a || !isPlainObject(a) || !isPlainObject(b)) continue
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (key !== 'name') walk(a[key], b[key], name, [key])
  }
  return out
}

// --- making takes ----------------------------------------------------------------------------------

/** One random number source per take of a seed (takes do not shift when the count changes). */
function takeRandom(seed: number, index: number): () => number {
  return seededRandom((Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca77)) >>> 0)
}

const between = (rand: () => number, a: number, b: number) => a + (b - a) * rand()
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** A factor away from 1: at most MAX_FACTOR^amount, at least a quarter of that (so a change shows). */
function factor(rand: () => number, amount: number, direction: 1 | -1): number {
  const reach = Math.log(MAX_FACTOR) * amount
  return Math.exp(direction * between(rand, 0.3, 1) * reach)
}

const pair = (range: Range): [number, number] => (typeof range === 'number' ? [range, range] : [range[0], range[1]])

/** A number as a person would write it: two significant digits (0.033, 0.14, 2.4, 46). */
export function niceNumber(v: number): number {
  if (v === 0 || !Number.isFinite(v)) return v
  const decimals = Math.min(4, Math.max(0, 1 - Math.floor(Math.log10(Math.abs(v)))))
  return tidy(v, decimals)
}

const scaleRange = (range: Range, f: number, lo: number, hi: number): Range => {
  if (typeof range === 'number') return clamp(niceNumber(range * f), lo, hi)
  const a = clamp(niceNumber(range[0] * f), lo, hi)
  const b = clamp(niceNumber(range[1] * f), lo, hi)
  return a === b ? a : [a, b]
}

const HUE_WORDS: [number, string][] = [
  [15, 'redder'],
  [45, 'more orange'],
  [70, 'yellower'],
  [160, 'greener'],
  [200, 'more cyan'],
  [255, 'bluer'],
  [290, 'more purple'],
  [335, 'pinker'],
  [360, 'redder'],
]

/** "bluer", "more orange": the color family a hue (degrees) belongs to. */
export function hueWord(hue: number): string {
  const h = ((hue % 360) + 360) % 360
  return HUE_WORDS.find(([top]) => h < top)?.[1] ?? 'redder'
}

function mapGradient(value: Gradient, fn: (hex: string) => string): Gradient {
  if (typeof value === 'string') return fn(value)
  return (value as unknown[]).map((v) => (typeof v === 'string' ? fn(v) : Array.isArray(v) ? [v[0], fn(v[1] as string)] : v)) as Gradient
}

interface Planner {
  doc: EffectDoc
  raw: EffectRaw
  ops: FieldOp[]
  words: string[]
  pinned(target: FieldTarget): boolean
}

/** Sets a field when the take may change it and the value is different. True when it was set. */
function put(p: Planner, target: FieldTarget, value: unknown, now: unknown): boolean {
  if (p.pinned(target) || sameValue(value, now)) return false
  p.ops.push({ emitter: target.emitter, path: [...target.path], value })
  return true
}

const particles = (e: Emitter) => partKind(e) === 'particles'

/** The effect's colors turned around the color wheel together (and back onto the palette). */
function hueTake(p: Planner, rand: () => number, amount: number, palette: readonly string[] | null): boolean {
  const main = p.doc.color
  const [h, s, l] = rgbToHsl(hexToRgb(main))
  // A gray effect (smoke, dust) has no hue to turn: its colors stay.
  if (s < 0.15) return false
  const direction = rand() < 0.5 ? -1 : 1
  const snap = palette?.length ? paletteMatcher(palette).nearest : null
  // On a palette a small turn can land on the same colors: turn further until something changes.
  for (const scale of snap ? [1, 1.8, 3] : [1]) {
    const degrees = direction * between(rand, 0.35, 1) * MAX_HUE * Math.max(0.15, amount) * scale
    const target = hslToRgb([(((h + degrees / 360) % 1) + 1) % 1, s, l])
    const recolor = makeRecolor(main, `#${target.map((c) => Math.round(clamp(c, 0, 1) * 255).toString(16).padStart(2, '0')).join('')}`)
    if (!recolor) continue
    const color = (hex: string) => (snap ? snap(recolor(hex)) : recolor(hex))
    const before = p.ops.length
    const at = (emitter: string | null, path: string[], value: unknown) => {
      if (value !== undefined) put(p, { emitter, path }, mapGradient(value as Gradient, color), value)
    }
    at(null, ['color'], p.doc.color)
    if (p.doc.light) at(null, ['light', 'color'], p.doc.light.color)
    for (const e of p.doc.emitters) {
      at(e.name, ['color'], e.color)
      if (e.palette) {
        const next = [...new Set(e.palette.map(color))]
        put(p, { emitter: e.name, path: ['palette'] }, next, e.palette)
      }
      if (e.colorVariation) at(e.name, ['colorVariation', 'color'], e.colorVariation.color)
      if (e.render.trail?.color !== undefined) at(e.name, ['render', 'trail', 'color'], e.render.trail.color)
      if (e.beam?.colorOverLength !== undefined) at(e.name, ['beam', 'colorOverLength'], e.beam.colorOverLength)
    }
    if (p.ops.length > before) {
      const [nh] = rgbToHsl(hexToRgb(color(main)))
      p.words.push(hueWord(nh * 360) === hueWord(h * 360) ? 'new colors' : hueWord(nh * 360))
      return true
    }
  }
  return false
}

const turbulenceOf = (e: Emitter) => (typeof e.forces.turbulence === 'number' ? e.forces.turbulence : e.forces.turbulence.strength)

function swirlTake(p: Planner, rand: () => number, amount: number): boolean {
  const parts = p.doc.emitters.filter(particles)
  const swirling = parts.some((e) => turbulenceOf(e) > 0.01)
  // Calm effects get a little swirl; swirling ones more or less.
  const direction: 1 | -1 = !swirling ? 1 : rand() < 0.5 ? -1 : 1
  const f = factor(rand, amount, direction)
  const fresh = tidy(between(rand, 0.15, 0.6) * Math.max(0.2, amount) * 2, 2)
  let changed = false
  for (const e of parts) {
    const now = turbulenceOf(e)
    const next = clamp(niceNumber(now > 0.01 ? now * f : fresh), 0, 10)
    const written = readField(p.raw, { emitter: e.name, path: ['forces', 'turbulence'] })
    const path = isPlainObject(written) ? ['forces', 'turbulence', 'strength'] : ['forces', 'turbulence']
    if (p.pinned({ emitter: e.name, path })) continue
    changed = put(p, { emitter: e.name, path }, next, now) || changed
  }
  if (changed) p.words.push(direction > 0 ? 'more swirl' : 'less swirl')
  return changed
}

function rangeTake(p: Planner, rand: () => number, amount: number, field: 'speed' | 'size' | 'lifetime', words: [string, string]): boolean {
  const direction: 1 | -1 = rand() < 0.5 ? -1 : 1
  // Lifetime changes the timing a lot: it moves less.
  const f = field === 'lifetime' ? Math.pow(factor(rand, amount, direction), 0.6) : factor(rand, amount, direction)
  const limits: Record<typeof field, [number, number]> = { speed: [0, 100], size: [0.001, 50], lifetime: [0.05, 60] }
  const [lo, hi] = limits[field]
  let changed = false
  for (const e of p.doc.emitters) {
    // Speed and lifetime belong to particles (and a beam's life); size is every part's width too.
    if (field === 'speed' && !particles(e)) continue
    // A part that stays for good (a loot beam lives 600 s) keeps its life.
    if (field === 'lifetime' && (partKind(e) === 'ribbon' || pair(e.lifetime)[1] > 20)) continue
    changed = put(p, { emitter: e.name, path: [field] }, scaleRange(e[field], f, lo, hi), e[field]) || changed
  }
  if (changed) p.words.push(direction > 0 ? words[0] : words[1])
  return changed
}

function countTake(p: Planner, rand: () => number, amount: number): boolean {
  const direction: 1 | -1 = rand() < 0.5 ? -1 : 1
  const f = factor(rand, amount, direction)
  let changed = false
  for (const e of p.doc.emitters) {
    if (partKind(e) === 'ribbon') continue
    let part = false
    if (e.rate > 0) part = put(p, { emitter: e.name, path: ['rate'] }, Math.max(e.rate >= 1 ? 1 : 0.1, niceNumber(clamp(e.rate * f, 0, 20_000))), e.rate) || part
    if (e.ratePerMeter > 0) part = put(p, { emitter: e.name, path: ['ratePerMeter'] }, niceNumber(clamp(e.ratePerMeter * f, 0, 1000)), e.ratePerMeter) || part
    if (e.bursts.length) {
      const written = readField(p.raw, { emitter: e.name, path: ['bursts'] })
      const list = Array.isArray(written) ? written : []
      const next = list.map((b) => (isPlainObject(b) && typeof b.count === 'number' ? { ...b, count: Math.round(clamp(b.count * f, 1, 5000)) } : b))
      part = put(p, { emitter: e.name, path: ['bursts'] }, next, list) || part
    }
    // More particles need room: the most alive at once grows with them (never shrinks).
    if (f > 1 && part) put(p, { emitter: e.name, path: ['max'] }, Math.min(100_000, Math.ceil(e.max * f)), e.max)
    changed = changed || part
  }
  if (changed) p.words.push(direction > 0 ? 'more' : 'fewer')
  return changed
}

function spreadTake(p: Planner, rand: () => number, amount: number): boolean {
  const direction = rand() < 0.5 ? -1 : 1
  const delta = direction * between(rand, 0.3, 1) * MAX_SPREAD * amount
  let changed = false
  for (const e of p.doc.emitters) {
    // Balls send particles outward whatever the spread; only aimed parts have one that shows.
    if (!particles(e) || e.shape.type === 'sphere') continue
    changed = put(p, { emitter: e.name, path: ['spread'] }, Math.round(clamp(e.spread + delta, 0, 180)), e.spread) || changed
  }
  if (changed) p.words.push(delta > 0 ? 'wider' : 'narrower')
  return changed
}

function applyAspect(aspect: TakeAspect, p: Planner, rand: () => number, amount: number, palette: readonly string[] | null): boolean {
  switch (aspect) {
    case 'hue':
      return hueTake(p, rand, amount, palette)
    case 'swirl':
      return swirlTake(p, rand, amount)
    case 'speed':
      return rangeTake(p, rand, amount, 'speed', ['faster', 'slower'])
    case 'size':
      return rangeTake(p, rand, amount, 'size', ['bigger', 'smaller'])
    case 'lifetime':
      return rangeTake(p, rand, amount, 'lifetime', ['lasts longer', 'shorter'])
    case 'count':
      return countTake(p, rand, amount)
    case 'spread':
      return spreadTake(p, rand, amount)
  }
}

/**
 * Takes of an effect (its file's JSON): each changes two to four aspects, a different one
 * first in each take so the strip shows a range. Pinned and hand-set fields stay. An effect
 * that cannot be read, or whose every changeable field is pinned, has no takes.
 */
export function makeTakes(raw: EffectRaw, options: TakeOptions): Take[] {
  const checked = validateEffect(raw)
  if (!checked.ok) return []
  const amount = clamp(options.amount ?? DEFAULT_TAKE_AMOUNT, 0.05, 1)
  const count = clamp(Math.round(options.count ?? TAKE_COUNT), 1, 12)
  const palette = options.palette?.length ? options.palette : null
  const hand = handRecord(raw)
  const pinned = (target: FieldTarget) => (hand[keyOf(target)] ?? []).some((f) => pathsTouch(f, target.path.join('.')))
  const takes: Take[] = []
  // What each take changed, in words: no two takes in the strip say the same ("New colors, slower" twice).
  const seen = new Set<string>()
  // Each take leads with the next aspect from a place the seed picks, so the leads differ across the strip.
  const start = Math.floor(takeRandom(options.seed, -1)() * TAKE_ASPECTS.length)
  // A few more tries than takes, for those that came out like another or changed nothing.
  for (let attempt = 0; attempt < count * 3 && takes.length < count; attempt++) {
    const rand = takeRandom(options.seed, attempt)
    const p: Planner = { doc: checked.doc, raw, ops: [], words: [], pinned }
    const lead = TAKE_ASPECTS[(start + attempt) % TAKE_ASPECTS.length]!
    // Then one to three more, in a shuffled order.
    const rest = TAKE_ASPECTS.filter((a) => a !== lead)
      .map((a) => ({ a, k: rand() }))
      .sort((x, y) => x.k - y.k)
      .map((x) => x.a)
    const wanted = 2 + Math.floor(rand() * 3)
    let done = 0
    for (const aspect of [lead, ...rest]) {
      if (done >= wanted) break
      if (applyAspect(aspect, p, rand, amount, palette)) done++
    }
    if (!p.ops.length) continue
    const said = [...p.words].sort().join('|')
    if (seen.has(said)) continue
    const next = applyOps(raw, p.ops)
    if (!validateEffect(next).ok) continue
    seen.add(said)
    takes.push({ index: takes.length, ops: p.ops, raw: next, words: p.words })
  }
  return takes
}

// --- Claude's takes and keeping one --------------------------------------------------------------

/** Claude's takes at most (`view_effect` `variants`). */
export const MAX_VARIANTS = 6

export type PatchTake = { index: number; ok: true; raw: EffectRaw; kept: TunedValue[]; changed: number } | { index: number; ok: false; error: string }

/**
 * Claude's takes (`view_effect` `variants`: partial effects, as `set` takes them) on the effect
 * as it is: each merged on its own (shared/effects/edit.ts `mergeEffect`), hand-set and pinned
 * values kept unless `force`. Nothing is written.
 */
export function patchTakes(raw: EffectRaw, patches: readonly Record<string, unknown>[], options: { force?: boolean } = {}): PatchTake[] {
  return patches.slice(0, MAX_VARIANTS).map((patch, index) => {
    const merged = mergeEffect(raw, patch, { force: options.force })
    return merged.ok ? { index, ok: true as const, raw: merged.raw, kept: merged.kept, changed: merged.changed } : { index, ok: false as const, error: merged.error }
  })
}

/**
 * The effect after the person keeps a take: the take's values, each field it changed marked as
 * set by hand (Claude's later changes and new takes keep them).
 */
export function keptTake(base: EffectRaw, take: EffectRaw): EffectRaw {
  return markHand(take, changedFields(base, take))
}

/** A take's words as a short line: "Bluer, faster, more swirl". */
export function takeTitle(words: readonly string[]): string {
  const text = words.join(', ')
  return text ? text[0]!.toUpperCase() + text.slice(1) : 'A take'
}
