/**
 * Built-in ground for the one-click 2D character, drawn by code like the
 * character itself: `builtin:ground` is a grassy strip of earth seen from
 * the side (24 m wide, its top edge at the object's position, solid with
 * Collision), `builtin:meadow` a patch of grass and flowers seen from above
 * (a floor to walk on in top-down games; not solid). Deterministic.
 */
import type { PixelImage } from '../rig/image'
import { createImage } from '../rig/image'
import type { SpriteSheet } from '../sprite'

const PPU = 16

/** A small deterministic random generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type RGB = readonly [number, number, number]
function put(image: PixelImage, x: number, y: number, c: RGB, a = 255): void {
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return
  const o = (y * image.width + x) * 4
  image.data[o] = c[0]
  image.data[o + 1] = c[1]
  image.data[o + 2] = c[2]
  image.data[o + 3] = a
}

const GRASS_LIGHT: RGB = [150, 214, 104]
const GRASS: RGB = [98, 176, 84]
const GRASS_DARK: RGB = [58, 128, 72]
const OUTLINE: RGB = [42, 31, 61]
const DIRT: RGB = [133, 92, 70]
const DIRT_DARK: RGB = [104, 70, 58]
const DIRT_DEEP: RGB = [80, 54, 52]
const PEBBLE: RGB = [170, 140, 118]

/** Side view: grass on top, earth below, 384 x 80 px (24 m x 5 m). */
function sideGround(): PixelImage {
  const W = 384
  const H = 80
  const img = createImage(W, H)
  const rand = random(7)
  // The grass edge: tufts rise 1-3 px above the top line at row 3.
  const top = 3
  for (let x = 0; x < W; x++) {
    const tuft = rand() < 0.22 ? 1 + Math.floor(rand() * 2) : 0
    for (let y = top - tuft; y < H; y++) {
      const depth = y - top
      let c: RGB
      if (depth < 0) c = GRASS_LIGHT
      else if (depth === 0) c = GRASS_LIGHT
      else if (depth <= 2) c = GRASS
      else if (depth === 3) c = rand() < 0.55 ? GRASS_DARK : DIRT
      else if (depth === 4) c = rand() < 0.2 ? GRASS_DARK : DIRT_DARK
      else c = rand() < Math.min(1, Math.max(0, (depth - 16) / 9)) ? (depth > 44 && rand() < Math.min(1, (depth - 44) / 20) ? OUTLINE : DIRT_DEEP) : DIRT
      put(img, x, y, c)
    }
    put(img, x, top - tuft - 1, OUTLINE)
  }
  // Speckles and pebbles in the earth.
  for (let i = 0; i < 520; i++) {
    const x = Math.floor(rand() * W)
    const y = 9 + Math.floor(rand() * (H - 10))
    put(img, x, y, rand() < 0.7 ? DIRT_DARK : DIRT_DEEP)
  }
  for (let i = 0; i < 60; i++) {
    const x = Math.floor(rand() * (W - 3))
    const y = 11 + Math.floor(rand() * (H - 14))
    put(img, x, y, PEBBLE)
    put(img, x + 1, y, PEBBLE)
    put(img, x, y + 1, DIRT_DEEP)
    put(img, x + 1, y + 1, DIRT_DEEP)
  }
  return img
}

const MEADOW_A: RGB = [112, 186, 92]
const MEADOW_B: RGB = [104, 178, 88]
const BLADE: RGB = [86, 156, 80]
const BLADE_LIGHT: RGB = [150, 214, 112]
const FLOWERS: readonly RGB[] = [
  [250, 238, 172],
  [244, 160, 186],
  [255, 255, 255],
  [176, 196, 255],
]

/** Top-down: a meadow 320 x 320 px (20 m x 20 m) with tufts and a few flowers. */
function meadow(): PixelImage {
  const W = 320
  const H = 320
  const img = createImage(W, H)
  const rand = random(11)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) put(img, x, y, MEADOW_A)
  // Soft patches so the checker doesn't read as tiles.
  for (let i = 0; i < 130; i++) {
    const cx = rand() * W
    const cy = rand() * H
    const r = 4 + rand() * 9
    const c = rand() < 0.25 ? MEADOW_A : MEADOW_B
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) put(img, x, y, c)
  }
  // Grass tufts: a "v" of two blades with a light tip.
  for (let i = 0; i < 370; i++) {
    const x = 2 + Math.floor(rand() * (W - 4))
    const y = 3 + Math.floor(rand() * (H - 4))
    put(img, x, y, BLADE)
    put(img, x - 1, y - 1, BLADE)
    put(img, x + 1, y - 1, BLADE)
    put(img, x - 1, y - 2, BLADE_LIGHT)
    put(img, x + 1, y - 2, BLADE_LIGHT)
  }
  // Flowers: a center and four petals.
  for (let i = 0; i < 56; i++) {
    const x = 2 + Math.floor(rand() * (W - 4))
    const y = 2 + Math.floor(rand() * (H - 4))
    const petal = FLOWERS[Math.floor(rand() * FLOWERS.length)]!
    put(img, x - 1, y, petal)
    put(img, x + 1, y, petal)
    put(img, x, y - 1, petal)
    put(img, x, y + 1, petal)
    put(img, x, y, [244, 196, 80])
  }
  return img
}

function plainSheet(image: string, pivot: [number, number]): SpriteSheet {
  return { format: 'foliage.sprite', version: 1, image, pixelsPerUnit: PPU, filter: 'pixel', pivot, animations: {} }
}

let side: { image: PixelImage; sheet: SpriteSheet } | null = null
let top: { image: PixelImage; sheet: SpriteSheet } | null = null

/** The side-view ground: its top edge (the grass line, 3 px down) sits on the object's position. */
export function groundSheet(): { image: PixelImage; sheet: SpriteSheet } {
  return (side ??= { image: sideGround(), sheet: plainSheet('ground.png', [0.5, 1 - 3 / 80]) })
}

/** The collision the one-click character gives its side-view ground: the strip's top 1.8 m, its top edge at the position. */
export const STARTER_GROUND_COLLIDER = { shape: 'box', size: [24, 1.8, 1], offset: [0, -0.9, 0] } as const

/**
 * The side-view ground strip the one-click 2D character put in an empty
 * scene, still as made (not moved off its 24 m, resized, turned, given
 * behaviors or children). A tile map made over it replaces it; anything
 * changed by hand is someone's choice and stays. Returns its world box, or null.
 */
export function starterGroundBox(
  entity: { id: string; transform: { position: readonly number[]; rotation: readonly number[]; scale: readonly number[] }; components: Record<string, unknown> },
  hasChildren: boolean,
): { minX: number; maxX: number; minY: number; maxY: number } | null {
  const c = entity.components as { sprite?: { image?: string }; collider?: { shape?: string; size?: readonly number[]; offset?: readonly number[]; trigger?: boolean }; behaviors?: Record<string, unknown>; body?: unknown; tags?: unknown }
  if (c.sprite?.image !== 'builtin:ground' || hasChildren || c.body) return null
  if (c.behaviors && Object.keys(c.behaviors).length) return null
  if (Array.isArray(c.tags) && c.tags.length) return null
  const col = c.collider
  const want = STARTER_GROUND_COLLIDER
  if (!col || col.trigger || col.shape !== want.shape || col.size?.[0] !== want.size[0] || col.size?.[1] !== want.size[1] || col.offset?.[0] !== want.offset[0] || col.offset?.[1] !== want.offset[1]) return null
  const { position: p, rotation: r, scale: s } = entity.transform
  if (r.some((v) => v !== 0) || s[0] !== 1 || s[1] !== 1) return null
  return { minX: p[0]! - want.size[0] / 2, maxX: p[0]! + want.size[0] / 2, minY: p[1]! - want.size[1], maxY: p[1]! }
}

/** The top-down meadow, centered on the object's position. */
export function meadowSheet(): { image: PixelImage; sheet: SpriteSheet } {
  return (top ??= { image: meadow(), sheet: plainSheet('meadow.png', [0.5, 0.5]) })
}
