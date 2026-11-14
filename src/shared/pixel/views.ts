/**
 * Drawing helpers for the three common pixel-art views.
 *
 * Isometric (2:1 "pixel isometric"): world axes u (down-right on screen) and
 * v (down-left) advance 2 pixels across and 1 down; z is height in pixels
 * (up). Faces are rasterized by testing pixel centers in iso space, which
 * gives clean 2-1-2-1 stair steps on every edge, like hand-drawn iso art.
 * A box's top face is lit, its left face mid, its right face dark (light
 * from the top-left), and every face can use a ramp from the palette.
 *
 * Top-down / three-quarter (old-school RPG): things are seen from above and
 * slightly in front, so a block has a top face and a front face below it.
 *
 * Side view (platformers) needs no special geometry; `groundShadow` gives
 * the soft contact shadow under characters.
 */
import type { PaletteModel } from './palette-model'
import { createRaster, type Raster } from './raster'

export interface FaceColors {
  top: number
  left: number
  right: number
  /** Edge color drawn along the silhouette (0 = none). */
  outline?: number
  /** Lighter color for the two top edges facing the light (0 = none). */
  rim?: number
}

/** Face colors from one ramp: top = light, left = base, right = dark. */
export function rampFaces(model: PaletteModel, ramp: number[], outline?: number): FaceColors {
  const n = ramp.length
  const pick = (t: number) => ramp[Math.max(0, Math.min(n - 1, Math.round(t * (n - 1))))]!
  return { top: pick(n >= 3 ? 0.75 : 1), left: pick(n >= 3 ? 0.45 : 0.5), right: pick(n >= 3 ? 0.15 : 0), outline: outline ?? model.darkest, rim: n >= 4 ? ramp[n - 1] : 0 }
}

function put(r: Raster, x: number, y: number, v: number, mask?: Uint8Array): void {
  if (x < 0 || y < 0 || x >= r.width || y >= r.height || !v) return
  r.data[y * r.width + x] = v
  if (mask) mask[y * r.width + x] = 1
}

/** Screen offset of iso point (u, v, z) from the origin: [2(u - v), u + v - z]. */
export function isoToScreen(u: number, v: number, z = 0): [number, number] {
  return [2 * (u - v), u + v - z]
}

/**
 * An isometric box. (x, y) is the screen pixel of the box's top-back corner
 * (where the top face's upper tip is); `w` runs down-right, `d` down-left
 * (both in iso units: one unit = 2 px across, 1 px down) and `h` is the
 * height in pixels.
 */
export function isoBox(r: Raster, x: number, y: number, w: number, d: number, h: number, c: FaceColors): void {
  const tmp = createRaster(r.width, r.height)
  const mask = new Uint8Array(r.width * r.height)
  const x0 = Math.round(x)
  const y0 = Math.round(y)
  const minX = x0 - 2 * d - 1
  const maxX = x0 + 2 * w + 1
  const minY = y0 - 1
  const maxY = y0 + w + d + h + 1
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      // Pixel center relative to the origin; the +0.5 / -0.5 bias picks the classic 2:1 steps.
      const dx = px - x0 + 0.5
      const dy = py - y0 + 0.5
      // Top face (z = h): u = dx/4 + dy'/2 with dy' = dy - 0 (top drawn at the origin).
      const u = dx / 4 + dy / 2
      const v = dy / 2 - dx / 4
      if (u >= 0 && u < w && v >= 0 && v < d) {
        put(tmp, px, py, c.top, mask)
        continue
      }
      // Left face: plane v = d, below the top face.
      const ul = dx / 2 + d
      const zl = dy - ul - d
      if (ul >= 0 && ul < w && zl >= 0 && zl < h) {
        put(tmp, px, py, c.left, mask)
        continue
      }
      // Right face: plane u = w.
      const vr = w - dx / 2
      const zr = dy - w - vr
      if (vr >= 0 && vr < d && zr >= 0 && zr < h) put(tmp, px, py, c.right, mask)
    }
  }
  finishShape(r, tmp, mask, c, (px, py) => {
    // Rim: the two upper edges of the top face.
    const dx = px - x0 + 0.5
    const dy = py - y0 + 0.5
    const u = dx / 4 + dy / 2
    const v = dy / 2 - dx / 4
    return (u >= 0 && u < 0.75 && v >= 0 && v < d) || (v >= 0 && v < 0.75 && u >= 0 && u < w)
  })
}

/**
 * Outlines the shape's silhouette, adds the rim highlight (top-face pixels
 * right under the outline: the edges that face the light), then copies the
 * shape onto `r`.
 */
function finishShape(r: Raster, tmp: Raster, mask: Uint8Array, c: FaceColors, _isRim?: (x: number, y: number) => boolean): void {
  const w = r.width
  const outlined = new Uint8Array(mask.length)
  if (c.outline) {
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue
      const x = i % w
      const y = (i - x) / w
      const out = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const xx = x + dx!
        const yy = y + dy!
        return xx < 0 || yy < 0 || xx >= w || yy >= r.height || !mask[yy * w + xx]
      })
      if (out) outlined[i] = 1
    }
    for (let i = 0; i < mask.length; i++) if (outlined[i]) tmp.data[i] = c.outline
  }
  if (c.rim) {
    for (let i = w; i < mask.length; i++) {
      if (mask[i] && !outlined[i] && tmp.data[i] === c.top && (outlined[i - w] || !mask[i - w])) tmp.data[i] = c.rim
    }
  }
  for (let i = 0; i < mask.length; i++) if (mask[i]) r.data[i] = tmp.data[i]!
}

/**
 * An upright isometric cylinder: an ellipse top (4r wide, 2r tall) at
 * (cx, cy) and a body `h` pixels tall below it, lit from the left.
 */
export function isoCylinder(r: Raster, cx: number, cy: number, radius: number, h: number, c: FaceColors): void {
  const tmp = createRaster(r.width, r.height)
  const mask = new Uint8Array(r.width * r.height)
  const rx = radius * 2
  const ry = radius
  for (let py = Math.floor(cy - ry - 1); py <= Math.ceil(cy + ry + h + 1); py++) {
    for (let px = Math.floor(cx - rx - 1); px <= Math.ceil(cx + rx + 1); px++) {
      const dx = (px + 0.5 - cx) / rx
      const top = (py + 0.5 - cy) / ry
      if (dx * dx + top * top <= 1) {
        put(tmp, px, py, c.top, mask)
        continue
      }
      // Body: between the top ellipse's middle line and the bottom ellipse.
      if (Math.abs(dx) <= 1) {
        const bottom = (py + 0.5 - cy - h) / ry
        if (py + 0.5 >= cy && dx * dx + bottom * bottom <= 1 || (py + 0.5 >= cy && py + 0.5 <= cy + h)) {
          put(tmp, px, py, dx < -0.35 ? c.left : dx < 0.35 ? (c.left !== c.right ? c.left : c.right) : c.right, mask)
        }
      }
    }
  }
  // Middle band one step between left and right when possible: keep left/right split crisp.
  finishShape(r, tmp, mask, c, (px, py) => {
    const dx = (px + 0.5 - cx) / rx
    const top = (py + 0.5 - cy) / ry
    const d = dx * dx + top * top
    return d > 0.6 && d <= 1 && top < 0 && dx < 0.3
  })
}

/** A flat diamond (an iso floor tile): `w` x `d` iso units with its top tip at (x, y). */
export function isoTile(r: Raster, x: number, y: number, w: number, d: number, color: number, edge = 0): void {
  isoBox(r, x, y, w, d, 0, { top: color, left: color, right: color, outline: edge, rim: 0 })
}

/** Stairs climbing toward the top-left: `steps` boxes, each `h / steps` tall, on a `w` x `d` footprint. */
export function isoStairs(r: Raster, x: number, y: number, w: number, d: number, h: number, steps: number, c: FaceColors): void {
  const n = Math.max(1, Math.round(steps))
  const stepD = d / n
  for (let i = 0; i < n; i++) {
    // Back step is tallest; draw back to front.
    const height = Math.round((h * (n - i)) / n)
    const [ox, oy] = isoToScreen(0, i * stepD, 0)
    isoBox(r, x + ox, y + oy + (h - height), w, stepD, height, c)
  }
}

/**
 * A ramp (wedge) rising toward the back: height `h` at the back edge, 0 at
 * the front. (x, y) is the top-back corner as for `isoBox`.
 */
export function isoWedge(r: Raster, x: number, y: number, w: number, d: number, h: number, c: FaceColors): void {
  const tmp = createRaster(r.width, r.height)
  const mask = new Uint8Array(r.width * r.height)
  const x0 = Math.round(x)
  const y0 = Math.round(y)
  for (let py = y0 - 1; py <= y0 + w + d + h + 1; py++) {
    for (let px = x0 - 2 * d - 1; px <= x0 + 2 * w + 1; px++) {
      const dx = px - x0 + 0.5
      const dy = py - y0 + 0.5
      // Slope: a point (u, v) sits at height h (1 - v / d), so dy = u + v + h v / d.
      const v = (dy - dx / 2) / (2 + h / d)
      const u = dx / 2 + v
      if (u >= 0 && u < w && v >= 0 && v < d) {
        put(tmp, px, py, c.top, mask)
        continue
      }
      // Right face (u = w): a triangle from height h at the back to 0 at the front.
      const vr = w - dx / 2
      const z = w + vr + h - dy
      if (vr >= 0 && vr < d && z >= 0 && z < h * (1 - vr / d)) put(tmp, px, py, c.right, mask)
    }
  }
  finishShape(r, tmp, mask, c, () => false)
}

/**
 * Top-down (three-quarter) block: a top face `w` x `depth` with a front
 * face `front` pixels tall below it, like walls, crates and cliffs in
 * old-school RPGs. (x, y) is the top-left of the top face.
 */
export function topDownBlock(r: Raster, x: number, y: number, w: number, depth: number, front: number, c: { top: number; front: number; outline?: number; rim?: number }): void {
  const tmp = createRaster(r.width, r.height)
  const mask = new Uint8Array(r.width * r.height)
  for (let py = 0; py < depth + front; py++) {
    for (let px = 0; px < w; px++) put(tmp, Math.round(x) + px, Math.round(y) + py, py < depth ? c.top : c.front, mask)
  }
  finishShape(r, tmp, mask, { top: c.top, left: c.front, right: c.front, outline: c.outline, rim: c.rim }, (px, py) => py === Math.round(y) + 1 && px > Math.round(x) && px < Math.round(x) + w - 1)
}

/** A flat ellipse shadow under a character or prop (draw it first, on a layer below). */
export function groundShadow(r: Raster, cx: number, cy: number, w: number, color: number): void {
  const rx = w / 2
  const ry = Math.max(1, w / 6)
  for (let py = Math.floor(cy - ry); py <= Math.ceil(cy + ry); py++) {
    for (let px = Math.floor(cx - rx); px <= Math.ceil(cx + rx); px++) {
      const dx = (px + 0.5 - cx) / rx
      const dy = (py + 0.5 - cy) / ry
      if (dx * dx + dy * dy <= 1) put(r, px, py, color)
    }
  }
}

/** Facing directions for top-down characters, in sheet order. */
export const DIRECTIONS_4 = ['down', 'left', 'right', 'up'] as const
export const DIRECTIONS_8 = ['down', 'down-left', 'left', 'up-left', 'up', 'up-right', 'right', 'down-right'] as const
