/**
 * Views and facing directions of a bake, named as the sprite sheet contract
 * wants (`SPRITE_DIRECTIONS` in shared/sprite.ts): "down" faces the viewer,
 * "right" faces the screen's right, and so on. Clips for a direction are
 * named "<animation>@<direction>"; directions drawn as a mirror image of
 * another are listed in the sheet's `mirror` instead of having frames.
 *
 * The camera never turns: the MODEL turns to each facing (degrees on screen:
 * 0 toward the viewer, 90 screen-right, 180 away, 270 screen-left), so one
 * camera-fixed light lights every direction the same way, as if one artist
 * drew them all.
 */
import { SPRITE_DIRECTIONS, SPRITE_DIRECTIONS_4, SPRITE_DIRECTIONS_ISO_4, directionalAnimation } from '../sprite'
import type { BakeViewName } from './recipe'

/** Screen facing (degrees) of each conventional direction name. */
export const FACING_OF: Readonly<Record<string, number>> = {
  down: 0,
  'down-right': 45,
  right: 90,
  'up-right': 135,
  up: 180,
  'up-left': 225,
  left: 270,
  'down-left': 315,
}

/** Camera tilt (degrees down) per view; isometric is the pixel 2:1 elevation. */
export const VIEW_PITCH: Readonly<Record<BakeViewName, number>> = { side: 0, topdown: 30, isometric: 30, overhead: 90 }

export interface BakeDirection {
  /** Conventional name; "" for one-facing side-view art. */
  name: string
  /** Screen facing in degrees. */
  facing: number
  /** Drawn as the mirror image of this direction (no frames of its own). */
  mirrorOf: string | null
}

/** Directions a view usually needs: side 1, top-down 4, isometric 4, overhead 1 (props: 1). */
export function defaultDirectionCount(view: BakeViewName, animated: boolean): 1 | 4 | 8 {
  if (!animated) return 1
  if (view === 'side' || view === 'overhead') return 1
  return 4
}

/** Names of the directions for a view and count, in sheet order. */
export function directionNames(view: BakeViewName, count: number): string[] {
  if (count <= 1) return ['']
  if (count === 2) return ['right', 'left']
  if (count === 4) return view === 'isometric' ? [...SPRITE_DIRECTIONS_ISO_4] : [...SPRITE_DIRECTIONS_4]
  return [...SPRITE_DIRECTIONS]
}

/** The mirror partner of a direction name (left <-> right), or null for down/up. */
export function mirrorName(name: string): string | null {
  if (name.includes('left')) return name.replace('left', 'right')
  if (name.includes('right')) return name.replace('right', 'left')
  return null
}

/**
 * Directions to bake. With `mirror`, every "...left" direction whose
 * "...right" partner is baked becomes a mirror image of it (the classic
 * draw 5, mirror 3); without, every direction has its own frames. One-facing
 * side-view art faces right (the engine flips it for left).
 */
export function bakeDirections(view: BakeViewName, count: number, mirror: boolean): BakeDirection[] {
  const names = directionNames(view, count)
  if (names.length === 1 && names[0] === '') return [{ name: '', facing: view === 'side' ? 90 : 0, mirrorOf: null }]
  const set = new Set(names)
  return names.map((name) => {
    const partner = mirrorName(name)
    const mirrorOf = mirror && name.includes('left') && partner && set.has(partner) ? partner : null
    return { name, facing: FACING_OF[name] ?? 0, mirrorOf }
  })
}

/** Sprite sheet clip name for an animation in a direction (contract helper, "" = no direction). */
export function clipName(animation: string, direction: string): string {
  return directionalAnimation(animation, direction)
}

/**
 * Screen facings to compare when checking whether a model is symmetric: a
 * direction and its mirror partner (right 90 vs left 270), seen from the view.
 */
export const SYMMETRY_FACINGS: readonly [number, number] = [90, 270]
