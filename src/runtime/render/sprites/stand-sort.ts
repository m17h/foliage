/**
 * "Sort by where things stand": draw order of a top-down 2D scene, the same
 * in the editor and in Play. It is only draw order: no transform (and no z)
 * is ever changed, so physics never notices.
 *
 * A scene opts in with `sort2d: "feet"` (the three.js Scene carries it as
 * `userData.sort2d`). Inside each layer the see-through things (every
 * sprite) then draw in five slots:
 *   0 below   tile layers marked `userData.sortSlot = 'below'` (ground)
 *   1 flat    sprites with `sort: "flat"` (rugs, paths, plates; and sprites that
 *             say nothing but lie below z = -0.25, where ground goes), by Z then `order`
 *   2 feet    everything standing, by the world y of its stand line
 *             (higher up the screen first, so lower draws in front), then Z,
 *             then `order`
 *   3 none    sprites with `sort: "none"`, by Z then `order`, over the standing ones
 *   4 above   tile layers marked `userData.sortSlot = 'above'` (tree tops, roofs)
 *   5 free    things that belong to no object (editor helpers), as before
 *
 * The stand line of a thing is the pivot of the outermost object above it
 * (or itself) that stands: has a standing sprite or an effect. So a held
 * sword, a hat, a sprite's shadow and stacked images, and an effect parented
 * to a character sort with that character; a free-standing effect by its own
 * pivot. A sprite's `sortOffset` (meters) moves its line up or down. Tile
 * rows (or anything else) may give their own line as `userData.standY`
 * (world y), which wins.
 *
 * Each object's slot and line are worked out once per render (the renderer's
 * frame counter stamps them), so sorting thousands of sprites costs one walk
 * up each one's parents plus the comparisons.
 */
import type { Object3D, WebGLRenderer } from 'three'
import { spriteDepthSort, type SortItem } from './math'

/** What three.js passes to a transparent sort function, with the object drawn. */
export interface StandSortItem extends SortItem {
  object: Object3D
}

export type SortSlot = 'below' | 'above'

export const SLOT = { below: 0, flat: 1, feet: 2, none: 3, above: 4, free: 5 } as const

interface Info {
  stamp: number
  /** The scene this object is in sorts by feet. */
  feet: boolean
  slot: number
  /** World y of the stand line (slot feet). */
  y: number
}

/** A sprite component as far as sorting cares. */
interface SortFields {
  sort?: 'feet' | 'flat' | 'none'
  sortOffset?: number
}

const INFO = '__standSort'

/** Sprites without a `sort` below this z are ground (flat). */
export const FLAT_BELOW = -0.25

/** The sprite component of an entity object's own sprite, or null. */
function ownSprite(entityObject: Object3D): SortFields | null {
  for (const child of entityObject.children) {
    const view = (child.userData.spriteView ?? child.userData.sprite) as { component?: SortFields } | undefined
    if (view?.component) return view.component
  }
  return null
}

function hasEffect(entityObject: Object3D): boolean {
  for (const child of entityObject.children) if (child.userData.effect) return true
  return false
}

const isEntityObject = (o: Object3D) => (o as { isGroup?: boolean }).isGroup === true && o.userData.entityId !== undefined

/** World y of an object's origin (its matrix as last updated). */
const worldY = (o: Object3D) => o.matrixWorld.elements[13]!

/** Slot and stand line of one drawn object (cached per render stamp). */
export function standInfo(object: Object3D, stamp: number): Info {
  const cached = object.userData[INFO] as Info | undefined
  if (cached && cached.stamp === stamp) return cached
  let slot: SortSlot | null = null
  let ownEntity: Object3D | null = null
  let stander: Object3D | null = null
  let standerSprite: SortFields | null = null
  let ownLine: number | null = null
  let root: Object3D = object
  for (let o: Object3D | null = object; o; o = o.parent) {
    const ud = o.userData
    if (slot === null && (ud.sortSlot === 'below' || ud.sortSlot === 'above')) slot = ud.sortSlot
    if (ownLine === null && typeof ud.standY === 'number' && Number.isFinite(ud.standY)) ownLine = ud.standY
    if (isEntityObject(o)) {
      const sprite = ownSprite(o)
      if (!ownEntity) ownEntity = o
      // Only standing things gather their children; flat and unsorted parents don't.
      if ((sprite && (sprite.sort ?? 'feet') === 'feet') || (!sprite && hasEffect(o))) {
        stander = o
        standerSprite = sprite
      }
    }
    root = o
  }
  const feet = root.userData.sort2d === 'feet'
  const info: Info = cached ?? { stamp, feet, slot: SLOT.free, y: 0 }
  info.stamp = stamp
  info.feet = feet
  info.y = 0
  if (slot) info.slot = SLOT[slot]
  else if (ownLine !== null) {
    info.slot = SLOT.feet
    info.y = ownLine
  } else if (!ownEntity) info.slot = SLOT.free
  else {
    const own = ownSprite(ownEntity)
    // Not said: ground pictures (below z = -0.25, where ground goes) lie flat; everything else stands.
    const mode = own?.sort ?? (ownEntity.matrixWorld.elements[14]! < FLAT_BELOW ? 'flat' : 'feet')
    if (own && mode === 'flat') info.slot = SLOT.flat
    else if (own && mode === 'none') info.slot = SLOT.none
    else {
      const by = stander ?? ownEntity
      info.slot = SLOT.feet
      info.y = worldY(by) + ((stander ? standerSprite?.sortOffset : own?.sortOffset) ?? 0)
    }
  }
  object.userData[INFO] = info
  return info
}

/** Stand lines closer than this (meters) count as the same line. */
const SAME_LINE = 1e-6

/**
 * Compares two items of a scene sorted by feet. Slot first, then (standing
 * things) the stand line, then the plain order (`spriteDepthSort`).
 */
export function compareStanding(a: StandSortItem, b: StandSortItem, ia: Info, ib: Info): number {
  if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder
  if (ia.slot !== ib.slot) return ia.slot - ib.slot
  if (ia.slot === SLOT.feet) {
    const dy = ib.y - ia.y
    if (dy > SAME_LINE || dy < -SAME_LINE) return dy
  }
  return spriteDepthSort(a, b)
}

/** The renderer whose frame counter stamps the cached slots and lines (set by `configureRenderer`). */
let active: Pick<WebGLRenderer, 'info'> | null = null

/** Uses this renderer's frame counter for the per-render cache. */
export function useStandSortRenderer(renderer: Pick<WebGLRenderer, 'info'>): void {
  active = renderer
}

/**
 * The transparent sort of scene content: scenes sorted by feet use the slots
 * and stand lines above, every other scene exactly `spriteDepthSort`.
 */
export function standAwareSort(a: StandSortItem, b: StandSortItem): number {
  if (!a.object || !b.object) return spriteDepthSort(a, b)
  const stamp = active?.info.render.frame ?? 0
  const ia = standInfo(a.object, stamp)
  if (!ia.feet) return spriteDepthSort(a, b)
  const ib = standInfo(b.object, stamp)
  return compareStanding(a, b, ia, ib)
}

/** `standAwareSort`, stamped by this renderer's frames. */
export function makeTransparentSort(renderer: Pick<WebGLRenderer, 'info'>): (a: StandSortItem, b: StandSortItem) => number {
  useStandSortRenderer(renderer)
  return standAwareSort
}
