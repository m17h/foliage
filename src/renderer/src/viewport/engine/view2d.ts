/**
 * Pure math of the flat 2D view (no three.js, no DOM), so it can be unit
 * tested: zoom easing that keeps the zoomed point fixed, pan limits,
 * framing, adaptive grid levels and the grid size model.
 *
 * The 2D camera looks along -Z at the XY plane. Its state is a center
 * (x, y) and a scale `s`, proportional to world units per screen pixel
 * (the camera controller's distance).
 */

export interface View2D {
  x: number
  y: number
  /** Scale: world units per pixel times a constant (camera distance). */
  s: number
}

/**
 * One easing step from `current` toward `goal` with smoothing factor `k`
 * (0..1). Scale eases logarithmically and the center follows the similarity
 * path between both views: the point that has the same screen position in
 * both (the point under the cursor of a wheel zoom) stays exactly fixed on
 * screen during the whole animation, also across successive wheel events.
 */
export function easeView2D(current: View2D, goal: View2D, k: number, out: View2D = { x: 0, y: 0, s: 1 }): View2D {
  const s = current.s * Math.pow(goal.s / current.s, k)
  const ds = current.s - goal.s
  // Fraction of the way along the similarity path; equals k for pure pans.
  const t = Math.abs(ds) > current.s * 1e-9 ? (current.s - s) / ds : k
  out.x = current.x + (goal.x - current.x) * t
  out.y = current.y + (goal.y - current.y) * t
  out.s = s
  return out
}

/** Zooms `view` by `factor` (< 1 zooms in) about the world point (ax, ay), which keeps its screen position. */
export function zoomAbout(view: View2D, factor: number, ax: number, ay: number, minS: number, maxS: number): View2D {
  const s = Math.min(maxS, Math.max(minS, view.s * factor))
  const f = s / view.s
  return { x: ax + (view.x - ax) * f, y: ay + (view.y - ay) * f, s }
}

export interface Bounds2D {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/**
 * Pan limit: the view center stays within the content bounds (which always
 * include the origin) grown by 1.5 views in every direction, so you can pan
 * into empty space to build there, but never lose the scene entirely.
 */
export function clampCenter2D(
  x: number,
  y: number,
  content: Bounds2D | null,
  viewHalfWidth: number,
  viewHalfHeight: number,
): [number, number] {
  const b = content ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  const minX = Math.min(b.minX, 0) - viewHalfWidth * 3
  const maxX = Math.max(b.maxX, 0) + viewHalfWidth * 3
  const minY = Math.min(b.minY, 0) - viewHalfHeight * 3
  const maxY = Math.max(b.maxY, 0) + viewHalfHeight * 3
  return [Math.min(maxX, Math.max(minX, x)), Math.min(maxY, Math.max(minY, y))]
}

// --- grid ---------------------------------------------------------------------

/** Minimum on-screen spacing (CSS px) for a 2D grid level to show at all, and where it reaches full strength. */
export const GRID2D_PX_MIN = 6
export const GRID2D_PX_FULL = 72
/** Levels below the cell size (subdivisions) only show once they are this far apart on screen. */
export const GRID2D_SUB_PX_MIN = 14

export interface GridLevel {
  /** Line spacing in world units. */
  spacing: number
  /** 0..1 line strength. */
  strength: number
}

function smoothstep01(x: number): number {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/**
 * Visible levels of the adaptive 2D grid. Levels are the cell size times
 * powers of two (subdivisions down to single pixels when zoomed in, groups
 * of 2, 4, 8 cells when zoomed out), so the cell lines a layout snaps to are
 * always among them, and spacing on screen always stays between
 * GRID2D_PX_MIN and about twice GRID2D_PX_FULL. Mirrors the grid shader.
 *
 * `minSpacing` (world) stops subdivision, e.g. at one image pixel.
 */
export function gridLevels2D(cell: number, worldPerPx: number, minSpacing = 0): GridLevel[] {
  if (!(cell > 0) || !(worldPerPx > 0)) return []
  const levels: GridLevel[] = []
  // Smallest power-of-two level that is at least PX_MIN on screen.
  let k = Math.ceil(Math.log2((GRID2D_PX_MIN * worldPerPx) / cell))
  for (let i = 0; i < 5; i++, k++) {
    const spacing = cell * Math.pow(2, k)
    if (spacing < minSpacing * 0.999) continue
    const px = spacing / worldPerPx
    const lo = k < 0 ? GRID2D_SUB_PX_MIN : GRID2D_PX_MIN
    const strength = smoothstep01(Math.log2(px / lo) / Math.log2(GRID2D_PX_FULL / lo))
    if (strength > 0) levels.push({ spacing, strength })
  }
  return levels
}

/**
 * The grid size model: a size in pixels is converted with the scene's pixels
 * per unit (16 px at 16 px/unit is one world unit), a size in world units is
 * used as is.
 */
export function gridWorldSize(size: number, unit: 'px' | 'm', pixelsPerUnit: number): number {
  if (!(size > 0)) return 1
  return unit === 'px' ? size / Math.max(1e-6, pixelsPerUnit) : size
}

/**
 * Pixels per unit of a scene: the value used by most of its sprites (ties go
 * to the larger value, i.e. the finer pixel art), or `fallback` without sprites.
 */
export function dominantPixelsPerUnit(values: Iterable<number>, fallback: number): number {
  const counts = new Map<number, number>()
  for (const v of values) if (v > 0 && Number.isFinite(v)) counts.set(v, (counts.get(v) ?? 0) + 1)
  let best = fallback
  let bestCount = 0
  for (const [value, count] of counts) {
    if (count > bestCount || (count === bestCount && value > best)) {
      best = value
      bestCount = count
    }
  }
  return best
}

/** Human-readable zoom: 100% means one image pixel per CSS pixel at the scene's pixels per unit. */
export function zoomPercent(worldPerCssPx: number, pixelsPerUnit: number): number {
  return 100 / (worldPerCssPx * pixelsPerUnit)
}
