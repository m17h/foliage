/**
 * A sprite's `dissolve` (the sprite component's optional field): the art is
 * eaten away in whole art pixels (blobs on painted art), with a glowing edge
 * where it is going. Tweened from game code (`entity.sprite.dissolve`),
 * sequences (the `dissolve` track) and the inspector's slider.
 *
 * Which pixel goes when is one pure function, `dissolveThreshold` (a pixel
 * is gone once `amount` passes its threshold), written here and, line for
 * line, in GLSL (runtime/render/sprites/dissolve.ts), so an effect that breaks
 * a sprite into its pixels (`shape: "picture"`) can send them off in exactly
 * the order the sprite loses them (`entity.breakApart`).
 */
import { z } from 'zod'

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')

/** How the art goes: `noise` pixel by pixel at random, `dither` in an even pattern, `bottom`/`top` from that edge. */
export const DISSOLVE_PATTERNS = ['noise', 'dither', 'bottom', 'top'] as const
export type DissolvePattern = (typeof DISSOLVE_PATTERNS)[number]

export const DISSOLVE_PATTERN_LABELS: Record<DissolvePattern, string> = {
  noise: 'Noise',
  dither: 'Dither',
  bottom: 'From the bottom',
  top: 'From the top',
}

export const SpriteDissolveSchema = z.object({
  /** 0 the art as drawn .. 1 all gone. */
  amount: z.number().min(0).max(1).default(0),
  /** The glowing edge where the art is going. */
  edgeColor: HexColor.default('#ffb347'),
  /** How wide the edge is, as a share of the way (0 no edge .. 0.5 wide). */
  edgeWidth: z.number().min(0).max(0.5).default(0.08),
  pattern: z.enum(DISSOLVE_PATTERNS).default('noise'),
})
export type SpriteDissolve = z.infer<typeof SpriteDissolveSchema>

export const DEFAULT_DISSOLVE: SpriteDissolve = SpriteDissolveSchema.parse({})

/** The dissolve with `change` applied; none at all when it is back to the default (a scene keeps no trace of a preview). */
export function nextDissolve(current: SpriteDissolve | undefined, change: Partial<SpriteDissolve>): SpriteDissolve | undefined {
  const next = { ...DEFAULT_DISSOLVE, ...current, ...change }
  next.amount = Math.min(1, Math.max(0, next.amount))
  const isDefault = (Object.keys(DEFAULT_DISSOLVE) as (keyof SpriteDissolve)[]).every((k) => next[k] === DEFAULT_DISSOLVE[k])
  return isDefault ? undefined : next
}

/** Pattern index the shader reads (the order of DISSOLVE_PATTERNS). */
export function dissolvePatternIndex(pattern: DissolvePattern): number {
  return Math.max(0, DISSOLVE_PATTERNS.indexOf(pattern))
}

/**
 * Painted (smooth) art dissolves in soft blobs this many art pixels across instead of pixel by pixel
 * (one pixel of a 512 px painting is too fine to read); pixel art always pixel by pixel.
 */
export function dissolveGrain(width: number, height: number, smooth: boolean): number {
  if (!smooth) return 1
  return Math.max(1, Math.round(Math.max(width, height) / 40))
}

/** A 32-bit integer hash of a pixel (the same bits as the GLSL `dissolveHash`), as 0..1 with 24 bits. */
export function dissolveHash(x: number, y: number): number {
  let h = (Math.imul(x | 0, 1664525) + Math.imul(y | 0, 1013904223) + 374761393) >>> 0
  h ^= h >>> 15
  h = Math.imul(h, 0x85ebca6b) >>> 0
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35) >>> 0
  h ^= h >>> 16
  return (h >>> 8) / 16777216
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]

/** Smooth value noise over blobs `grain` pixels across (painted art). */
function blobNoise(px: number, py: number, grain: number): number {
  const fx = px / grain
  const fy = py / grain
  const ix = Math.floor(fx)
  const iy = Math.floor(fy)
  let tx = fx - ix
  let ty = fy - iy
  tx = tx * tx * (3 - 2 * tx)
  ty = ty * ty * (3 - 2 * ty)
  const a = dissolveHash(ix, iy)
  const b = dissolveHash(ix + 1, iy)
  const c = dissolveHash(ix, iy + 1)
  const d = dissolveHash(ix + 1, iy + 1)
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty
}

/**
 * When the pixel at (x, y) of a frame (whole pixels from its bottom-left as shown, `width` x `height`)
 * goes: 0..1, gone once the amount reaches it. `grain` > 1: painted art (soft blobs).
 */
export function dissolveThreshold(pattern: DissolvePattern, x: number, y: number, width: number, height: number, grain = 1): number {
  const cx = x + 0.5
  const cy = y + 0.5
  const n = grain > 1 ? blobNoise(cx, cy, grain) : dissolveHash(x, y)
  let t: number
  switch (pattern) {
    case 'dither': {
      const gx = grain > 1 ? Math.floor(x / grain) : x
      const gy = grain > 1 ? Math.floor(y / grain) : y
      const b = BAYER4[(((gy % 4) + 4) % 4) * 4 + (((gx % 4) + 4) % 4)]!
      t = (b + dissolveHash(gx, gy)) / 16
      break
    }
    case 'bottom':
      t = (cy / Math.max(1, height)) * 0.86 + n * 0.14
      break
    case 'top':
      t = (1 - cy / Math.max(1, height)) * 0.86 + n * 0.14
      break
    default:
      t = n
  }
  return Math.min(0.9999, Math.max(0, t)) * 0.98 + 0.01
}

/** Whether a pixel with threshold `t` is gone, at the edge, or drawn as it is, at `amount` with an edge `edge` wide. */
export function dissolveState(t: number, amount: number, edge: number): 'gone' | 'edge' | 'kept' {
  if (amount <= 0) return 'kept'
  if (amount >= 1 || t <= amount) return 'gone'
  return t <= amount + edge ? 'edge' : 'kept'
}
