/**
 * Facing directions of layered characters.
 *
 * A character lists its directions in `views`; each is drawn (its parts may
 * override image, pivot, position, rotation, scale, order, visibility and
 * variants per direction under `part.views[direction]`) or mirrored from a
 * drawn one. A mirrored direction is composed from its source direction with
 * the mirrored direction's own part overrides on top (so an asymmetric detail,
 * a sword hand, can be swapped back) and then flipped. Animations are authored
 * once; `walk@up` replaces `walk` for that direction only.
 */
import { mirrorView, RIG_VIEWS, rigOrigin, viewAnimationName, type RigAnimation, type RigDoc, type RigPart, type RigView, type Vec2 } from './format'
import type { PixelImage } from './image'
import type { PlacedPart } from './compose'

/** Directions a rig has (a side-view rig has none: it faces right and is mirrored with flipX). */
export function rigViews(rig: Pick<RigDoc, 'views'>): RigView[] {
  return RIG_VIEWS.filter((v) => rig.views?.[v])
}

export function defaultView(rig: Pick<RigDoc, 'views' | 'defaultView'>): RigView {
  const views = rigViews(rig)
  if (rig.defaultView && views.includes(rig.defaultView)) return rig.defaultView
  if (!views.length) return 'right'
  return views.includes('down') ? 'down' : views[0]!
}

/** The drawn direction a view is composed from, and whether to flip the result. */
export function viewSource(rig: Pick<RigDoc, 'views'>, view: RigView): { source: RigView; mirrored: boolean } {
  const mirror = rig.views?.[view]?.mirror
  return mirror ? { source: mirror, mirrored: true } : { source: view, mirrored: false }
}

const cache = new WeakMap<RigDoc, Map<RigView, RigDoc>>()

function applyView(part: RigPart, view: RigView): RigPart {
  const v = part.views?.[view]
  if (!v) return part
  return {
    ...part,
    image: v.image !== undefined ? v.image : part.image,
    pivot: v.pivot ?? part.pivot,
    at: v.at ?? part.at,
    rotation: v.rotation ?? part.rotation,
    scale: v.scale ?? part.scale,
    order: v.order ?? part.order,
    visible: v.visible ?? part.visible,
    variants: v.variants ? { ...part.variants, ...v.variants } : part.variants,
    drawWith: v.drawWith ?? part.drawWith,
  }
}

/**
 * The rig as seen from one direction: part overrides applied (for a mirrored
 * direction: its source's overrides, then its own). Cached per rig object.
 */
export function rigForView(rig: RigDoc, view: RigView): RigDoc {
  if (!rig.views) return rig
  let byView = cache.get(rig)
  if (!byView) cache.set(rig, (byView = new Map()))
  let out = byView.get(view)
  if (!out) {
    const { source, mirrored } = viewSource(rig, view)
    out = { ...rig, parts: rig.parts.map((p) => (mirrored ? applyView(applyView(p, source), view) : applyView(p, view))) }
    byView.set(view, out)
  }
  return out
}

/** The animation to play for a direction: `name@view`, then the mirrored source's, then `name`. */
export function animationForView(rig: Pick<RigDoc, 'views'>, animations: Record<string, RigAnimation>, name: string, view: RigView): RigAnimation | undefined {
  const own = animations[viewAnimationName(name, view)]
  if (own) return own
  const { source, mirrored } = viewSource(rig, view)
  if (mirrored) {
    const src = animations[viewAnimationName(name, source)]
    if (src) return src
  }
  return animations[name]
}

/** Base animation names (without `@view`). */
export function baseAnimationNames(animations: Record<string, RigAnimation>): string[] {
  return [...new Set(Object.keys(animations).map((k) => (k.includes('@') ? k.slice(0, k.lastIndexOf('@')) : k)))].filter((n) => animations[n] || Object.keys(animations).some((k) => k.startsWith(n + '@')))
}

/** Flips a frame image left-right about the origin's x (whole pixels). Normal maps also flip their x. */
export function mirrorImage(image: PixelImage, originX: number, normal = false): PixelImage {
  const { width: w, height: h, data } = image
  const out = new Uint8ClampedArray(data.length)
  const axis = Math.round(originX * 2) - 1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tx = axis - x
      if (tx < 0 || tx >= w) continue
      const s = (y * w + x) * 4
      const d = (y * w + tx) * 4
      out[d] = normal && data[s + 3]! > 0 ? 255 - data[s]! : data[s]!
      out[d + 1] = data[s + 1]!
      out[d + 2] = data[s + 2]!
      out[d + 3] = data[s + 3]!
    }
  }
  return { width: w, height: h, data: out }
}

/** Part placements of a mirrored frame. */
export function mirrorPlacements(parts: Record<string, PlacedPart>, originX: number): Record<string, PlacedPart> {
  const flip = (p: Vec2): Vec2 => [2 * originX - p[0], p[1]]
  const out: Record<string, PlacedPart> = {}
  for (const [name, p] of Object.entries(parts)) {
    out[name] = {
      pivot: flip(p.pivot),
      angle: 180 - p.angle,
      matrix: [-p.matrix[0], -p.matrix[1], p.matrix[2], p.matrix[3]],
      visible: p.visible,
      points: Object.fromEntries(Object.entries(p.points).map(([k, v]) => [k, flip(v)])),
    }
  }
  return out
}

/** Name of a direction's rest clip in a composed sheet. */
export function restClipName(view: RigView): string {
  return `_rest@${view}`
}

/**
 * The direction closest to a vector (x right, y up, as in game code), among
 * the given ones. 4-direction characters get the nearest of down/up/left/right.
 */
export function nearestView(x: number, y: number, views: readonly RigView[]): RigView | null {
  if (!views.length || (!x && !y)) return null
  const angle = Math.atan2(y, x)
  const angleOf = (v: RigView) => -(RIG_VIEWS.indexOf(v) * Math.PI) / 4
  let best: RigView | null = null
  let diff = Infinity
  for (const v of views) {
    let d = Math.abs(angle - angleOf(v)) % (Math.PI * 2)
    if (d > Math.PI) d = Math.PI * 2 - d
    // Ties (a diagonal input on a 4-direction character) prefer the horizontal direction.
    const score = d - (v === 'left' || v === 'right' ? 1e-6 : 0)
    if (score < diff) [diff, best] = [score, v]
  }
  return best
}

export { mirrorView, rigOrigin }
