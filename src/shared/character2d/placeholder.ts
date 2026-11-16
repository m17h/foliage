/**
 * The built-in 2D character: "Sprout", a small round pixel-art figure with a
 * leaf on its head, drawn here by code (no image files, no third-party art).
 * Side view (idle, walk, run, jump, fall, land, climb, wall slide, dash,
 * hurt, use, defeated) for platformers, and four facings for top-down games
 * (down, up and right drawn; left mirrors right), so the engine's 2D
 * characters animate with no art at all.
 *
 * Scenes use it as the sprite image `builtin:sprout` (the runtime and the
 * editor build the sheet in memory); `placeholderSheetFiles()` gives the same
 * sheet as a PNG plus `*.sprite.json` to copy into a project and redraw.
 */
import type { PixelImage } from '../rig/image'
import { createImage } from '../rig/image'
import type { SpriteSheet } from '../sprite'
import { groundSheet, meadowSheet } from './ground'
import { backdropSheet, parseBackdropSprite } from '../tilemap/backdrop'
import { kit2dItem, kitSheet, parseKitSprite } from '../kit2d/catalog'

const kitItemName = (id: string) => kit2dItem(id)?.name ?? id

/** Prefix of sprite images the engine draws itself. */
export const BUILTIN_SPRITE_PREFIX = 'builtin:'

/** Sprites the engine draws itself, as sprite image values: the character and the ground that comes with it. */
export const BUILTIN_SPRITES = ['builtin:sprout', 'builtin:ground', 'builtin:meadow'] as const
export type BuiltinSprite = (typeof BUILTIN_SPRITES)[number]

export function isBuiltinSprite(path: string): path is BuiltinSprite {
  return (BUILTIN_SPRITES as readonly string[]).includes(path) || parseKitSprite(path) !== null || parseBackdropSprite(path) !== null
}

/** Display name of a built-in sprite. */
export function builtinSpriteName(path: string): string {
  const kit = parseKitSprite(path)
  if (kit) return `${kitItemName(kit.id)} (2D kit)`
  return path === 'builtin:sprout' ? 'Sprout (built-in character)' : path === 'builtin:ground' ? 'Grassy ground (built-in)' : path === 'builtin:meadow' ? 'Meadow (built-in)' : path
}

const FRAME_W = 20
const FRAME_H = 22
const COLUMNS = 8
export const PLACEHOLDER_PIXELS_PER_UNIT = 16

// Palette: 0 is empty.
const PALETTE: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [42, 31, 61], // 1 outline
  [104, 196, 112], // 2 body
  [61, 140, 88], // 3 shade
  [164, 228, 140], // 4 light
  [246, 233, 199], // 5 belly
  [42, 31, 61], // 6 eye
  [255, 255, 255], // 7 eye shine
  [140, 222, 88], // 8 leaf
  [64, 150, 70], // 9 leaf vein / stem
  [112, 76, 60], // 10 feet
  [242, 150, 170], // 11 cheek
  [255, 245, 220], // 12 hurt flash
]

type View = 'side' | 'front' | 'back'
interface Limb {
  dx: number
  dy: number
}
interface Pose {
  view: View
  bob?: number
  sx?: number
  sy?: number
  lean?: number
  feet?: [Limb, Limb]
  hands?: [Limb, Limb]
  eyes?: 'open' | 'blink' | 'shut' | 'wide'
  leaf?: number
  flash?: boolean
}

class Canvas {
  readonly px = new Uint8Array(FRAME_W * FRAME_H)
  get(x: number, y: number): number {
    return x < 0 || y < 0 || x >= FRAME_W || y >= FRAME_H ? 0 : this.px[y * FRAME_W + x]!
  }
  set(x: number, y: number, c: number): void {
    if (x < 0 || y < 0 || x >= FRAME_W || y >= FRAME_H) return
    this.px[y * FRAME_W + x] = c
  }
  /** Fills an ellipse (pixel centers inside); `color(nx, ny)` shades by position (-1..1). */
  ellipse(cx: number, cy: number, rx: number, ry: number, color: number | ((nx: number, ny: number) => number), only?: (x: number, y: number) => boolean): void {
    for (let y = Math.floor(cy - ry - 1); y <= Math.ceil(cy + ry + 1); y++) {
      for (let x = Math.floor(cx - rx - 1); x <= Math.ceil(cx + rx + 1); x++) {
        const nx = (x + 0.5 - cx) / rx
        const ny = (y + 0.5 - cy) / ry
        if (nx * nx + ny * ny > 1) continue
        if (only && !only(x, y)) continue
        this.set(x, y, typeof color === 'number' ? color : color(nx, ny))
      }
    }
  }
  /** A dark line around everything drawn (4-neighbours). */
  outline(): void {
    const add: number[] = []
    for (let y = 0; y < FRAME_H; y++) {
      for (let x = 0; x < FRAME_W; x++) {
        if (this.get(x, y)) continue
        if ((this.get(x - 1, y) && this.get(x - 1, y) !== 1) || (this.get(x + 1, y) && this.get(x + 1, y) !== 1) || (this.get(x, y - 1) && this.get(x, y - 1) !== 1) || (this.get(x, y + 1) && this.get(x, y + 1) !== 1)) add.push(y * FRAME_W + x)
      }
    }
    for (const i of add) this.px[i] = 1
  }
}

const bodyShade = (flash: boolean) => (nx: number, ny: number) => {
  if (flash) return nx + ny > 1 ? 4 : 12
  if (nx + ny > 0.95 || ny > 0.72) return 3
  if (nx + ny < -0.85 && ny < -0.2) return 4
  return 2
}

/** Draws one pose into a frame. The figure faces right in side view; its feet stand on the frame's bottom row. */
function drawPose(p: Pose): Canvas {
  const c = new Canvas()
  const sx = p.sx ?? 1
  const sy = p.sy ?? 1
  const rx = 5.6 * sx
  const ry = 6.2 * sy
  const ground = FRAME_H - 1 // bottom row; feet sit on it
  const feetTop = ground - 1.6
  const cx = FRAME_W / 2 + (p.lean ?? 0)
  const cy = feetTop - ry + 1.4 - (p.bob ?? 0)
  const feet = p.feet ?? [{ dx: 0, dy: 0 }, { dx: 0, dy: 0 }]
  const hands = p.hands ?? [{ dx: 0, dy: 0 }, { dx: 0, dy: 0 }]
  const footBase = FRAME_W / 2
  const foot = (i: 0 | 1) => {
    const base = p.view === 'side' ? (i === 0 ? -1.8 : 1.8) : i === 0 ? -2.8 : 2.8
    c.ellipse(footBase + base + feet[i].dx + (p.lean ?? 0) * 0.3, ground - 0.4 - feet[i].dy, 1.9, 1.15, 10)
  }
  /** A small mitten; in front of the body it gets its own dark rim so it reads. */
  const mitten = (x: number, y: number, color: number, rim: boolean) => {
    if (rim) c.ellipse(x, y, 1.8, 1.8, 1)
    c.ellipse(x, y, 1.25, 1.25, color)
  }
  const hand = (i: 0 | 1) => {
    if (p.view === 'side') mitten(i === 0 ? cx - 1.5 + hands[i].dx : cx + rx * 0.92 + hands[i].dx * 0.6, cy + 1.8 + hands[i].dy, i === 0 ? 3 : 2, false)
    else if (p.view === 'back' && hands[i].dy < -2) mitten(cx + (i === 0 ? -3 : 3) + hands[i].dx, cy + 1.6 + hands[i].dy, 2, false)
    else c.ellipse(cx + (i === 0 ? -rx - 0.2 : rx + 0.2) + hands[i].dx, cy + 1.6 + hands[i].dy, 1.2, 1.3, 2)
  }
  // Back limbs first (side view), then the body, then the front ones.
  if (p.view === 'side') {
    foot(0)
    hand(0)
  } else {
    foot(0)
    foot(1)
  }
  c.ellipse(cx, cy, rx, ry, bodyShade(!!p.flash))
  const inBody = (x: number, y: number) => {
    const v = c.get(x, y)
    return v >= 2 && v <= 4
  }
  // Belly and face.
  if (p.view === 'side') {
    c.ellipse(cx + 2.6 * sx, cy + 3 * sy, 3 * sx, 2.9 * sy, 5, inBody)
    const ex = Math.round(cx + 2.6 * sx)
    const ey = Math.round(cy - 2.6 * sy)
    eye(c, ex, ey, p.eyes ?? 'open')
    c.set(ex + 1, ey + 2, 11)
  } else if (p.view === 'front') {
    c.ellipse(cx, cy + 2.4 * sy, 3.4 * sx, 3.1 * sy, 5, inBody)
    const ey = Math.round(cy - 2 * sy)
    const left = Math.round(cx - 2.6 * sx)
    const right = Math.round(cx + 1.6 * sx)
    eye(c, left, ey, p.eyes ?? 'open')
    eye(c, right, ey, p.eyes ?? 'open')
    c.set(left - 1, ey + 2, 11)
    c.set(right + 2, ey + 2, 11)
  }
  // The sprout on top: a stem and a leaf that sways.
  const topY = Math.round(cy - ry)
  const stemX = Math.round(cx + (p.view === 'side' ? -0.5 : -0.5))
  c.set(stemX, topY, 9)
  c.set(stemX, topY - 1, 9)
  const sway = p.leaf ?? 0
  const dir = sway > 0.33 ? 1 : sway < -0.33 ? -1 : 0
  if (dir === 0) {
    c.set(stemX, topY - 2, 8)
    c.set(stemX - 1, topY - 2, 8)
    c.set(stemX + 1, topY - 3, 8)
    c.set(stemX, topY - 3, 8)
    c.set(stemX + 1, topY - 4, 8)
  } else {
    c.set(stemX + dir, topY - 2, 8)
    c.set(stemX + 2 * dir, topY - 2, 8)
    c.set(stemX + dir, topY - 3, 8)
    c.set(stemX + 2 * dir, topY - 3, 8)
    c.set(stemX + 3 * dir, topY - 3, 8)
    c.set(stemX + 2 * dir, topY - 4, 8)
    c.set(stemX + dir, topY - 2, 9)
  }
  if (p.view === 'side') {
    foot(1)
    hand(1)
  } else {
    hand(0)
    hand(1)
  }
  c.outline()
  return c
}

function eye(c: Canvas, x: number, y: number, state: NonNullable<Pose['eyes']>): void {
  if (state === 'blink') {
    c.set(x, y + 1, 6)
    return
  }
  if (state === 'shut') {
    c.set(x - 1, y + 1, 6)
    c.set(x, y + 1, 6)
    c.set(x + 1, y + 1, 6)
    return
  }
  c.set(x, y, 6)
  c.set(x, y + 1, 6)
  if (state === 'wide') {
    c.set(x + 1, y, 6)
    c.set(x + 1, y + 1, 6)
    c.set(x + 1, y, 7)
  } else c.set(x, y, 7)
}

// --- the frames ---------------------------------------------------------------------------

const TAU = Math.PI * 2
const L = (dx = 0, dy = 0): Limb => ({ dx, dy })

interface Clip {
  name: string
  fps: number
  loop: boolean
  /** Ground speed in art pixels per second (walks and runs). */
  speed?: number
  poses: Pose[]
}

function sideWalk(count: number, stride: number, lift: number, bob: number, lean: number, sy = 1): Pose[] {
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * TAU
    return {
      view: 'side',
      bob: Math.abs(Math.sin(a)) * bob,
      lean,
      sy,
      feet: [L(-stride * Math.cos(a), Math.max(0, -Math.sin(a)) * lift), L(stride * Math.cos(a), Math.max(0, Math.sin(a)) * lift)],
      hands: [L(stride * 0.6 * Math.cos(a), 0), L(-stride * 0.7 * Math.cos(a), -Math.abs(Math.sin(a)) * 0.5)],
      leaf: -0.5 - Math.abs(Math.sin(a)) * 0.2,
    } satisfies Pose
  })
}

function facingWalk(view: 'front' | 'back', count: number): Pose[] {
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * TAU
    return {
      view,
      bob: Math.abs(Math.sin(a)) * 1,
      feet: [L(0, Math.max(0, Math.sin(a)) * 1.6), L(0, Math.max(0, -Math.sin(a)) * 1.6)],
      hands: [L(0, -Math.sin(a) * 1.2), L(0, Math.sin(a) * 1.2)],
      leaf: Math.sin(a) * 0.5,
    } satisfies Pose
  })
}

function idle(view: View, count: number, blinkAt: number): Pose[] {
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * TAU
    return {
      view,
      sy: 1 - (1 - Math.cos(a)) * 0.035,
      sx: 1 + (1 - Math.cos(a)) * 0.02,
      eyes: i === blinkAt ? 'blink' : 'open',
      hands: [L(0, (1 - Math.cos(a)) * 0.4), L(0, (1 - Math.cos(a)) * 0.4)],
      leaf: Math.sin(a) * 0.45,
    } satisfies Pose
  })
}

const CLIPS: Clip[] = [
  { name: 'idle', fps: 6, loop: true, poses: idle('side', 8, 6) },
  // Speeds: what the behaviors' default speeds call for (walk 3.5 m/s, run 6.5 m/s at 16 px per meter).
  { name: 'walk', fps: 10, loop: true, speed: 56, poses: sideWalk(6, 2.2, 1.4, 0.8, 0) },
  { name: 'run', fps: 14, loop: true, speed: 104, poses: sideWalk(6, 3, 2.2, 1.2, 1, 0.97) },
  {
    name: 'jump',
    fps: 10,
    loop: false,
    poses: [
      { view: 'side', sx: 0.9, sy: 1.12, feet: [L(-0.5, 1.6), L(0.5, 1)], hands: [L(-0.5, -3), L(0.5, -3.4)], leaf: 0, eyes: 'wide' },
      { view: 'side', sx: 0.94, sy: 1.07, feet: [L(-0.5, 1.4), L(0.8, 1.2)], hands: [L(-0.5, -2.5), L(0.5, -2.8)], leaf: 0.2, eyes: 'wide' },
    ],
  },
  {
    name: 'fall',
    fps: 8,
    loop: true,
    poses: [
      { view: 'side', sy: 1.02, feet: [L(-1.2, 0.6), L(1.2, 0.2)], hands: [L(-1, -3.6), L(1, -3.8)], leaf: 0.6, eyes: 'wide' },
      { view: 'side', sy: 1.03, feet: [L(-1, 0.3), L(1.4, 0.5)], hands: [L(-1, -3.2), L(1, -3.4)], leaf: 0.2, eyes: 'wide' },
    ],
  },
  {
    name: 'land',
    fps: 12,
    loop: false,
    poses: [
      { view: 'side', sx: 1.18, sy: 0.78, feet: [L(-0.8), L(0.8)], hands: [L(-1, 1), L(1, 1)], leaf: -0.5, eyes: 'shut' },
      { view: 'side', sx: 1.07, sy: 0.92, feet: [L(-0.4), L(0.4)], hands: [L(-0.5, 0.5), L(0.5, 0.5)], leaf: 0.5 },
    ],
  },
  {
    name: 'climb',
    fps: 8,
    loop: true,
    poses: Array.from({ length: 4 }, (_, i) => {
      const s = i % 2 === 0 ? 1 : -1
      return { view: 'back', bob: i % 2 ? 0.5 : 0, feet: [L(0, s > 0 ? 1.5 : 0), L(0, s > 0 ? 0 : 1.5)], hands: [L(0.6, s > 0 ? -9 : -7), L(-0.6, s > 0 ? -7 : -9)], leaf: s * 0.4 } satisfies Pose
    }),
  },
  {
    name: 'wallSlide',
    fps: 8,
    loop: true,
    poses: [
      { view: 'side', sx: 0.95, feet: [L(0.6, 0.8), L(1.4, 1.4)], hands: [L(1.5, -3), L(2.4, -4.4)], leaf: -0.6, eyes: 'shut' },
      { view: 'side', sx: 0.95, feet: [L(0.6, 1), L(1.4, 1.2)], hands: [L(1.5, -2.8), L(2.4, -4.2)], leaf: -0.2, eyes: 'shut' },
    ],
  },
  {
    name: 'dash',
    fps: 14,
    loop: true,
    poses: [
      { view: 'side', sx: 1.22, sy: 0.86, lean: 2, feet: [L(-3, 0.6), L(-1, 0.4)], hands: [L(-3, 0), L(-2.5, -0.5)], leaf: -1, eyes: 'wide' },
      { view: 'side', sx: 1.18, sy: 0.88, lean: 2, feet: [L(-3.2, 0.4), L(-1.2, 0.8)], hands: [L(-3.2, 0.2), L(-2.8, -0.3)], leaf: -0.6, eyes: 'wide' },
    ],
  },
  {
    name: 'hurt',
    fps: 10,
    loop: false,
    poses: [
      { view: 'side', sx: 1.1, sy: 0.9, lean: -1, flash: true, feet: [L(-0.5, 0.8), L(0.5, 0.6)], hands: [L(-1.5, -2.5), L(-0.5, -3)], leaf: 1, eyes: 'shut' },
      { view: 'side', sx: 1.04, sy: 0.96, lean: -1, feet: [L(-0.5, 0.4), L(0.5, 0.3)], hands: [L(-1.2, -1.5), L(-0.2, -2)], leaf: 0.6, eyes: 'shut' },
      { view: 'side', sx: 1.02, sy: 0.98, feet: [L(-0.2), L(0.2)], leaf: 0.2, eyes: 'blink' },
    ],
  },
  {
    name: 'interact',
    fps: 8,
    loop: false,
    poses: [
      { view: 'side', feet: [L(-0.3), L(0.3)], hands: [L(0, 0), L(2.4, -1)], leaf: 0.4 },
      { view: 'side', lean: 0.5, feet: [L(-0.3), L(0.6)], hands: [L(0, 0), L(3.4, -1.2)], leaf: 0.6, eyes: 'wide' },
      { view: 'side', feet: [L(-0.3), L(0.3)], hands: [L(0, 0), L(1.6, -0.5)], leaf: 0.2 },
    ],
  },
  {
    name: 'die',
    fps: 6,
    loop: false,
    poses: [
      { view: 'side', sx: 1.1, sy: 0.88, flash: true, eyes: 'shut', leaf: 1, hands: [L(-1, -2), L(0, -2.5)] },
      { view: 'side', sx: 1.28, sy: 0.6, eyes: 'shut', leaf: -1, feet: [L(-2, 0), L(2.5, 0)], hands: [L(-2, 1), L(2, 1)] },
    ],
  },
  // Top-down facings (side view frames serve "right"; "left" mirrors it).
  { name: 'idle@down', fps: 6, loop: true, poses: idle('front', 8, 6) },
  { name: 'walk@down', fps: 8, loop: true, speed: 56, poses: facingWalk('front', 4) },
  { name: 'idle@up', fps: 6, loop: true, poses: idle('back', 8, -1) },
  { name: 'walk@up', fps: 8, loop: true, speed: 56, poses: facingWalk('back', 4) },
]
/** Clips that reuse another's frames: top-down "right" is the side view. */
const ALIASES: Record<string, string> = { 'idle@right': 'idle', 'walk@right': 'walk' }

export interface PlaceholderSheet {
  /** The whole sheet image (RGBA). */
  image: PixelImage
  /** The `*.sprite.json` content (its `image` names `sprout.png`). */
  sheet: SpriteSheet
  /** Normal map (same layout), when the art has one (2D kit items). */
  normal?: PixelImage
}

let cached: PlaceholderSheet | null = null

/** The built-in character's sheet (built once; deterministic). */
export function placeholderSheet(): PlaceholderSheet {
  if (cached) return cached
  const total = CLIPS.reduce((n, clip) => n + clip.poses.length, 0)
  const rows = Math.ceil(total / COLUMNS)
  const image = createImage(COLUMNS * FRAME_W, rows * FRAME_H)
  const animations: SpriteSheet['animations'] = {}
  let index = 0
  for (const clip of CLIPS) {
    const frames: number[] = []
    for (const pose of clip.poses) {
      const canvas = drawPose(pose)
      const ox = (index % COLUMNS) * FRAME_W
      const oy = Math.floor(index / COLUMNS) * FRAME_H
      for (let y = 0; y < FRAME_H; y++) {
        for (let x = 0; x < FRAME_W; x++) {
          const v = canvas.px[y * FRAME_W + x]!
          if (!v) continue
          const [r, g, b] = PALETTE[v]!
          const o = ((oy + y) * image.width + ox + x) * 4
          image.data[o] = r
          image.data[o + 1] = g
          image.data[o + 2] = b
          image.data[o + 3] = 255
        }
      }
      frames.push(index++)
    }
    animations[clip.name] = { frames, fps: clip.fps, loop: clip.loop, ...(clip.speed ? { speed: clip.speed } : {}) }
  }
  for (const [alias, of] of Object.entries(ALIASES)) animations[alias] = { ...animations[of]! }
  const sheet: SpriteSheet = {
    format: 'foliage.sprite',
    version: 1,
    image: 'sprout.png',
    pixelsPerUnit: PLACEHOLDER_PIXELS_PER_UNIT,
    filter: 'pixel',
    pivot: [0.5, 0],
    frames: { type: 'grid', frameWidth: FRAME_W, frameHeight: FRAME_H, margin: 0, spacing: 0, count: total },
    animations,
    directions: ['down', 'up', 'right'],
    mirror: { left: 'right' },
  }
  cached = { image, sheet }
  return cached
}

/** The built-in sheet by sprite value, or null. */
export function builtinSpriteSheet(path: string): PlaceholderSheet | null {
  const kit = parseKitSprite(path)
  if (kit) {
    const built = kitSheet(kit)
    return { image: built.image, sheet: built.sheet, normal: built.normal }
  }
  if (path === 'builtin:sprout') return placeholderSheet()
  if (path === 'builtin:ground') return groundSheet()
  if (path === 'builtin:meadow') return meadowSheet()
  // Side-view backdrops of tilemaps (shared/tilemap/backdrop.ts).
  const backdrop = backdropSheet(path)
  if (backdrop) return backdrop
  return null
}

/**
 * Collision that fits the built-in character: a capsule around its body
 * (meters, relative to its feet).
 */
export const PLACEHOLDER_COLLIDER = { shape: 'capsule' as const, size: [0.62, 0.92, 0.62] as [number, number, number], offset: [0, 0.47, 0] as [number, number, number] }
