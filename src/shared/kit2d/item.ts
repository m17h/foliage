/**
 * A 2D kit item: a small declaration (name, tags, how it stands and
 * collides) plus a procedural model (shapes.ts) and, for things that move,
 * its animations. `buildKitSheet` turns it into a sprite sheet for a look
 * and a view: every animation and facing on one grid, with a normal map and
 * the pivot at the item's feet.
 *
 * Adding an item is one declaration:
 *
 *   item({ id: 'barrel', name: 'Barrel', category: 'village', tags: ['container', 'wood'],
 *     model: () => [cyl([0, 0, -0.35], 0.34, 0.9, { mat: 'wood', pattern: planks(...) })] })
 */
import type { PixelImage } from '../rig/image'
import { createImage } from '../rig/image'
import type { SpriteSheet } from '../sprite'
import { frameRgba } from '../bake/shade'
import { repairFlicker } from '../bake/temporal'
import type { Cells } from '../bake/resolve'
import { type KitLookId, type KitView } from './looks'
import { kitLook } from './palette'
import { canvasFor, camera, groundShadowMask, kitPalette, modelCells, screenBounds, shadeCells, type Bounds, type RenderOptions } from './render'

/** Color of the soft ground shadow (its alpha comes from the mask). */
const SHADOW: readonly [number, number, number] = [18, 22, 38]
import type { Shape, Vec3 } from './shapes'

export const KIT_CATEGORIES = ['nature', 'village', 'indoor', 'items', 'platformer', 'characters'] as const
export type KitCategory = (typeof KIT_CATEGORIES)[number]

export const KIT_CATEGORY_LABELS: Record<KitCategory, string> = {
  nature: 'Nature',
  village: 'Village',
  indoor: 'Indoors and dungeon',
  items: 'Items and pickups',
  platformer: 'Platformer pieces',
  characters: 'Characters and creatures',
}

/** What the model function is asked to draw. */
export interface ModelContext {
  view: KitView
  look: KitLookId
  /** Animation being drawn ('' for the still). */
  anim: string
  /** Frame within the animation and its phase 0..1 (loops never reach 1). */
  frame: number
  t: number
}

export interface KitAnim {
  frames: number
  fps: number
  loop?: boolean
  /** Ground speed in meters per second the cycle is drawn for (walks): feet don't slide at this speed. */
  speed?: number
  /** Views it is drawn in (default every view the item has): jumps and ladder climbs are side view only. */
  views?: readonly KitView[]
}

/** How an item collides, in meters relative to its feet (x right, y up on screen). */
export interface KitCollider {
  shape: 'box' | 'circle' | 'capsule'
  size: [number, number]
  offset: [number, number]
}

export type KitCollide = 'base' | 'body' | 'none' | { top?: KitCollider | 'base' | 'body' | 'none'; side?: KitCollider | 'base' | 'body' | 'none' }

export interface KitLightDecl {
  color: string
  intensity: number
  range: number
  /** Meters above the feet. */
  height: number
}

export interface KitItemDef {
  id: string
  name: string
  category: KitCategory
  /** Search words (kind, material, where it belongs). */
  tags: string[]
  description?: string
  /** Views it is drawn for (default both). */
  views?: readonly KitView[]
  model: (c: ModelContext) => Shape[]
  /** Animations (name -> frames). A still item has none; its sheet has one frame. */
  anims?: Record<string, KitAnim>
  /** Characters: draw facings. 'four' (down, up, right; left mirrors) or 'eight' (with diagonals) in the top view; the side view always faces right (left mirrors). */
  facings?: 'four' | 'eight'
  /** Default collision: top view `base` (where it stands), side view `body` (everything), unless said otherwise. */
  collide?: KitCollide
  /** Lies on the ground (rugs, plates, puddles): drawn under everything upright. */
  flat?: boolean
  /** Sorts as if its feet were this many meters lower (+) or higher (-) on screen (wall-mounted things). */
  sortOffset?: number
  /** Buildings: the plot it needs, in tiles (width, depth). */
  footprint?: [number, number]
  /** A light it gives (torches, lamps, braziers). */
  light?: KitLightDecl
  /** Glows (its fire draws at full brightness under 2D light). */
  glow?: boolean
  /** No soft shadow on the ground (top view). Flat items never have one. */
  shadow?: false
  /** The still frame shows this animation's first frame (e.g. idle). */
  still?: string
}

export function item(def: KitItemDef): KitItemDef {
  return def
}

// --- turning models -------------------------------------------------------------------------

/** Turns shapes around the vertical axis through the feet (degrees, positive turns +z toward +x). */
export function turnShapes(shapes: readonly Shape[], yaw: number, offset: Vec3 = [0, 0, 0]): Shape[] {
  if (!yaw && !offset[0] && !offset[1] && !offset[2]) return shapes.slice()
  const a = (yaw * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  // Ry: x' = c x + s z, z' = -s x + c z
  const rot = (v: Vec3): Vec3 => [c * v[0] + s * v[2] + offset[0], v[1] + offset[1], -s * v[0] + c * v[2] + offset[2]]
  return shapes.map((sh) => {
    const R = sh.R
    const out = new Float64Array(9)
    for (let col = 0; col < 3; col++) {
      const x = R[col]!, y = R[3 + col]!, z = R[6 + col]!
      out[col] = c * x + s * z
      out[3 + col] = y
      out[6 + col] = -s * x + c * z
    }
    return { ...sh, p: rot(sh.p), bc: rot(sh.bc), R: out }
  })
}

// --- sheets ---------------------------------------------------------------------------------

export interface FacingPlan {
  name: string
  yaw: number
}

/** The facings drawn for an item in a view ('' = no facing). */
export function facingsOf(def: KitItemDef, view: KitView): FacingPlan[] {
  if (!def.facings) return [{ name: '', yaw: 0 }]
  if (view === 'side') return [{ name: 'right', yaw: 90 }]
  const four: FacingPlan[] = [
    { name: 'down', yaw: 0 },
    { name: 'right', yaw: 90 },
    { name: 'up', yaw: 180 },
  ]
  if (def.facings === 'four') return four
  return [...four, { name: 'down-right', yaw: 45 }, { name: 'up-right', yaw: 135 }]
}

export interface KitSheet {
  image: PixelImage
  normal: PixelImage
  sheet: SpriteSheet
  /** Frame size and where the feet are in it (pixels from the top-left). */
  frame: { width: number; height: number; ox: number; oy: number }
  /** Milliseconds it took. */
  ms: number
}

interface Planned {
  anim: string
  facing: FacingPlan
  frames: { shapes: Shape[] }[]
  def: KitAnim | null
}

const COLUMNS_MAX = 16

/** Draws an item into a sprite sheet for a look and a view (deterministic). */
export function buildKitSheet(def: KitItemDef, lookId: KitLookId, view: KitView): KitSheet {
  const steps = buildKitSheetSteps(def, lookId, view)
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
  }
}

/**
 * The same, one frame at a time: yields after each drawn frame so a page can
 * spread a character's 100-odd frames over many short tasks (no hitch).
 */
export function* buildKitSheetSteps(def: KitItemDef, lookId: KitLookId, view: KitView): Generator<void, KitSheet, void> {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const look = kitLook(lookId)
  const cam = camera(view)
  const facings = facingsOf(def, view)
  const anims = Object.entries(def.anims ?? {}).filter(([, a]) => !a.views || a.views.includes(view))
  const plans: Planned[] = []
  if (!anims.length) {
    plans.push({ anim: '', facing: facings[0]!, def: null, frames: [{ shapes: def.model({ view, look: lookId, anim: '', frame: 0, t: 0 }) }] })
  } else {
    for (const facing of facings) {
      for (const [name, a] of anims) {
        const frames = Array.from({ length: a.frames }, (_, f) => ({ shapes: turnShapes(def.model({ view, look: lookId, anim: name, frame: f, t: f / a.frames }), facing.yaw) }))
        plans.push({ anim: name, facing, def: a, frames })
      }
    }
  }
  // One canvas for every frame.
  const bounds: Bounds = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity }
  for (const p of plans) for (const f of p.frames) screenBounds(cam, f.shapes, bounds)
  // Top view: room for the shadow on the ground under everything.
  if (view === 'top' && def.shadow !== false) {
    for (const p of plans) for (const f of p.frames) for (const s of f.shapes) {
      const gy = -(s.bc[2] + s.br) * Math.tan((35 * Math.PI) / 180) / 1
      bounds.y0 = Math.min(bounds.y0, gy)
      bounds.x0 = Math.min(bounds.x0, s.bc[0] - s.br)
      bounds.x1 = Math.max(bounds.x1, s.bc[0] + s.br)
    }
  }
  if (!Number.isFinite(bounds.x0)) Object.assign(bounds, { x0: -0.5, x1: 0.5, y0: 0, y1: 1 })
  // Symmetric around the feet so flipping keeps the feet in place.
  const half = Math.max(-bounds.x0, bounds.x1)
  bounds.x0 = -half
  bounds.x1 = half
  const canvas = canvasFor(bounds, look.pixelsPerUnit)
  const materials: string[] = []
  for (const p of plans) for (const f of p.frames) for (const s of f.shapes) if (!materials.includes(s.mat)) materials.push(s.mat)
  const palette = kitPalette(look, materials)
  const options: RenderOptions = { look: lookId, view, canvas, palette, parts: new Map() }
  // Render, shade (bands steady across a clip), repair flicker.
  const rendered: { plan: Planned; frames: ReturnType<typeof shadeCells>['frame'][]; shadows: Uint8Array[] }[] = []
  for (const plan of plans) {
    let previous: { cells: Cells; band: Int8Array } | null = null
    const frames = []
    const shadows: Uint8Array[] = []
    for (const f of plan.frames) {
      shadows.push(view === 'top' && def.shadow !== false && !def.flat ? groundShadowMask(f.shapes, options) : new Uint8Array(0))
      const cells = modelCells(f.shapes, options)
      const shaded = shadeCells(cells, options, previous)
      previous = { cells, band: shaded.band }
      frames.push(shaded.frame)
      yield
    }
    if (frames.length > 2) repairFlicker(frames, plan.def?.loop !== false)
    rendered.push({ plan, frames, shadows })
  }
  // Crop every frame to the used area (same crop for all, keeping the feet's column symmetric).
  const crop = usedArea(rendered.flatMap((r) => r.frames.map((f, i) => ({ ...f, shadow: r.shadows[i]! }))), canvas.width, canvas.height, canvas.ox)
  // The feet's row is always inside the frame (things that float, like pickups, keep the space under them).
  if (crop.y + crop.h < canvas.oy) crop.h = canvas.oy - crop.y
  const fw = crop.w
  const fh = crop.h
  const total = rendered.reduce((n, r) => n + r.frames.length, 0)
  const columns = Math.min(COLUMNS_MAX, total)
  const rows = Math.ceil(total / columns)
  const image = createImage(columns * fw, rows * fh)
  const normal = createImage(columns * fw, rows * fh)
  const animations: SpriteSheet['animations'] = {}
  let index = 0
  for (const r of rendered) {
    const list: number[] = []
    for (const [fi, frame] of r.frames.entries()) {
      const rgba = frameRgba(frame.pixels, palette.bake)
      const shadow = r.shadows[fi]!
      if (shadow.length) for (let i = 0; i < shadow.length; i++) if (shadow[i] && !rgba[i * 4 + 3]) {
        rgba[i * 4] = SHADOW[0]
        rgba[i * 4 + 1] = SHADOW[1]
        rgba[i * 4 + 2] = SHADOW[2]
        rgba[i * 4 + 3] = shadow[i]!
      }
      const cx = (index % columns) * fw
      const cy = Math.floor(index / columns) * fh
      blit(image, rgba, frame.width, crop, cx, cy)
      blit(normal, frame.normal, frame.width, crop, cx, cy)
      list.push(index++)
    }
    if (r.plan.anim) {
      const a = r.plan.def!
      const key = r.plan.facing.name ? `${r.plan.anim}@${r.plan.facing.name}` : r.plan.anim
      animations[key] = { frames: list, fps: a.fps, loop: a.loop !== false, ...(a.speed ? { speed: Math.round(a.speed * look.pixelsPerUnit * 100) / 100 } : {}) }
    }
  }
  // Plain names play the first facing (down in top view, right in side view).
  if (facings[0]!.name) {
    for (const [name] of anims) {
      const first = animations[`${name}@${facings[0]!.name}`]
      if (first && !animations[name]) animations[name] = { ...first }
    }
  }
  const ox = canvas.ox - crop.x
  const oy = canvas.oy - crop.y
  const sheet: SpriteSheet = {
    format: 'foliage.sprite',
    version: 1,
    image: `${def.id}.png`,
    normalMap: `${def.id}.normal.png`,
    pixelsPerUnit: look.pixelsPerUnit,
    filter: 'pixel',
    pivot: [ox / fw, 1 - oy / fh],
    frames: { type: 'grid', frameWidth: fw, frameHeight: fh, margin: 0, spacing: 0, count: total },
    animations,
    ...(def.facings
      ? view === 'side'
        ? { directions: ['right'], mirror: { left: 'right' } }
        : def.facings === 'four'
          ? { directions: ['down', 'right', 'up'], mirror: { left: 'right' } }
          : { directions: ['down', 'right', 'up', 'down-right', 'up-right'], mirror: { left: 'right', 'down-left': 'down-right', 'up-left': 'up-right' } }
      : {}),
  } as SpriteSheet
  const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started
  return { image, normal, sheet, frame: { width: fw, height: fh, ox, oy }, ms }
}

function usedArea(frames: { width: number; height: number; kind: Uint8Array; shadow?: Uint8Array }[], w: number, h: number, ox: number): { x: number; y: number; w: number; h: number } {
  let x0 = w, x1 = -1, y0 = h, y1 = -1
  for (const f of frames) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!f.kind[y * w + x] && !f.shadow?.[y * w + x]) continue
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  if (x1 < 0) return { x: 0, y: 0, w: 1, h: 1 }
  // Keep the feet in the middle column so mirrored facings line up.
  const half = Math.max(ox - x0, x1 + 1 - ox)
  const x = Math.max(0, ox - half)
  return { x, y: y0, w: Math.min(w - x, half * 2), h: y1 - y0 + 1 }
}

function blit(into: PixelImage, rgba: Uint8Array, srcWidth: number, crop: { x: number; y: number; w: number; h: number }, dx: number, dy: number): void {
  for (let y = 0; y < crop.h; y++) {
    for (let x = 0; x < crop.w; x++) {
      const s = ((crop.y + y) * srcWidth + crop.x + x) * 4
      if (!rgba[s + 3]) continue
      const d = ((dy + y) * into.width + dx + x) * 4
      into.data[d] = rgba[s]!
      into.data[d + 1] = rgba[s + 1]!
      into.data[d + 2] = rgba[s + 2]!
      into.data[d + 3] = rgba[s + 3]!
    }
  }
}
