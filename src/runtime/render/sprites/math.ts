/**
 * Pure sprite math shared by the game runtime and the editor viewport: frame
 * rectangles to texture coordinates, quad size and pivot placement, flips,
 * animation timing, draw-order sorting and the pixel-perfect camera zoom.
 * No three.js objects, no DOM: unit tested under Node.
 *
 * Conventions:
 *   - frame rectangles are in image pixels with the origin at the top-left
 *     (as in `*.sprite.json`); textures are uploaded with `flipY`, so v = 0 is
 *     the bottom of the image
 *   - a sprite is a quad on the entity's local XY plane facing +Z; the pivot
 *     ([0,0] bottom-left, [1,1] top-right of the frame) sits on the entity
 *     origin
 */
import type { FrameRect, SpriteAnimation } from '@shared/sprite'

/** Texture coordinates of a frame: u0/v0 bottom-left, u1/v1 top-right. */
export interface FrameUv {
  u0: number
  v0: number
  u1: number
  v1: number
}

/**
 * How far frame edges are pulled inwards, in texels. `pixel` (nearest)
 * sampling only needs a hair to stay off the neighbouring frame at the exact
 * boundary; `smooth` (linear) sampling needs half a texel so the filter
 * never reaches past the frame's edge texels.
 */
export const PIXEL_INSET = 1 / 512
export const SMOOTH_INSET = 0.5

/** Texture coordinates for a frame rectangle in an image of `width` x `height` texels. */
export function frameUv(rect: Pick<FrameRect, 'x' | 'y' | 'width' | 'height'>, width: number, height: number, inset: number, out: FrameUv = { u0: 0, v0: 0, u1: 1, v1: 1 }): FrameUv {
  const w = Math.max(1, width)
  const h = Math.max(1, height)
  // Never inset past the middle of a tiny frame.
  const ix = Math.min(inset, rect.width / 2)
  const iy = Math.min(inset, rect.height / 2)
  out.u0 = (rect.x + ix) / w
  out.u1 = (rect.x + rect.width - ix) / w
  out.v1 = 1 - (rect.y + iy) / h
  out.v0 = 1 - (rect.y + rect.height - iy) / h
  return out
}

/**
 * Writes the 4 corner UVs of the sprite quad (vertex order: top-left,
 * top-right, bottom-left, bottom-right, as in `createSpriteQuad`) into `out`,
 * mirrored for flips.
 */
export function writeQuadUvs(uv: FrameUv, flipX: boolean, flipY: boolean, out: Float32Array | number[], offset = 0): void {
  const left = flipX ? uv.u1 : uv.u0
  const right = flipX ? uv.u0 : uv.u1
  const top = flipY ? uv.v0 : uv.v1
  const bottom = flipY ? uv.v1 : uv.v0
  out[offset] = left
  out[offset + 1] = top
  out[offset + 2] = right
  out[offset + 3] = top
  out[offset + 4] = left
  out[offset + 5] = bottom
  out[offset + 6] = right
  out[offset + 7] = bottom
}

/** Size and placement of a sprite's quad in the entity's local space (before the entity's scale). */
export interface QuadLayout {
  /** World units. */
  width: number
  height: number
  /** Center of the quad relative to the entity origin. */
  centerX: number
  centerY: number
}

/**
 * Quad of a frame: its size is the frame's pixel size divided by pixels per
 * unit, placed so that the pivot sits on the entity origin. Flips mirror the
 * quad around the pivot (a character facing the other way stays on the spot).
 */
export function quadLayout(
  frameWidth: number,
  frameHeight: number,
  pivot: readonly [number, number],
  pixelsPerUnit: number,
  flipX: boolean,
  flipY: boolean,
  out: QuadLayout = { width: 1, height: 1, centerX: 0, centerY: 0 },
): QuadLayout {
  const ppu = pixelsPerUnit > 0 ? pixelsPerUnit : 1
  const width = frameWidth / ppu
  const height = frameHeight / ppu
  out.width = width
  out.height = height
  out.centerX = (0.5 - pivot[0]) * width * (flipX ? -1 : 1)
  out.centerY = (0.5 - pivot[1]) * height * (flipY ? -1 : 1)
  return out
}

// --- animation -------------------------------------------------------------------

/** An animation clip with its frames resolved to indices. */
export interface ResolvedClip {
  readonly name: string
  /** Frame indices in playback order (all valid). */
  readonly frames: readonly number[]
  readonly fps: number
  readonly loop: boolean
}

/**
 * Resolves a clip's frames (indices or names) to frame indices. Frames that
 * do not exist are reported through `problems` and skipped; a clip with no
 * valid frame resolves to null.
 */
export function resolveClip(
  name: string,
  clip: SpriteAnimation,
  lookup: (frame: number | string) => number,
  problems?: string[],
): ResolvedClip | null {
  const frames: number[] = []
  for (const frame of clip.frames) {
    const index = lookup(frame)
    if (index >= 0) frames.push(index)
    else problems?.push(`animation "${name}" uses frame ${JSON.stringify(frame)}, which does not exist`)
  }
  if (frames.length === 0) return null
  return { name, frames, fps: clip.fps, loop: clip.loop }
}

/**
 * Playback state of one sprite. Time is game time: the caller advances it
 * with the scaled frame delta, so pausing and time scale apply.
 */
export class SpriteAnimator {
  clip: ResolvedClip | null = null
  /** Seconds into the clip (already multiplied by speed). */
  time = 0
  /** Playback speed multiplier (component `speed` times the play options). */
  speed = 1
  playing = false
  /** A one-shot clip reached its last frame. */
  finished = false
  /** Overrides the clip's own `loop` while set. */
  loopOverride: boolean | null = null

  get loop(): boolean {
    return this.loopOverride ?? this.clip?.loop ?? true
  }

  /** Starts `clip` from its first frame. */
  play(clip: ResolvedClip, loop: boolean | null = null): void {
    this.clip = clip
    this.time = 0
    this.playing = true
    this.finished = false
    this.loopOverride = loop
  }

  stop(): void {
    this.playing = false
  }

  /** Advances by `dt` seconds of game time. Returns true when a one-shot clip finished during this call. */
  advance(dt: number): boolean {
    const clip = this.clip
    if (!clip || !this.playing || !(dt > 0) || !(this.speed > 0)) return false
    this.time += dt * this.speed
    if (this.loop) return false
    const duration = clip.frames.length / clip.fps
    if (this.time >= duration) {
      this.time = duration
      this.playing = false
      this.finished = true
      return true
    }
    return false
  }

  /** Position in the clip's frame list (0-based). */
  get step(): number {
    const clip = this.clip
    if (!clip) return 0
    const count = clip.frames.length
    // A tiny epsilon keeps exact frame boundaries (0.1 s at 10 fps) on the later frame despite float error.
    const raw = Math.floor(this.time * clip.fps + 1e-9)
    if (this.loop) return ((raw % count) + count) % count
    return Math.min(count - 1, Math.max(0, raw))
  }

  /** Frame index to show, or -1 without a clip. */
  get frameIndex(): number {
    const clip = this.clip
    return clip ? clip.frames[this.step]! : -1
  }
}

// --- draw order ----------------------------------------------------------------------

/** What three.js passes to a transparent sort function (the parts used here). */
export interface SortItem {
  id: number
  groupOrder: number
  renderOrder: number
  /** Projected depth: larger is farther from the camera. */
  z: number
}

/** Depth differences below this (normalized device units) count as the same depth. */
const SAME_DEPTH = 1e-9

/**
 * Draw order of see-through things (all sprites are): back to front by depth
 * first, then `renderOrder` (a sprite's `order`) among things at the same
 * depth, then creation order. three's default puts `renderOrder` before
 * depth; sprites need depth first so Z decides layering and `order` only
 * breaks ties, as the scene format promises.
 */
export function spriteDepthSort(a: SortItem, b: SortItem): number {
  if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder
  const dz = b.z - a.z
  if (dz > SAME_DEPTH || dz < -SAME_DEPTH) return dz
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder
  return a.id - b.id
}

// --- pixel-perfect camera ---------------------------------------------------------------

export interface PixelPerfectFit {
  /** Screen (device) pixels per art pixel; a whole number of at least 1. */
  zoom: number
  /** Half of the visible height in world units. */
  halfHeight: number
  /** Half of the visible width in world units. */
  halfWidth: number
}

/**
 * Pixel-perfect orthographic fit for a viewport of `widthPx` x `heightPx`
 * device pixels: the largest whole zoom that still shows at least
 * `2 * orthoSize` world units vertically (at least 1). Every art pixel then
 * covers exactly `zoom` x `zoom` screen pixels.
 */
export function pixelPerfectFit(widthPx: number, heightPx: number, orthoSize: number, pixelsPerUnit: number): PixelPerfectFit {
  const w = Math.max(1, widthPx)
  const h = Math.max(1, heightPx)
  const ppu = pixelsPerUnit > 0 ? pixelsPerUnit : 16
  const designPixels = Math.max(1e-6, 2 * orthoSize * ppu)
  const zoom = Math.max(1, Math.floor(h / designPixels + 1e-9))
  const unitsPerScreenPixel = 1 / (ppu * zoom)
  return { zoom, halfHeight: (h * unitsPerScreenPixel) / 2, halfWidth: (w * unitsPerScreenPixel) / 2 }
}

// --- facing directions --------------------------------------------------------------------

/** Angle (degrees, counter-clockwise from right, y up as in game code) of each conventional direction. */
const DIRECTION_ANGLES: Record<string, number> = { right: 0, 'up-right': 45, up: 90, 'up-left': 135, left: 180, 'down-left': -135, down: -90, 'down-right': -45 }

const angleGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360
  return d > 180 ? 360 - d : d
}

/**
 * The facing nearest a vector (x right, y up) among `available` directions
 * (any of the 8 conventional names: 4 straight, 4 isometric diagonals or 8).
 * The current facing is kept until the vector is `hysteresis` degrees past
 * the boundary to its neighbour, so walking at a boundary angle does not
 * flicker. Null for a zero vector or no known direction.
 */
export function directionFromVector(x: number, y: number, available: readonly string[], current: string | null, hysteresis = 12): string | null {
  const known = available.filter((d) => d in DIRECTION_ANGLES)
  if (!known.length || Math.hypot(x, y) < 1e-6) return current
  const angle = (Math.atan2(y, x) * 180) / Math.PI
  let best = known[0]!
  for (const d of known) if (angleGap(angle, DIRECTION_ANGLES[d]!) < angleGap(angle, DIRECTION_ANGLES[best]!)) best = d
  if (current && current !== best && current in DIRECTION_ANGLES && known.includes(current)) {
    // Half the gap between neighbouring directions, plus the margin.
    let gap = 360
    for (const a of known) for (const b of known) if (a !== b) gap = Math.min(gap, angleGap(DIRECTION_ANGLES[a]!, DIRECTION_ANGLES[b]!))
    if (angleGap(angle, DIRECTION_ANGLES[current]!) <= gap / 2 + hysteresis) return current
  }
  return best
}
