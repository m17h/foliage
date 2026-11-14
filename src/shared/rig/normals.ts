/**
 * Normal maps for layered characters, encoded OpenGL style (red = right,
 * green = up, blue = towards the viewer), as the sprite renderer expects.
 *
 * `deriveNormals` is the pixel core's `normalMap` (a bevel from the shape's
 * edge, dark lines as grooves, brightness as relief), with the defaults the
 * composer uses; this file adds turning normals with their part.
 */
import { normalMap } from '../pixel/normal'
import type { PixelImage } from './image'
import type { Mat2 } from './raster'

export interface DeriveOptions {
  bevel?: number
  detail?: number
  strength?: number
}

/** A normal map for an image (transparent where the image is). */
export function deriveNormals(img: PixelImage, { bevel = 2, detail = 0.3, strength = 2.2 }: DeriveOptions = {}): PixelImage {
  return normalMap(img, { bevel, detail, strength })
}

/** Writes a normal (x right, y up, z out) as RGBA, normalised. */
export function encode(out: Uint8ClampedArray, o: number, nx: number, ny: number, nz: number): void {
  const len = Math.hypot(nx, ny, nz) || 1
  out[o] = Math.round(((nx / len) * 0.5 + 0.5) * 255)
  out[o + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255)
  out[o + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255)
  out[o + 3] = 255
}

/**
 * Normal transform for a part drawn with `m` (part -> frame, y down): the
 * inverse transpose, so a part turned 90 degrees has its normals turned too
 * and a mirrored part has its x normals mirrored.
 */
export function normalMatrix(m: Mat2): Mat2 {
  const det = m[0] * m[3] - m[1] * m[2] || 1
  // (M^-1)^T
  return [m[3] / det, -m[2] / det, -m[1] / det, m[0] / det]
}

/** Transforms an encoded normal at `s` (in `src`) by `nm` and writes it to `out` at `o`. */
export function transformNormal(src: Uint8ClampedArray, s: number, nm: Mat2, out: Uint8ClampedArray, o: number): void {
  const nx = (src[s]! / 255) * 2 - 1
  const nyUp = (src[s + 1]! / 255) * 2 - 1
  const nz = (src[s + 2]! / 255) * 2 - 1
  // To y-down, transform, back to y-up; keep the in-plane length so tilt is preserved.
  const dx = nx
  const dy = -nyUp
  const tx = nm[0] * dx + nm[1] * dy
  const ty = nm[2] * dx + nm[3] * dy
  const before = Math.hypot(dx, dy)
  const after = Math.hypot(tx, ty) || 1
  const k = before / after
  encode(out, o, tx * k, -ty * k, nz)
}
