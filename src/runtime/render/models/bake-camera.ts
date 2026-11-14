/**
 * Camera math of the off-screen model renderer (pure, unit tested).
 *
 * The camera never turns around the model: the MODEL turns (`facing`) and the
 * camera only tilts (`pitch`). Lighting fixed in the camera's space therefore
 * lights every direction the same way on screen, as if one artist drew them.
 *
 *   facing  where the model's front points, in degrees, as seen on screen:
 *           0 toward the camera ("down" in a top-down game), 90 toward the
 *           screen's right, 180 away, 270 toward the screen's left
 *   pitch   how far the camera looks down, in degrees: 0 side view,
 *           30 top-down 3/4 and pixel isometric, 90 straight down
 *
 * Orthographic views are set in pixels: `pixelsPerUnit` output pixels per
 * meter, and the model origin (the entity origin: feet with anchor `bottom`)
 * lands exactly on the `pivot`, a pixel CORNER given from the top-left of the
 * output image. Every frame of every direction therefore shares one pixel
 * grid, and nothing creeps by sub-pixels.
 */

export type BakeProjection = 'orthographic' | 'perspective'

export interface BakeView {
  projection?: BakeProjection
  /** Degrees; see the file comment. Default 0 (front view). */
  facing?: number
  /** Degrees the camera looks down. Default 0. */
  pitch?: number
  /** Output pixels per meter (orthographic; for perspective, at the pivot's distance). */
  pixelsPerUnit: number
  /** Output pixel corner (x right, y down from the top-left) where `target` lands. Default: bottom center, `pad` px above the bottom. */
  pivot?: [number, number]
  /** Model-space point (after the component's placement: entity space) placed on the pivot. Default [0, 0, 0]. */
  target?: [number, number, number]
  /** Perspective only: vertical field of view in degrees (default 30) . */
  fov?: number
  /**
   * Scale of the world's Y axis in the render (1 = none). Pixel-art
   * isometric tiles with walls half the tile width use `ISOMETRIC_Y_SCALE`.
   */
  yScale?: number
}

/** Elevation of pixel-art isometric: ground squares become exact 2:1 diamonds. */
export const PIXEL_ISOMETRIC_PITCH = 30
/** Y scale that gives the common 32 x 16 tile with 16 px walls at 30° elevation: √(2/3). */
export const ISOMETRIC_Y_SCALE = Math.sqrt(2 / 3)
/** "True" isometric elevation (35.264°): a 1.73:1 diamond, not clean 2-step pixel lines. */
export const TRUE_ISOMETRIC_PITCH = (Math.atan(1 / Math.SQRT2) * 180) / Math.PI

/** Named starting points. `facingOffset` turns world axes (props, tiles); characters add their direction to it. */
export const BAKE_PRESETS = {
  /** Side-scrolling platformers. */
  side: { pitch: 0, facingOffset: 0 },
  /** Top-down 3/4 (old-school RPG characters). */
  topDown: { pitch: 30, facingOffset: 0 },
  /** Pixel isometric (2:1): world axes at 45° to the screen. */
  isometric: { pitch: PIXEL_ISOMETRIC_PITCH, facingOffset: 45 },
  /** Straight down. */
  overhead: { pitch: 90, facingOffset: 0 },
} as const
export type BakePreset = keyof typeof BAKE_PRESETS

/**
 * Facing angles of `count` evenly spaced directions starting toward the
 * camera, turning toward the screen's right: 8 gives 0, 45, ... 315.
 */
export function directionFacings(count: number, offset = 0): number[] {
  const n = Math.max(1, Math.round(count))
  return Array.from({ length: n }, (_, i) => normalizeDegrees(offset + (i * 360) / n))
}

/** Names of 4 or 8 directions in `directionFacings` order (screen terms). */
export function directionNames(count: number): string[] {
  if (count === 4) return ['down', 'right', 'up', 'left']
  if (count === 8) return ['down', 'down-right', 'right', 'up-right', 'up', 'up-left', 'left', 'down-left']
  return directionFacings(count).map((deg) => `${Math.round(deg)}°`)
}

export function normalizeDegrees(deg: number): number {
  const d = deg % 360
  const out = d < 0 ? d + 360 : d
  return Math.abs(out - 360) < 1e-9 ? 0 : out
}

/**
 * Everything needed to place a camera for one view, in world units:
 * position on a sphere around the target, looking at it, and the
 * orthographic frustum (or perspective fov) that puts the target on the
 * pivot. `samples` is the supersampling factor (the frustum does not
 * change, only the resolution).
 */
export interface BakeCameraSetup {
  projection: BakeProjection
  /** Camera position relative to the target (world). */
  offset: [number, number, number]
  /** Unit vector the camera looks along. */
  forward: [number, number, number]
  /** Camera up vector. */
  up: [number, number, number]
  /** Orthographic frustum (camera space). */
  left: number
  right: number
  top: number
  bottom: number
  near: number
  far: number
  /** Perspective: vertical fov in degrees and the off-axis shift (in NDC) that puts the target on the pivot. */
  fov: number
  shiftX: number
  shiftY: number
  /** Rotation of the model around Y in radians (from `facing`). */
  modelYaw: number
  yScale: number
  distance: number
}

/**
 * Camera for a view of a model whose (rest/animated) bounds have radius
 * `radius` around the target. Output size is in output pixels.
 */
export function bakeCamera(view: BakeView, outWidth: number, outHeight: number, radius: number): BakeCameraSetup {
  const pitch = ((view.pitch ?? 0) * Math.PI) / 180
  const ppu = Math.max(1e-6, view.pixelsPerUnit)
  const [px, py] = view.pivot ?? defaultPivot(outWidth, outHeight)
  const r = Math.max(0.01, radius)
  const projection = view.projection ?? 'orthographic'
  const fov = view.fov ?? 30
  // Camera on the +Z side (in front of a model facing 0°), raised by `pitch`, looking at the target.
  const distance = projection === 'orthographic' ? r * 4 + 2 : outHeight / 2 / ppu / Math.tan(((fov / 2) * Math.PI) / 180)
  const cy = Math.sin(pitch)
  const cz = Math.cos(pitch)
  const offset: [number, number, number] = [0, cy * distance, cz * distance]
  const forward: [number, number, number] = [0, -cy, -cz]
  // Up: perpendicular to forward, in the YZ plane (screen up). At 90° it points to -Z (model front at the bottom).
  const up: [number, number, number] = [0, cz, -cy]
  // Frustum in world units so that the target (camera axis) lands on pixel corner (px, py).
  const left = -px / ppu
  const right = (outWidth - px) / ppu
  const top = py / ppu
  const bottom = -(outHeight - py) / ppu
  const near = projection === 'orthographic' ? 0.01 : Math.max(0.01, distance - r * 2)
  const far = distance + r * 4 + 2
  // Perspective: off-axis shift so the target is at the pivot instead of the center.
  const shiftX = ((outWidth / 2 - px) / outWidth) * 2
  const shiftY = ((py - outHeight / 2) / outHeight) * 2
  return {
    projection,
    offset,
    forward,
    up,
    left,
    right,
    top,
    bottom,
    near,
    far,
    fov,
    shiftX,
    shiftY,
    modelYaw: ((view.facing ?? 0) * Math.PI) / 180,
    yScale: view.yScale ?? 1,
    distance,
  }
}

/** Default pivot: horizontally centered, 2 px above the bottom edge (room for an outline). */
export function defaultPivot(outWidth: number, outHeight: number): [number, number] {
  return [Math.round(outWidth / 2), Math.max(0, outHeight - 2)]
}

/**
 * Output-pixel position (x right, y down, fractional) of a point given in
 * the camera's view space for an orthographic setup. With `round`, the
 * pixel index containing it.
 */
export function viewToPixel(setup: Pick<BakeCameraSetup, 'left' | 'right' | 'top' | 'bottom'>, outWidth: number, outHeight: number, viewX: number, viewY: number): [number, number] {
  const x = ((viewX - setup.left) / (setup.right - setup.left)) * outWidth
  const y = ((setup.top - viewY) / (setup.top - setup.bottom)) * outHeight
  return [x, y]
}

/**
 * Pixels per unit that make a model `modelHeight` meters tall come out
 * `heightPx` pixels tall (the brief's `ppu = targetHeightPx / modelHeight`).
 */
export function pixelsPerUnitFor(heightPx: number, modelHeight: number): number {
  return heightPx / Math.max(1e-6, modelHeight)
}

/**
 * Smallest orthographic output size (even width and height, in pixels) that
 * holds `bounds` (entity space) from every facing in `facings` at `pitch`
 * with the target on the pivot, plus `pad` pixels on each side. Returns the
 * size and the pivot to use.
 */
export function fitCanvas(
  bounds: { min: [number, number, number]; max: [number, number, number] },
  facings: readonly number[],
  pitchDeg: number,
  pixelsPerUnit: number,
  pad = 2,
  yScale = 1,
): { width: number; height: number; pivot: [number, number] } {
  const pitch = (pitchDeg * Math.PI) / 180
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const facing of facings.length ? facings : [0]) {
    const yaw = (facing * Math.PI) / 180
    const c = Math.cos(yaw)
    const s = Math.sin(yaw)
    for (let i = 0; i < 8; i++) {
      const x0 = i & 1 ? bounds.max[0] : bounds.min[0]
      const y0 = (i & 2 ? bounds.max[1] : bounds.min[1]) * yScale
      const z0 = i & 4 ? bounds.max[2] : bounds.min[2]
      // Model turned by `yaw` around Y (right-handed: +Z turns toward +X).
      const x = c * x0 + s * z0
      const z = -s * x0 + c * z0
      // Camera view space: X right, Y up (tilted by pitch).
      const vx = x
      const vy = y0 * Math.cos(pitch) - z * Math.sin(pitch)
      minX = Math.min(minX, vx)
      maxX = Math.max(maxX, vx)
      minY = Math.min(minY, vy)
      maxY = Math.max(maxY, vy)
    }
  }
  const leftPx = Math.ceil(-minX * pixelsPerUnit) + pad
  const rightPx = Math.ceil(maxX * pixelsPerUnit) + pad
  const topPx = Math.ceil(maxY * pixelsPerUnit) + pad
  const bottomPx = Math.ceil(-minY * pixelsPerUnit) + pad
  // Even sizes with the pivot on the center column keep mirrored directions aligned.
  const half = Math.max(leftPx, rightPx)
  const width = Math.max(2, half * 2)
  const height = Math.max(2, topPx + bottomPx + ((topPx + bottomPx) % 2))
  return { width, height, pivot: [half, topPx] }
}
