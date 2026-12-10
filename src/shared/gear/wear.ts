/**
 * Dressing a layered character: gear becomes extra parts of the rig, each
 * riding on the part its slot names (a helmet on the head, a sword on the
 * front arm, a boot on each leg), so the composer moves, turns, mirrors,
 * smears and outlines it with that part in every animation and facing.
 *
 *   const dressed = wearGear(rig, [{ slot: 'head', item: 'armor/iron-helmet', look }], lookup)
 *   composer.composeSheet(dressed.rig, animations, { overrides: { images: hideImages(rig, dressed.hidden, lookup) } })
 *
 * Gear parts are named "gear:<slot>" ("gear:<slot>:<part>" when the item has
 * pieces on several parts); their pixels come from `dressed.images` (by
 * source key), which the caller's image lookup must answer first.
 */
import { RIG_VIEWS, type RigDoc, type RigPart, type RigPartView, type RigSource, type RigView, type Vec2 } from '../rig/format'
import { createImage, type PixelImage } from '../rig/image'
import { rigViews, viewSource } from '../rig/views'
import type { GearFit, GearMount, GearPlace } from './format'
import { lookFrame, type GearLook } from './look'

/** One thing worn: its slot, the item ("table/id") and its look (null: nothing to draw). */
export interface WornItem {
  slot: string
  item: string
  look: GearLook | null
  /** The inventory slot's `shows` (a hint of where, used when the character has no place for the slot). */
  hint?: string
}

export interface Dressed {
  rig: RigDoc
  /** Pixels of the gear parts, by source key. */
  images: Map<string, PixelImage>
  /** Parts hidden by what is worn (hair under a helmet). */
  hidden: string[]
  /** Slot -> how it was placed (for editors: guessed, missing facings). */
  report: Record<string, { mount: GearMount | null; guessed: boolean; parts: string[]; missing: RigView[]; problem?: string }>
}

export type ImageLookup = (source: RigSource) => PixelImage | null

export const GEAR_PREFIX = 'gear:'

/** Is this part gear added by `wearGear`? */
export const isGearPart = (name: string): boolean => name.startsWith(GEAR_PREFIX)

/** The slot a gear part belongs to ("gear:feet:legBack" -> "feet"), or null. */
export function gearSlotOf(part: string): string | null {
  if (!isGearPart(part)) return null
  return part.slice(GEAR_PREFIX.length).split(':')[0] ?? null
}

// --- where a slot goes when the character doesn't say -------------------------------------------------

/** Hints a slot's `shows` can give, and the parts they look for (first that exists wins). */
const HINTS: [RegExp, RegExp[]][] = [
  [/^(head|helmet|hat|helm|hood|crown|face|mask|hair|ears?)$/i, [/^head$/i, /head/i]],
  [/^(hand|main|mainhand|main-hand|weapon|right-?hand|hand-?right|hand-?r|held|tool)$/i, [/^hand-?(front|r|right)$/i, /^(front|r|right)-?hand$/i, /^handfront$/i, /^(item|weapon|held)$/i, /hand.*(front|right|_r)/i, /^forearm-?(front|r|right)$/i, /^arm-?(front|r|right)$/i, /arm.*(front|right|_r)/i, /^hand$/i]],
  [/^(offhand|off-hand|shield|left-?hand|hand-?left|hand-?l|second)$/i, [/^hand-?(back|l|left)$/i, /^(back|l|left)-?hand$/i, /^handback$/i, /hand.*(back|left|_l)/i, /^forearm-?(back|l|left)$/i, /^arm-?(back|l|left)$/i, /arm.*(back|left|_l)/i]],
  [/^(body|chest|torso|armor|armour|shirt|top|coat|robe|clothes)$/i, [/^(torso|body|chest)$/i, /torso|chest|body/i]],
  [/^(back|cape|cloak|wings?|quiver|backpack)$/i, [/^(torso|body|chest)$/i, /torso|chest|body/i]],
  [/^(feet|boots?|shoes?)$/i, [/^(leg|foot|shin|calf)-?(front|back|r|l|right|left)$/i, /foot|feet|shin|calf|lowerleg/i, /leg/i]],
  [/^(legs|pants|trousers|skirt)$/i, [/^(leg|thigh)-?(front|back|r|l|right|left)$/i, /thigh|upperleg/i, /leg/i]],
  [/^(hands|gloves?|gauntlets?)$/i, [/^hand-?(front|back|r|l|right|left)$/i, /hand/i]],
  [/^(waist|belt|hips?)$/i, [/^(hips?|pelvis|waist)$/i, /hip|pelvis|waist/i, /^(torso|body)$/i]],
  [/^(neck|necklace|amulet|scarf)$/i, [/^neck$/i, /^(torso|body|chest)$/i]],
]
/** Hints that put the item on every matching part (a boot on each foot). */
const PAIRED = /^(feet|boots?|shoes?|legs|pants|trousers|hands|gloves?|gauntlets?)$/i
/** Hints that go behind what they ride on. */
const BEHIND = /^(back|cape|cloak|wings?|quiver|backpack)$/i

/**
 * Where a slot shows on a character: its own `gear` entry, else a guess from the hint (a part named
 * so, else head, front hand, torso, legs...). Null when it can't show (`show: false` or no part fits).
 */
export function mountFor(rig: Pick<RigDoc, 'parts' | 'gear'>, slot: string, hint?: string): { mount: GearMount; guessed: boolean } | null {
  const own = rig.gear?.[slot]
  if (own) return own.show === false || !own.on.length ? null : { mount: own, guessed: false }
  const h = (hint ?? '').trim()
  if (!h) return null
  const guess = guessMount(rig, slot, h)
  return guess ? { mount: guess, guessed: true } : null
}

/** A place for a slot from its hint (exact part name first). */
export function guessMount(rig: Pick<RigDoc, 'parts'>, slot: string, hint: string): GearMount | null {
  const names = rig.parts.map((p) => p.name)
  const exact = names.find((n) => n.toLowerCase() === hint.toLowerCase()) ?? names.find((n) => n.toLowerCase() === slot.toLowerCase())
  if (exact) return { on: [exact] }
  for (const key of [hint, slot]) {
    const rule = HINTS.find(([re]) => re.test(key))
    if (!rule) continue
    for (const re of rule[1]) {
      const hits = names.filter((n) => re.test(n))
      if (!hits.length) continue
      const on = PAIRED.test(key) ? pairedParts(rig, hits) : [hits[0]!]
      return { on, ...(BEHIND.test(key) ? { behind: true } : {}) }
    }
  }
  return null
}

/** For paired gear (boots), the lowest matching part of each limb (a shin rather than its thigh). */
function pairedParts(rig: Pick<RigDoc, 'parts'>, hits: string[]): string[] {
  const set = new Set(hits)
  // Leave out a part whose child also matched (keep the lower one).
  return hits.filter((n) => !rig.parts.some((p) => p.parent === n && set.has(p.name))).slice(0, 4)
}

// --- dressing -----------------------------------------------------------------------------------

function partPivotOf(part: Pick<RigPart, 'pivot'>, view: RigPartView | undefined, image: PixelImage | null): Vec2 {
  const pivot = view?.pivot ?? part.pivot
  if (pivot) return pivot
  return image ? [image.width / 2, image.height / 2] : [0, 0]
}

/** The place of a slot for one facing: the mount with the facing's changes on top. */
export function placeFor(mount: GearMount, view: RigView | null): GearPlace {
  const v = view ? mount.views?.[view] : undefined
  return { at: v?.at ?? mount.at, rot: v?.rot ?? mount.rot, behind: v?.behind ?? mount.behind, of: v?.of ?? mount.of, show: v?.show ?? mount.show }
}

/** The nudges of an item for one facing (the facing's own on top of the item's). */
export function fitFor(fit: GearFit | undefined, view: RigView | null): { x: number; y: number; rot: number; behind?: boolean } {
  const v = view ? fit?.views?.[view] : undefined
  return { x: (fit?.x ?? 0) + (v?.x ?? 0), y: (fit?.y ?? 0) + (v?.y ?? 0), rot: (fit?.rot ?? 0) + (v?.rot ?? 0), behind: v?.behind ?? fit?.behind }
}

/** The facings a rig draws (mirrored ones follow their source); [null] for a side-view character. */
export function drawnViews(rig: Pick<RigDoc, 'views'>): (RigView | null)[] {
  const views = rigViews(rig)
  if (!views.length) return [null]
  return views.filter((v) => !viewSource(rig, v).mirrored)
}

/** The rig wearing `worn`: gear added as parts, what they hide listed. Pure; the rig is not changed. */
export function wearGear(rig: RigDoc, worn: readonly WornItem[], lookup: ImageLookup): Dressed {
  const images = new Map<string, PixelImage>()
  const hidden = new Set<string>()
  const report: Dressed['report'] = {}
  const added: RigPart[] = []
  const byName = new Map(rig.parts.map((p) => [p.name, p]))
  const views = drawnViews(rig)
  for (const w of worn) {
    const found = mountFor(rig, w.slot, w.hint)
    if (!found) {
      report[w.slot] = { mount: null, guessed: false, parts: [], missing: [], problem: rig.gear?.[w.slot]?.show === false ? 'not shown on this character' : 'no place on this character' }
      continue
    }
    const { mount, guessed } = found
    const pieces = mount.on.filter((n) => byName.has(n))
    const entry: Dressed['report'][string] = { mount, guessed, parts: [], missing: [] }
    report[w.slot] = entry
    if (!pieces.length) {
      entry.problem = `it rides on ${mount.on.map((n) => `"${n}"`).join(', ') || 'no part'}, which this character doesn't have`
      continue
    }
    for (const h of mount.hides ?? []) if (byName.has(h)) hidden.add(h)
    if (!w.look) {
      entry.problem = 'the item has no look to draw'
      continue
    }
    const look = w.look
    const fit = mount.fits?.[w.item]
    for (const partName of pieces) {
      const host = byName.get(partName)!
      const name = pieces.length === 1 ? `${GEAR_PREFIX}${w.slot}` : `${GEAR_PREFIX}${w.slot}:${partName}`
      if (byName.has(name)) continue
      entry.parts.push(name)
      const shape = (view: RigView | null) => {
        const pv = view ? host.views?.[view] : undefined
        const hostImage = lookup(pv?.image !== undefined ? pv.image : host.image)
        const hostPivot = partPivotOf(host, pv, hostImage)
        const place = placeFor(mount, view)
        const nudge = fitFor(fit, view)
        const { index, exact } = lookFrame(look, partName, view)
        if (!exact && view && !entry.missing.includes(view)) entry.missing.push(view)
        const frame = look.frames[index]!
        const key = `gear:${look.key}#${index}`
        images.set(key, frame.image)
        // Art the size of the part's picture lies exactly over it (clothes); other art goes by its grip.
        const overlay = !place.at && !!hostImage && hostImage.width === frame.image.width && hostImage.height === frame.image.height
        const pivot: Vec2 = overlay ? hostPivot : frame.pivot
        const point = place.at ?? hostPivot
        const at: Vec2 = overlay ? [nudge.x, nudge.y] : [point[0] - hostPivot[0] + nudge.x, point[1] - hostPivot[1] + nudge.y]
        return {
          image: key as RigSource,
          pivot,
          at,
          rotation: (place.rot ?? 0) + nudge.rot,
          visible: place.show !== false,
          drawWith: { part: place.of && byName.has(place.of) ? place.of : partName, behind: nudge.behind ?? place.behind ?? false },
        }
      }
      const base = shape(views[0] ?? null)
      const part: RigPart = {
        name,
        parent: partName,
        image: base.image,
        pivot: base.pivot,
        at: base.at,
        rotation: base.rotation,
        scale: [1, 1],
        order: host.order,
        variants: {},
        points: {},
        visible: base.visible,
        outline: host.outline,
        drawWith: base.drawWith,
      }
      if (views[0] !== null) {
        const pv: Partial<Record<RigView, RigPartView>> = {}
        for (const view of views) {
          const s = shape(view)
          pv[view!] = { image: s.image, pivot: s.pivot, at: s.at, rotation: s.rotation, visible: s.visible, drawWith: s.drawWith }
        }
        part.views = pv
      }
      added.push(part)
    }
  }
  if (!added.length && !hidden.size) return { rig, images, hidden: [], report }
  return { rig: added.length ? { ...rig, parts: [...rig.parts, ...added] } : rig, images, hidden: [...hidden], report }
}

/**
 * Image overrides that hide parts while keeping their joints where they are (a clear picture of the
 * same size; a missing image would move the pivot of a part with none set, and so its children).
 */
export function hideImages(rig: Pick<RigDoc, 'parts'>, hidden: readonly string[], lookup: ImageLookup): Record<string, PixelImage> {
  const out: Record<string, PixelImage> = {}
  for (const name of hidden) {
    const part = rig.parts.find((p) => p.name === name)
    if (!part) continue
    const image = part.image ? lookup(part.image) : null
    out[name] = createImage(Math.max(1, image?.width ?? 1), Math.max(1, image?.height ?? 1))
  }
  return out
}

/** Every facing name, for messages. */
export const FACING_NAMES: readonly RigView[] = RIG_VIEWS
