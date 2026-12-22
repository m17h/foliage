/**
 * Normal maps derived from pixel art (OpenGL convention: green = up), for
 * sprites lit by the runtime's lights. Ported from the Lantern platformer art
 * script and improved:
 *
 * - Height rises over `bevel` pixels from each shape's edge (a rounded
 *   form), computed per frame so neighbouring frames never bleed.
 * - Dark lines inside the art (outlines between parts, creases) read as
 *   grooves: they are the edge of their own parts, so an arm in front of a
 *   body gets its own rounded rim instead of one flat blob.
 * - Brightness adds a little relief (`detail`), so highlights bump out.
 *
 * Works on plain RGBA (any source, including 3D renders).
 */
import type { RgbaImage } from './png'

export interface NormalMapOptions {
  frameWidth?: number
  frameHeight?: number
  /** Pixels over which edges round off (default 2). */
  bevel?: number
  /** How much brightness adds height (default 0.35). */
  detail?: number
  /** Steepness (default 2.2). */
  strength?: number
  /** Pixels darker than this (0..1 luma) act as grooves between parts (default 0.16; 0 disables). */
  grooveBelow?: number
}

const luma = (d: ArrayLike<number>, i: number) => (0.3 * d[i]! + 0.59 * d[i + 1]! + 0.11 * d[i + 2]!) / 255

export function normalMap(img: RgbaImage, options: NormalMapOptions = {}): RgbaImage & { data: Uint8ClampedArray } {
  const { width, height, data } = img
  const fw = options.frameWidth ?? width
  const fh = options.frameHeight ?? height
  const bevel = options.bevel ?? 2
  const detail = options.detail ?? 0.35
  const strength = options.strength ?? 2.2
  const groove = options.grooveBelow ?? 0.16
  const solid = (x: number, y: number) => data[(y * width + x) * 4 + 3]! >= 128
  const isGroove = (x: number, y: number) => groove > 0 && luma(data, (y * width + x) * 4) < groove
  const heightAt = new Float32Array(width * height)
  for (let fy = 0; fy < height; fy += fh) {
    for (let fx = 0; fx < width; fx += fw) {
      for (let y = fy; y < Math.min(height, fy + fh); y++) {
        for (let x = fx; x < Math.min(width, fx + fw); x++) {
          if (!solid(x, y)) continue
          const selfGroove = isGroove(x, y)
          let d = bevel
          for (let r = 1; r <= bevel && d === bevel; r++) {
            for (let oy = -r; oy <= r && d === bevel; oy++) {
              for (let ox = -r; ox <= r; ox++) {
                if (Math.max(Math.abs(ox), Math.abs(oy)) !== r) continue
                const xx = x + ox
                const yy = y + oy
                const outside = xx < fx || yy < fy || xx >= fx + fw || yy >= fy + fh || xx >= width || yy >= height || !solid(xx, yy) ||
                  (!selfGroove && isGroove(xx, yy))
                if (outside) {
                  d = r - 1
                  break
                }
              }
            }
          }
          const edge = bevel > 0 ? Math.sin((Math.min(d + 0.5, bevel) / bevel) * (Math.PI / 2)) : 1
          heightAt[y * width + x] = (selfGroove ? 0.35 * edge : edge) + detail * luma(data, (y * width + x) * 4)
        }
      }
    }
  }
  const out = new Uint8ClampedArray(width * height * 4)
  const h = (x: number, y: number, cx: number, cy: number) => {
    const fx = Math.floor(cx / fw) * fw
    const fy = Math.floor(cy / fh) * fh
    if (x < fx || y < fy || x >= fx + fw || y >= fy + fh || x < 0 || y < 0 || x >= width || y >= height || !solid(x, y)) return 0
    return heightAt[y * width + x]!
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      if (data[o + 3] === 0) {
        out[o] = 128
        out[o + 1] = 128
        out[o + 2] = 255
        continue
      }
      const nx = -(h(x + 1, y, x, y) - h(x - 1, y, x, y)) * 0.5 * strength
      const ny = (h(x, y + 1, x, y) - h(x, y - 1, x, y)) * 0.5 * strength
      const len = Math.hypot(nx, ny, 1)
      out[o] = Math.round(((nx / len) * 0.5 + 0.5) * 255)
      out[o + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255)
      out[o + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255)
      out[o + 3] = 255
    }
  }
  return { width, height, data: out }
}
