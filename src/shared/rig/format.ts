/**
 * Layered characters ("rigs"): a character made of parts (head, body, arms,
 * legs, a sword...) that are each a small image, arranged in a parent/child
 * tree, and animations that move those parts by numbers. Stored as
 * `<name>.rig.json`; shared animation sets as `<name>.anims.json`.
 *
 * The engine composes every animation frame into an ordinary sprite sheet in
 * memory (see `compose.ts`), so the rest of the engine just sees frames.
 *
 * Coordinates are art pixels, y down, measured from the top-left corner of an
 * image: [3, 1] is the top-left corner of pixel (3, 1) and [3.5, 1.5] its
 * centre. Angles are degrees, positive turns clockwise on screen. Times are
 * animation frames (at the animation's `fps`), so "key at frame 4" means the
 * fifth frame shown.
 *
 * Parsing is lenient: unknown keys are dropped, bad values fall back to
 * defaults and are reported as warnings, so a hand or AI edit with a typo
 * still loads. `serializeRig` writes the canonical, diff-friendly form.
 */
import { z } from 'zod'
import { isFormat } from '../naming'
import { readGear, writeGear, type RigGear } from '../gear/format'

export const RIG_FILE_SUFFIX = '.rig.json'
export const RIG_ANIMS_SUFFIX = '.anims.json'
export const RIG_FORMAT = 'foliage.rig'
export const RIG_ANIMS_FORMAT = 'foliage.rig-animations'
export const RIG_VERSION = 1

/**
 * Properties a keyframe can animate on a part:
 *   x, y       offset from the rest position (pixels, parent's frame)
 *   rot        rotation added to the rest rotation (degrees, clockwise)
 *   sx, sy     scale factors (-1 mirrors)
 *   squash     squash (> 0, flatter and wider) or stretch (< 0, taller and thinner), keeping the area
 *   worldRot   absolute rotation on screen, whatever the parents do (keeps a foot flat, a head level)
 *   reach      [x, y] two-bone IK target for the end of this part (a foot's ankle, a hand), as an
 *              offset in pixels from where that end is in the rest pose: turns this part and its
 *              parent so the end lands there. [0, 0] keeps a foot planted while the body moves.
 *   bend       which way the middle joint of `reach` bends: 1 or -1
 *   variant    which variant image shows      visible   shown or hidden
 *   order      draw order                      tint      colour multiplied in
 *   opacity    0..1                            flash     0..1 mix towards white (a hit flash)
 *   smear      degrees of arc filled behind a fast-turning part on this frame (a swing's smear),
 *              drawn as copies turned back towards where the part came from
 * tint, opacity and flash also apply to the part's children (flash the torso: the whole body flashes).
 */
export const RIG_PROPS = ['x', 'y', 'rot', 'sx', 'sy', 'squash', 'worldRot', 'reach', 'bend', 'variant', 'visible', 'order', 'tint', 'opacity', 'flash', 'smear'] as const
export type RigProp = (typeof RIG_PROPS)[number]
/** Numeric properties are interpolated (and `reach`); the others hold until the next key. */
export const NUMERIC_PROPS: readonly RigProp[] = ['x', 'y', 'rot', 'sx', 'sy', 'squash', 'worldRot', 'opacity', 'flash', 'smear']

/**
 * Easing of the way from a key to the next one.
 *   linear  constant speed        step    jump at the next key
 *   smooth  ease in and out (sine) in      start slow       out   end slow
 *   inOut   strong ease in and out (cubic)  back  overshoot a little, then settle
 */
export const RIG_EASES = ['linear', 'step', 'smooth', 'in', 'out', 'inOut', 'back'] as const
export type RigEase = (typeof RIG_EASES)[number]

export const RIG_STYLES = ['pixel', 'smooth'] as const
export type RigStyle = (typeof RIG_STYLES)[number]

/**
 * Outline added by the composer (draw parts without outlines when you use it):
 *   none       parts are drawn as they are (outlines in the part images, if any)
 *   character  one 1 px outline around the whole composed silhouette
 *   parts      each part outlined on its own, so an arm in front of the body
 *              keeps a line along it; joints with the parent part get none
 */
export const RIG_OUTLINES = ['none', 'character', 'parts'] as const
export type RigOutlineMode = (typeof RIG_OUTLINES)[number]

/**
 * Normal maps for lit sprites:
 *   parts    each part's own normal map (`normalMap`) or one derived from its
 *            shape, turned with the part (inner edges between parts read)
 *   derived  one bevel derived from the composed silhouette
 *   none     no normal map
 */
export const RIG_NORMALS = ['parts', 'derived', 'none'] as const
export type RigNormals = (typeof RIG_NORMALS)[number]

/** Part and animation names: letters, digits, `_` and `-`, starting with a letter. */
export const RIG_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

/**
 * Facing directions (screen terms: "down" faces the viewer, "up" walks away).
 * Side-view characters use one drawn direction ("right") and get "left" by
 * mirroring. Top-down RPG characters use down, up and right (left mirrored);
 * 8-direction characters add the diagonals (draw 5, mirror 3); isometric
 * characters are the four diagonals (draw down-right and up-right, mirror the
 * other two).
 */
export const RIG_VIEWS = ['right', 'down-right', 'down', 'down-left', 'left', 'up-left', 'up', 'up-right'] as const
export type RigView = (typeof RIG_VIEWS)[number]

/** Name of an animation's version for one view: "walk@up". */
export function viewAnimationName(name: string, view: RigView): string {
  return name + '@' + view
}

/** "walk@up" -> { name: "walk", view: "up" }; "walk" -> { name: "walk", view: null }. */
export function splitAnimationName(key: string): { name: string; view: RigView | null } {
  const at = key.lastIndexOf('@')
  if (at < 0) return { name: key, view: null }
  const view = key.slice(at + 1) as RigView
  return (RIG_VIEWS as readonly string[]).includes(view) ? { name: key.slice(0, at), view } : { name: key, view: null }
}

/** Mirror of a view across the vertical axis (right <-> left). */
export function mirrorView(view: RigView): RigView {
  if (view.includes('right')) return view.replace('right', 'left') as RigView
  if (view.includes('left')) return view.replace('left', 'right') as RigView
  return view
}

// --- types ------------------------------------------------------------------------

export type Vec2 = [number, number]

/**
 * Where a part's pixels come from (paths relative to the rig file):
 *   "parts/arm.png"                                   a whole image
 *   { "image": "parts.png", "rect": [x, y, w, h] }    a rectangle of an image
 *   { "sheet": "parts.sprite.json", "frame": 3 }      a frame of a sprite sheet (index or name)
 * The object forms may carry their own "pivot" (a sword held by its grip, a lantern by its
 * handle), used instead of the part's pivot while that variant shows.
 */
export type RigSource = string | { image: string; rect?: [number, number, number, number]; pivot?: Vec2 } | { sheet: string; frame: number | string; pivot?: Vec2 }

export interface RigPart {
  name: string
  /** Parent part name, or null for a part attached to the character's origin. */
  parent: string | null
  /** Pixels of the part; '' for an image-less part (a bone or a mount point). */
  image: RigSource
  /** Joint in the part image: the point it turns around and attaches by. Default: the image centre. */
  pivot?: Vec2
  /** Rest position of the pivot, relative to the parent's pivot (or the origin), in the parent's frame. */
  at: Vec2
  /** Rest rotation in degrees. */
  rotation: number
  /** Rest scale; -1 mirrors. */
  scale: Vec2
  /** Draw order: higher is in front. Ties keep the order of `parts`. */
  order: number
  /** Alternative images (open hand / fist, eyes closed, other swords), by name. */
  variants: Record<string, RigSource>
  /** Variant shown at rest; omitted shows `image`. */
  variant?: string
  /** Optional normal map with the same layout as `image`. */
  normalMap?: RigSource
  /** Named points in the part image (a sword tip, a muzzle) that game code can ask for. */
  points: Record<string, Vec2>
  visible: boolean
  /** Takes part in a `parts` or `character` outline. */
  outline: boolean
  /** Tint multiplied with the part ("#ffffff" none). */
  tint?: string
  /** How the part looks in other facing directions (other images, positions, draw order). */
  views?: Partial<Record<RigView, RigPartView>>
  /**
   * Follow-through: the part is a spring that lags behind its parent's motion, overshoots
   * and settles (scarves, capes, tails, ears, hair). Added on top of animated rotations.
   */
  spring?: RigSpring
  /**
   * The part is a chain of segments (a tail, tentacle, snake, scarf, rope of hair): the part itself
   * is the first segment and the others hang from its end, one after another, and move by themselves
   * (follow, wave, hang). See `RigChain`.
   */
  chain?: RigChain
  /**
   * Smooth (painted) art only: the picture bends near its joint like a mesh instead of hinging
   * (elbows, knees, tails, torsos), and may breathe. Pixel rigs stay rigid. See `RigFlex`.
   */
  flex?: RigFlex
  /**
   * Areas of the part image (rectangles [x, y, w, h] in image pixels) that were
   * invented to fill hidden places when the character was split from one
   * sprite automatically: worth a look or a redraw. Editors mark them; drop
   * the list when the image is redrawn.
   */
  filled?: [number, number, number, number][]
  /**
   * Drawn just in front of (or behind) another part, following that part's animated draw order
   * instead of its own (gear: a sword stays in front of the hand when the arm swings behind the body).
   */
  drawWith?: RigDrawWith
}

/** See `RigPart.drawWith`. */
export interface RigDrawWith {
  part: string
  behind?: boolean
}

/** Per-view changes of a part; anything omitted stays as the part's own. */
export interface RigPartView {
  image?: RigSource
  pivot?: Vec2
  at?: Vec2
  rotation?: number
  scale?: Vec2
  order?: number
  visible?: boolean
  variants?: Record<string, RigSource>
  drawWith?: RigDrawWith
}

export interface RigSpring {
  /** 0.05 (floppy) .. 1 (stiff). */
  stiffness: number
  /** 0 (keeps swinging) .. 1 (no overshoot). */
  damping: number
  /** Pull down, art pixels per frame squared. */
  gravity: number
  /** How much the character's own movement (`speed`) blows the part back. */
  drag: number
}

/**
 * A chain: the part repeated `count` times, each segment hanging from the end of the one before.
 * Its moves can be combined: follow + wave makes a snake, wave + hang a tentacle, follow + hang a rope.
 * Segments are named "<part>#2" .. "<part>#<count>" (the part itself is segment 1), so game code can
 * ask for `point('tail#5')`.
 */
export interface RigChain {
  /** Number of segments, the part included (2..48). */
  count: number
  /** Pixels from one segment's joint to the next one's, along the part. Default: the part's length (less a pixel of overlap). */
  spacing?: number
  /** Pictures for segments 2, 3, ... (the last one listed repeats); default the part's own picture. */
  images?: RigSource[]
  /** Picture of the last segment (a tail's tip, a snake's tail end). */
  tip?: RigSource
  /** Size of the last segment compared with the first (1 the same, 0.4 a thin tip). Default 1. */
  taper?: number
  /** The tip is drawn in front of the base (default: each segment behind the one before, like a snake's body behind its head). */
  tipInFront?: boolean
  /** Each segment trails the one before it (follow-the-leader) and bends at most `maxBend` degrees. */
  follow?: RigChainFollow
  /** A wave travels along the chain from the base to the tip, stronger at the tip. */
  wave?: RigChainWave
  /** The chain hangs and swings: gravity pulls it, it springs back and reacts to the character's motion. */
  hang?: RigChainHang
}

export interface RigChainFollow {
  /** Most a joint bends, degrees (5..90). Default 35. */
  maxBend: number
  /** How fast the chain straightens back to its drawn shape, 0 (stays where it was dragged) .. 1 (at once). Default 0.1. */
  straighten: number
}

export interface RigChainWave {
  /** Bend of each joint at the tip, degrees (0..60). Default 15. */
  amplitude: number
  /** Segments per wave (1..48): short waves wiggle, long ones sway. Default 6. */
  length: number
  /** Waves per second (-10..10; negative travels from the tip to the base). Default 1. Animations loop it a whole number of times. */
  speed: number
}

export interface RigChainHang {
  /** Pull down, 0 (none) .. 3. Default 1. */
  gravity: number
  /** 0 (a limp rope) .. 1 (keeps its drawn shape). Default 0.3. */
  stiffness: number
  /** 0 (keeps swinging) .. 1 (settles at once). Default 0.3. */
  damping: number
}

/** How a smooth part bends (Spine-style mesh weighted between the part and its parent). */
export interface RigFlex {
  /** How much of the part near its joint bends, as a share of its length (0.05..1). Default 0.35. */
  soft: number
  /** Gentle breathing: the part swells and shrinks by `amount` (0..0.2), `speed` breaths per second. */
  breathe?: { amount: number; speed: number }
}

/**
 * Legs that step by themselves (a spider, crab, insect or four-legged animal): each foot stays planted
 * and steps to a new spot when it gets too far from where it rests, in alternating groups. Uses the
 * same two-bone IK as `reach` (the feet are lower leg parts; their parents are the upper legs).
 */
export interface RigLegs {
  /** Lower leg parts whose end is the foot. */
  feet: string[]
  /** Step group (0 or 1) of each foot, in the order of `feet`; default alternating 0, 1, 0, 1... Groups take turns. */
  groups?: number[]
  /** How far (pixels) a foot may get from its rest spot before it steps. Default 4. */
  stride: number
  /** How high (pixels) a foot lifts while stepping. Default 2. */
  lift: number
  /** Seconds one step takes. Default 0.15. */
  stepTime: number
  /** How far (pixels) the body bobs while stepping. Default 1. */
  bob: number
  /** side: side view, feet stand on the ground below (found with a ray in the game); top: seen from above, feet stay where they are put. Default side. */
  ground: 'side' | 'top'
  /** Part that bobs (default the root part). */
  body?: string
}

/** A key: [frame, value] or [frame, value, ease]. The ease shapes the way to the next key. */
export type RigKeyValue = number | string | boolean | Vec2
export type RigKey = [number, RigKeyValue] | [number, RigKeyValue, RigEase]

/** What a pose or key sets on one part. A plain number in a pose means `rot`. */
export interface RigPartPose {
  x?: number
  y?: number
  rot?: number
  sx?: number
  sy?: number
  squash?: number
  worldRot?: number
  reach?: Vec2
  bend?: number
  variant?: string
  visible?: boolean
  order?: number
  tint?: string
  opacity?: number
  flash?: number
  smear?: number
}

/** Every listed part at one frame: the compact way to write key poses. */
export interface RigPose {
  /** Frame of this pose. */
  f: number
  /** Easing towards the next pose; default: the animation's `ease`. */
  ease?: RigEase
  parts: Record<string, RigPartPose>
}

export interface RigAnimation {
  /** Frames per second of the composed animation (pixel art: 6-14). */
  fps: number
  /** Length in frames. For loops, the frame after the last wraps to frame 0. */
  frames: number
  loop: boolean
  /** Default easing between keys. */
  ease: RigEase
  /** Key poses (all listed parts at one frame). */
  poses: RigPose[]
  /** Per-part tracks: part -> property -> keys. A track key at the same frame as a pose wins. */
  tracks: Record<string, Partial<Record<RigProp, RigKey[]>>>
  /** Events game code can react to: [frame, name], e.g. [3, "footstep"]. */
  events: [number, string][]
  /** Ground speed (art pixels per second) at which planted feet do not slide; set by starter motions. */
  speed?: number
  /**
   * How long each frame is shown, in ticks of 1/fps (default 1 each). Hold key poses longer than
   * in-betweens: an attack at 20 fps with holds [3, 1, 1, 2, 1, 2] shows its anticipation for 150 ms
   * and its smear for 50 ms.
   */
  holds?: number[]
  /**
   * Layering: this animation plays over another one. Parts in `parts` (default: every part this
   * animation keys) come from this animation; all others from `animation`, which keeps running
   * at its own pace (an attack with the arms while the legs run).
   */
  over?: { animation: string; parts?: string[] }
}

/** A shared animation set used by a rig. */
export interface RigAnimationSetRef {
  /** Path of a `*.anims.json` file, relative to the rig file. */
  file: string
  /** Part names of the set -> part names of this rig, for sets written for other names. */
  map: Record<string, string>
  /** Multiplies the set's x/y offsets (a set made for a 24 px character on a 48 px one: 2). */
  offsetScale: number
  /** Only these animations of the set (default all). */
  only?: string[]
}

export interface RigOutline {
  mode: RigOutlineMode
  color: string
  /** `parts` mode: colour of outline pixels drawn over other parts (default `color`). */
  inner?: string
  /** `character` mode: also outline diagonal corners (a thicker, rounder line some styles use). */
  corners?: boolean
}

export interface RigDoc {
  format: typeof RIG_FORMAT
  version: typeof RIG_VERSION
  name: string
  /** Size of every composed frame in art pixels. */
  size: Vec2
  /** Point of the frame that sits on the entity's position (default bottom centre). Root parts' `at` is relative to it. */
  origin?: Vec2
  pixelsPerUnit: number
  style: RigStyle
  outline: RigOutline
  normals: RigNormals
  parts: RigPart[]
  animations: Record<string, RigAnimation>
  /** Shared animation sets; the rig's own animations win over theirs. */
  use: RigAnimationSetRef[]
  /**
   * Facing directions this character has, each drawn or mirrored from another
   * ({ "down": {}, "up": {}, "right": {}, "left": { "mirror": "right" } }). Omitted: a side-view
   * character facing right (game code mirrors it with flipX).
   */
  views?: Partial<Record<RigView, { mirror?: RigView }>>
  /** Direction shown by default (and for frame 0). Default: down for a character with views, else right. */
  defaultView?: RigView
  /** Legs that step by themselves (creatures). */
  legs?: RigLegs
  /** Where gear (the slots of game data's inventories) shows on this character: shared/gear/format.ts. */
  gear?: RigGear
}

export interface RigAnimsDoc {
  format: typeof RIG_ANIMS_FORMAT
  version: typeof RIG_VERSION
  name: string
  /** Notes for whoever uses the set: which parts it expects, the proportions it was made for. */
  description: string
  /** Part names the set animates and their parents, for checking and retargeting. */
  parts: Record<string, { parent: string | null }>
  animations: Record<string, RigAnimation>
}

// --- lenient reading -----------------------------------------------------------------

type Warn = (message: string) => void

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function num(v: unknown, fallback: number, where: string, warn: Warn, min = -Infinity, max = Infinity): number {
  if (v === undefined) return fallback
  if (!finite(v)) {
    warn(`${where}: expected a number, got ${JSON.stringify(v)}; using ${fallback}`)
    return fallback
  }
  if (v < min || v > max) {
    const clamped = Math.min(max, Math.max(min, v))
    warn(`${where}: ${v} is outside ${min}..${max}; using ${clamped}`)
    return clamped
  }
  return v
}

function vec(v: unknown, fallback: Vec2 | undefined, where: string, warn: Warn): Vec2 | undefined {
  if (v === undefined) return fallback
  if (Array.isArray(v) && v.length === 2 && finite(v[0]) && finite(v[1])) return [v[0], v[1]]
  if (isObject(v) && finite(v.x) && finite(v.y)) return [v.x, v.y]
  warn(`${where}: expected [x, y], got ${JSON.stringify(v)}`)
  return fallback
}

function bool(v: unknown, fallback: boolean, where: string, warn: Warn): boolean {
  if (v === undefined) return fallback
  if (typeof v === 'boolean') return v
  warn(`${where}: expected true or false, got ${JSON.stringify(v)}`)
  return fallback
}

function color(v: unknown, where: string, warn: Warn): string | undefined {
  if (v === undefined) return undefined
  if (typeof v === 'string' && HEX.test(v)) return v.toLowerCase()
  warn(`${where}: expected a hex color like "#ff8800", got ${JSON.stringify(v)}`)
  return undefined
}

function oneOf<T extends string>(v: unknown, values: readonly T[], fallback: T, where: string, warn: Warn): T {
  if (v === undefined) return fallback
  if (typeof v === 'string' && (values as readonly string[]).includes(v)) return v as T
  // Common spellings.
  if (typeof v === 'string') {
    const lower = v.toLowerCase().replace(/[-_ ]/g, '')
    const hit = values.find((value) => value.toLowerCase() === lower || (lower === 'easeinout' && value === 'inOut') || (lower === 'easein' && value === 'in') || (lower === 'easeout' && value === 'out') || (lower === 'constant' && value === 'step') || (lower === 'hold' && value === 'step') || (lower === 'sine' && value === 'smooth') || (lower === 'ease' && value === 'smooth'))
    if (hit) return hit
  }
  warn(`${where}: ${JSON.stringify(v)} is not one of ${values.join(', ')}; using ${fallback}`)
  return fallback
}

function source(v: unknown, where: string, warn: Warn): RigSource | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v === 'string') return v
  if (isObject(v)) {
    const pivot = vec(v.pivot, undefined, `${where}.pivot`, warn)
    const withPivot = <T extends object>(s: T): T => (pivot ? { ...s, pivot } : s)
    if (typeof v.sheet === 'string' && v.sheet) {
      const frame = typeof v.frame === 'string' && v.frame ? v.frame : finite(v.frame) && v.frame >= 0 ? Math.floor(v.frame) : 0
      return withPivot({ sheet: v.sheet, frame })
    }
    if (typeof v.image === 'string' && v.image) {
      const r = v.rect
      if (Array.isArray(r) && r.length === 4 && r.every(finite) && (r[2] as number) > 0 && (r[3] as number) > 0) {
        return withPivot({ image: v.image, rect: r.map((n) => Math.round(n as number)) as [number, number, number, number] })
      }
      if (r !== undefined) warn(`${where}.rect: expected [x, y, width, height]`)
      return withPivot({ image: v.image })
    }
  }
  warn(`${where}: expected an image path, { "image", "rect" } or { "sheet", "frame" }`)
  return undefined
}

function readPart(raw: unknown, index: number, warn: Warn): RigPart | null {
  const at = `parts[${index}]`
  if (!isObject(raw)) {
    warn(`${at}: not an object; skipped`)
    return null
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (!RIG_NAME_PATTERN.test(name)) {
    warn(`${at}: name ${JSON.stringify(raw.name)} must start with a letter and use letters, digits, _ or -; skipped`)
    return null
  }
  const where = `part "${name}"`
  const variants: Record<string, RigSource> = {}
  if (isObject(raw.variants)) {
    for (const [key, value] of Object.entries(raw.variants)) {
      const s = source(value, `${where}.variants.${key}`, warn)
      if (s !== undefined) variants[key] = s
    }
  }
  const points: Record<string, Vec2> = {}
  if (isObject(raw.points)) {
    for (const [key, value] of Object.entries(raw.points)) {
      const p = vec(value, undefined, `${where}.points.${key}`, warn)
      if (p) points[key] = p
    }
  }
  let scale = vec(raw.scale, [1, 1], `${where}.scale`, warn)!
  if (finite(raw.scale)) scale = [raw.scale, raw.scale]
  const part: RigPart = {
    name,
    parent: typeof raw.parent === 'string' && raw.parent ? raw.parent : null,
    image: source(raw.image, `${where}.image`, warn) ?? '',
    at: vec(raw.at, [0, 0], `${where}.at`, warn)!,
    rotation: num(raw.rotation, 0, `${where}.rotation`, warn),
    scale,
    order: num(raw.order, 0, `${where}.order`, warn),
    variants,
    points,
    visible: bool(raw.visible, true, `${where}.visible`, warn),
    outline: bool(raw.outline, true, `${where}.outline`, warn),
  }
  const pivot = vec(raw.pivot, undefined, `${where}.pivot`, warn)
  if (pivot) part.pivot = pivot
  if (typeof raw.variant === 'string' && raw.variant) part.variant = raw.variant
  const normal = source(raw.normalMap, `${where}.normalMap`, warn)
  if (normal !== undefined) part.normalMap = normal
  const tint = color(raw.tint, `${where}.tint`, warn)
  if (tint) part.tint = tint
  if (isObject(raw.views)) {
    const views: Partial<Record<RigView, RigPartView>> = {}
    for (const [view, value] of Object.entries(raw.views)) {
      if (!(RIG_VIEWS as readonly string[]).includes(view)) {
        warn(`${where}.views: "${view}" is not a direction (use ${RIG_VIEWS.join(', ')})`)
        continue
      }
      if (!isObject(value)) continue
      const w = `${where}.views.${view}`
      const pv: RigPartView = {}
      const img = value.image === '' ? '' : source(value.image, `${w}.image`, warn)
      if (img !== undefined) pv.image = img
      const pivot = vec(value.pivot, undefined, `${w}.pivot`, warn)
      if (pivot) pv.pivot = pivot
      const at = vec(value.at, undefined, `${w}.at`, warn)
      if (at) pv.at = at
      if (finite(value.rotation)) pv.rotation = value.rotation
      const sc = finite(value.scale) ? ([value.scale, value.scale] as Vec2) : vec(value.scale, undefined, `${w}.scale`, warn)
      if (sc) pv.scale = sc
      if (finite(value.order)) pv.order = value.order
      if (typeof value.visible === 'boolean') pv.visible = value.visible
      if (isObject(value.variants)) {
        pv.variants = {}
        for (const [k, v] of Object.entries(value.variants)) {
          const s2 = source(v, `${w}.variants.${k}`, warn)
          if (s2 !== undefined) pv.variants[k] = s2
        }
      }
      views[view as RigView] = pv
    }
    if (Object.keys(views).length) part.views = views
  }
  if (raw.spring !== undefined && raw.spring !== false) {
    const sp = isObject(raw.spring) ? raw.spring : {}
    part.spring = {
      stiffness: num(sp.stiffness, 0.25, `${where}.spring.stiffness`, warn, 0.01, 1),
      damping: num(sp.damping, 0.3, `${where}.spring.damping`, warn, 0, 1),
      gravity: num(sp.gravity, 0.15, `${where}.spring.gravity`, warn, -5, 5),
      drag: num(sp.drag, 1, `${where}.spring.drag`, warn, 0, 5),
    }
  }
  if (raw.chain !== undefined && raw.chain !== false && raw.chain !== null) {
    const chain = readChain(raw.chain, `${where}.chain`, warn)
    if (chain) part.chain = chain
  }
  if (raw.flex !== undefined && raw.flex !== false && raw.flex !== null) part.flex = readFlex(raw.flex, `${where}.flex`, warn)
  if (Array.isArray(raw.filled)) {
    const rects = raw.filled.filter((r): r is [number, number, number, number] => Array.isArray(r) && r.length === 4 && r.every(finite) && (r[2] as number) > 0 && (r[3] as number) > 0)
    if (rects.length) part.filled = rects.map((r) => r.map((n) => Math.round(n)) as [number, number, number, number])
  }
  return part
}

/** Default chain moves (also what the editor turns on). */
export const CHAIN_DEFAULTS = {
  follow: { maxBend: 35, straighten: 0.1 } as RigChainFollow,
  wave: { amplitude: 15, length: 6, speed: 1 } as RigChainWave,
  hang: { gravity: 1, stiffness: 0.3, damping: 0.3 } as RigChainHang,
}

function readChain(raw: unknown, where: string, warn: Warn): RigChain | null {
  // `"chain": 6` is a chain of 6 segments that follows.
  const c = finite(raw) ? { count: raw, follow: true } : raw === true ? { count: 4, follow: true } : raw
  if (!isObject(c)) {
    warn(`${where}: expected { "count", "follow", "wave", "hang" }`)
    return null
  }
  const chain: RigChain = { count: Math.round(num(c.count ?? c.segments, 4, `${where}.count`, warn, 2, 48)) }
  if (c.spacing !== undefined) chain.spacing = num(c.spacing, 4, `${where}.spacing`, warn, 0.5, 256)
  if (Array.isArray(c.images)) {
    const images = c.images.map((s, i) => source(s, `${where}.images[${i}]`, warn)).filter((s): s is RigSource => s !== undefined && s !== '')
    if (images.length) chain.images = images
  }
  const tip = c.tip === undefined || c.tip === '' ? undefined : source(c.tip, `${where}.tip`, warn)
  if (tip) chain.tip = tip
  if (c.taper !== undefined) chain.taper = num(c.taper, 1, `${where}.taper`, warn, 0.1, 2)
  if (c.tipInFront === true) chain.tipInFront = true
  const sub = <T extends object>(v: unknown, defaults: T, name: string, read: (o: Record<string, unknown>, d: T) => T): T | undefined => {
    if (v === undefined || v === false || v === null) return undefined
    if (v === true) return { ...defaults }
    if (!isObject(v)) {
      warn(`${where}.${name}: expected true or an object`)
      return undefined
    }
    return read(v, defaults)
  }
  const follow = sub(c.follow, CHAIN_DEFAULTS.follow, 'follow', (o, d) => ({
    maxBend: num(o.maxBend, d.maxBend, `${where}.follow.maxBend`, warn, 5, 90),
    straighten: num(o.straighten, d.straighten, `${where}.follow.straighten`, warn, 0, 1),
  }))
  if (follow) chain.follow = follow
  const wave = sub(c.wave, CHAIN_DEFAULTS.wave, 'wave', (o, d) => ({
    amplitude: num(o.amplitude, d.amplitude, `${where}.wave.amplitude`, warn, 0, 60),
    length: num(o.length, d.length, `${where}.wave.length`, warn, 1, 48),
    speed: num(o.speed, d.speed, `${where}.wave.speed`, warn, -10, 10),
  }))
  if (wave) chain.wave = wave
  const hang = sub(c.hang, CHAIN_DEFAULTS.hang, 'hang', (o, d) => ({
    gravity: num(o.gravity, d.gravity, `${where}.hang.gravity`, warn, 0, 3),
    stiffness: num(o.stiffness, d.stiffness, `${where}.hang.stiffness`, warn, 0, 1),
    damping: num(o.damping, d.damping, `${where}.hang.damping`, warn, 0, 1),
  }))
  if (hang) chain.hang = hang
  // A "mode" string is accepted too: "follow", "wave", "hang", "wave+hang"...
  if (typeof c.mode === 'string') {
    for (const m of c.mode.toLowerCase().split(/[^a-z]+/)) {
      if (m === 'follow' && !chain.follow) chain.follow = { ...CHAIN_DEFAULTS.follow }
      else if (m === 'wave' && !chain.wave) chain.wave = { ...CHAIN_DEFAULTS.wave }
      else if (m === 'hang' && !chain.hang) chain.hang = { ...CHAIN_DEFAULTS.hang }
    }
  }
  return chain
}

function readFlex(raw: unknown, where: string, warn: Warn): RigFlex {
  const o = isObject(raw) ? raw : {}
  if (raw !== true && !isObject(raw)) warn(`${where}: expected true or { "soft", "breathe" }`)
  const flex: RigFlex = { soft: num(o.soft, 0.35, `${where}.soft`, warn, 0.05, 1) }
  if (o.breathe !== undefined && o.breathe !== false && o.breathe !== null) {
    const b = isObject(o.breathe) ? o.breathe : {}
    flex.breathe = { amount: num(b.amount, 0.04, `${where}.breathe.amount`, warn, 0, 0.2), speed: num(b.speed, 0.4, `${where}.breathe.speed`, warn, 0.05, 4) }
  }
  return flex
}

function readLegs(raw: unknown, partNames: Set<string>, warn: Warn): RigLegs | undefined {
  if (raw === undefined || raw === null || raw === false) return undefined
  if (!isObject(raw)) {
    warn('legs: expected { "feet": [...], "stride", "lift", ... }')
    return undefined
  }
  const feet: string[] = []
  for (const f of Array.isArray(raw.feet) ? raw.feet : []) {
    if (typeof f !== 'string' || !f) continue
    if (!partNames.has(f)) warn(`legs.feet: there is no part "${f}"; left out`)
    else if (!feet.includes(f)) feet.push(f)
  }
  if (!feet.length) {
    warn('legs: no feet (list the lower leg parts whose end is the foot); left out')
    return undefined
  }
  const legs: RigLegs = {
    feet,
    stride: num(raw.stride, 4, 'legs.stride', warn, 0.5, 256),
    lift: num(raw.lift, 2, 'legs.lift', warn, 0, 128),
    stepTime: num(raw.stepTime, 0.15, 'legs.stepTime', warn, 0.03, 2),
    bob: num(raw.bob, 1, 'legs.bob', warn, 0, 64),
    ground: oneOf(raw.ground, ['side', 'top'] as const, 'side', 'legs.ground', warn),
  }
  if (Array.isArray(raw.groups)) {
    const groups = feet.map((_, i) => (finite((raw.groups as unknown[])[i]) ? ((raw.groups as number[])[i]! >= 0.5 ? 1 : 0) : i % 2))
    if (groups.some((g, i) => g !== i % 2)) legs.groups = groups
  }
  if (typeof raw.body === 'string' && raw.body) {
    if (partNames.has(raw.body)) legs.body = raw.body
    else warn(`legs.body: there is no part "${raw.body}"`)
  }
  return legs
}

/** Reads one property value; null when it is not valid for the property. */
function propValue(prop: RigProp, v: unknown): RigKeyValue | null {
  switch (prop) {
    case 'variant':
      return typeof v === 'string' ? v : null
    case 'visible':
      return typeof v === 'boolean' ? v : null
    case 'tint':
      return typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : null
    case 'opacity':
      return finite(v) ? Math.min(1, Math.max(0, v)) : null
    case 'flash':
      return finite(v) ? Math.min(1, Math.max(0, v)) : null
    case 'smear':
      return finite(v) ? Math.min(360, Math.max(-360, v)) : null
    case 'squash':
      return finite(v) ? Math.min(0.9, Math.max(-0.9, v)) : null
    case 'bend':
      return finite(v) ? (v < 0 ? -1 : 1) : null
    case 'reach':
      return Array.isArray(v) && v.length === 2 && finite(v[0]) && finite(v[1]) ? [v[0], v[1]] : null
    default:
      return finite(v) ? v : null
  }
}

const PROP_ALIASES: Record<string, RigProp> = { rotation: 'rot', angle: 'rot', r: 'rot', scaleX: 'sx', scaleY: 'sy', alpha: 'opacity', image: 'variant', show: 'visible', z: 'order', ik: 'reach', target: 'reach', world: 'worldRot', absRot: 'worldRot', stretch: 'squash' }
function propName(key: string): RigProp | null {
  if ((RIG_PROPS as readonly string[]).includes(key)) return key as RigProp
  return PROP_ALIASES[key] ?? null
}

function readPartPose(raw: unknown, where: string, warn: Warn): RigPartPose | null {
  if (finite(raw)) return { rot: raw }
  if (!isObject(raw)) {
    warn(`${where}: expected a number (rotation) or an object of properties`)
    return null
  }
  const out: RigPartPose = {}
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'at' || key === 'pos' || key === 'offset') {
      const p = vec(value, undefined, `${where}.${key}`, warn)
      if (p) {
        out.x = p[0]
        out.y = p[1]
      }
      continue
    }
    if (key === 'scale') {
      if (finite(value)) out.sx = out.sy = value
      else {
        const s = vec(value, undefined, `${where}.scale`, warn)
        if (s) [out.sx, out.sy] = s
      }
      continue
    }
    const prop = propName(key)
    if (!prop) {
      warn(`${where}: unknown property "${key}" (use ${RIG_PROPS.join(', ')})`)
      continue
    }
    const v = propValue(prop, value)
    if (v === null) warn(`${where}.${key}: invalid value ${JSON.stringify(value)}`)
    else (out as Record<string, RigKeyValue>)[prop] = v
  }
  return out
}

function readKey(raw: unknown, prop: RigProp, where: string, warn: Warn): RigKey | null {
  let f: unknown
  let v: unknown
  let e: unknown
  if (Array.isArray(raw)) [f, v, e] = raw
  else if (isObject(raw)) {
    f = raw.f ?? raw.frame ?? raw.t
    v = raw.v ?? raw.value
    e = raw.ease
  } else {
    warn(`${where}: a key is [frame, value] or [frame, value, ease]`)
    return null
  }
  if (!finite(f) || f < 0) {
    warn(`${where}: key frame ${JSON.stringify(f)} must be a number >= 0`)
    return null
  }
  const value = propValue(prop, v)
  if (value === null) {
    warn(`${where}: invalid value ${JSON.stringify(v)} at frame ${f}`)
    return null
  }
  if (e === undefined || e === null) return [f, value]
  return [f, value, oneOf(e, RIG_EASES, 'linear', `${where} ease`, warn)]
}

function readAnimation(raw: unknown, name: string, warn: Warn): RigAnimation | null {
  const where = `animation "${name}"`
  if (!isObject(raw)) {
    warn(`${where}: not an object; skipped`)
    return null
  }
  const poses: RigPose[] = []
  if (Array.isArray(raw.poses)) {
    raw.poses.forEach((p, i) => {
      if (!isObject(p)) return warn(`${where}.poses[${i}]: not an object`)
      const f = p.f ?? p.frame ?? p.t
      if (!finite(f) || f < 0) return warn(`${where}.poses[${i}]: "f" (frame) must be a number >= 0`)
      const parts: Record<string, RigPartPose> = {}
      if (isObject(p.parts)) {
        for (const [part, value] of Object.entries(p.parts)) {
          const pose = readPartPose(value, `${where}.poses[${i}].${part}`, warn)
          if (pose) parts[part] = pose
        }
      }
      const pose: RigPose = { f, parts }
      if (p.ease !== undefined) pose.ease = oneOf(p.ease, RIG_EASES, 'smooth', `${where}.poses[${i}].ease`, warn)
      poses.push(pose)
    })
  } else if (raw.poses !== undefined) warn(`${where}.poses: expected a list`)
  const tracks: RigAnimation['tracks'] = {}
  if (isObject(raw.tracks)) {
    for (const [part, props] of Object.entries(raw.tracks)) {
      if (!isObject(props)) {
        warn(`${where}.tracks.${part}: expected { property: keys }`)
        continue
      }
      const out: Partial<Record<RigProp, RigKey[]>> = {}
      for (const [key, keys] of Object.entries(props)) {
        const prop = propName(key)
        if (!prop) {
          warn(`${where}.tracks.${part}: unknown property "${key}"`)
          continue
        }
        if (!Array.isArray(keys)) {
          warn(`${where}.tracks.${part}.${key}: expected a list of keys`)
          continue
        }
        const list = keys.map((k) => readKey(k, prop, `${where}.tracks.${part}.${key}`, warn)).filter((k): k is RigKey => k !== null)
        list.sort((a, b) => a[0] - b[0])
        if (list.length) out[prop] = list
      }
      if (Object.keys(out).length) tracks[part] = out
    }
  }
  const events: [number, string][] = []
  if (Array.isArray(raw.events)) {
    for (const e of raw.events) {
      const f = Array.isArray(e) ? e[0] : isObject(e) ? (e.f ?? e.frame) : undefined
      const n = Array.isArray(e) ? e[1] : isObject(e) ? e.name : undefined
      if (finite(f) && f >= 0 && typeof n === 'string' && n) events.push([Math.floor(f), n])
      else warn(`${where}.events: an event is [frame, "name"]`)
    }
    events.sort((a, b) => a[0] - b[0])
  }
  let lastKey = 0
  for (const pose of poses) lastKey = Math.max(lastKey, pose.f)
  for (const props of Object.values(tracks)) for (const keys of Object.values(props)) for (const k of keys!) lastKey = Math.max(lastKey, k[0])
  const loop = bool(raw.loop, true, `${where}.loop`, warn)
  const frames = Math.round(num(raw.frames ?? raw.length, Math.floor(lastKey) + 1, `${where}.frames`, warn, 1, 512))
  const out: RigAnimation = {
    fps: num(raw.fps, 10, `${where}.fps`, warn, 0.5, 60),
    frames,
    loop,
    ease: oneOf(raw.ease, RIG_EASES, 'smooth', `${where}.ease`, warn),
    poses: poses.sort((a, b) => a.f - b.f),
    tracks,
    events,
  }
  if (raw.speed !== undefined) out.speed = num(raw.speed, 0, `${where}.speed`, warn, 0, 100000)
  if (Array.isArray(raw.holds)) {
    const holds = raw.holds.map((h) => (finite(h) ? Math.max(1, Math.min(60, Math.round(h))) : 1))
    if (holds.some((h) => h !== 1)) out.holds = holds.slice(0, out.frames)
  }
  if (isObject(raw.over) && typeof raw.over.animation === 'string' && raw.over.animation) {
    out.over = { animation: raw.over.animation }
    if (Array.isArray(raw.over.parts)) out.over.parts = raw.over.parts.filter((n): n is string => typeof n === 'string')
  } else if (typeof raw.over === 'string' && raw.over) out.over = { animation: raw.over }
  return out
}

function readAnimations(raw: unknown, warn: Warn): Record<string, RigAnimation> {
  const out: Record<string, RigAnimation> = {}
  if (raw === undefined) return out
  if (!isObject(raw)) {
    warn('animations: expected { name: animation }')
    return out
  }
  for (const [name, value] of Object.entries(raw)) {
    const parts = splitAnimationName(name)
    if (!RIG_NAME_PATTERN.test(parts.name) || (name.includes('@') && !parts.view)) {
      warn(`animation name "${name}" must start with a letter and use letters, digits, _ or -; skipped`)
      continue
    }
    const anim = readAnimation(value, name, warn)
    if (anim) out[name] = anim
  }
  return out
}

function readUse(raw: unknown, warn: Warn): RigAnimationSetRef[] {
  if (raw === undefined) return []
  const list = Array.isArray(raw) ? raw : [raw]
  const out: RigAnimationSetRef[] = []
  for (const item of list) {
    if (typeof item === 'string' && item) out.push({ file: item, map: {}, offsetScale: 1 })
    else if (isObject(item) && typeof item.file === 'string' && item.file) {
      const map: Record<string, string> = {}
      if (isObject(item.map)) for (const [k, v] of Object.entries(item.map)) if (typeof v === 'string' && v) map[k] = v
      const ref: RigAnimationSetRef = { file: item.file, map, offsetScale: num(item.offsetScale, 1, `use "${item.file}".offsetScale`, warn, 0.05, 20) }
      if (Array.isArray(item.only)) ref.only = item.only.filter((n): n is string => typeof n === 'string')
      out.push(ref)
    } else warn('use: each entry is an animation set path or { "file", "map", "offsetScale" }')
  }
  return out
}

export type RigParseResult = { ok: true; rig: RigDoc; warnings: string[] } | { ok: false; error: string }

/** Reads a rig from parsed JSON. Only fails when it is not a rig at all. */
export function readRig(raw: unknown): RigParseResult {
  if (!isObject(raw)) return { ok: false, error: 'A layered character file must be a JSON object.' }
  if (raw.format !== undefined && !isFormat(raw.format, RIG_FORMAT)) return { ok: false, error: `"format" must be "${RIG_FORMAT}" (got ${JSON.stringify(raw.format)}).` }
  const warnings: string[] = []
  const warn: Warn = (m) => {
    if (warnings.length < 200) warnings.push(m)
  }
  const parts: RigPart[] = []
  const seen = new Set<string>()
  if (Array.isArray(raw.parts)) {
    raw.parts.forEach((p, i) => {
      const part = readPart(p, i, warn)
      if (!part) return
      if (seen.has(part.name)) return warn(`parts[${i}]: a part named "${part.name}" already exists; skipped`)
      seen.add(part.name)
      parts.push(part)
    })
  } else if (raw.parts !== undefined) warn('parts: expected a list')
  // Parents must exist and must not form a loop.
  for (const part of parts) {
    if (part.parent !== null && !seen.has(part.parent)) {
      warn(`part "${part.name}": parent "${part.parent}" does not exist; attached to the origin`)
      part.parent = null
    }
  }
  const byName = new Map(parts.map((p) => [p.name, p]))
  for (const part of parts) {
    const visited = new Set<string>([part.name])
    let parent = part.parent
    while (parent !== null) {
      if (visited.has(parent)) {
        warn(`part "${part.name}": its parents form a loop; attached to the origin`)
        part.parent = null
        break
      }
      visited.add(parent)
      parent = byName.get(parent)?.parent ?? null
    }
  }
  const size = vec(raw.size, [32, 32], 'size', warn)!.map((n) => Math.min(512, Math.max(1, Math.round(n)))) as Vec2
  const outlineRaw = isObject(raw.outline) ? raw.outline : typeof raw.outline === 'string' ? { mode: raw.outline } : {}
  const outline: RigOutline = {
    mode: oneOf(outlineRaw.mode, RIG_OUTLINES, 'none', 'outline.mode', warn),
    color: color(outlineRaw.color, 'outline.color', warn) ?? '#1c1626',
  }
  const inner = color(outlineRaw.inner, 'outline.inner', warn)
  if (inner) outline.inner = inner
  if (outlineRaw.corners === true) outline.corners = true
  const rig: RigDoc = {
    format: RIG_FORMAT,
    version: RIG_VERSION,
    name: typeof raw.name === 'string' ? raw.name : '',
    size,
    pixelsPerUnit: num(raw.pixelsPerUnit, 16, 'pixelsPerUnit', warn, 0.01, 10000),
    style: oneOf(raw.style, RIG_STYLES, 'pixel', 'style', warn),
    outline,
    normals: oneOf(raw.normals, RIG_NORMALS, 'parts', 'normals', warn),
    parts,
    animations: readAnimations(raw.animations, warn),
    use: readUse(raw.use, warn),
  }
  const origin = vec(raw.origin, undefined, 'origin', warn)
  if (origin) rig.origin = origin
  if (isObject(raw.views)) {
    const views: Partial<Record<RigView, { mirror?: RigView }>> = {}
    for (const [view, value] of Object.entries(raw.views)) {
      if (!(RIG_VIEWS as readonly string[]).includes(view)) {
        warn(`views: "${view}" is not a direction (use ${RIG_VIEWS.join(', ')})`)
        continue
      }
      const mirror = isObject(value) && typeof value.mirror === 'string' ? value.mirror : undefined
      if (mirror !== undefined && !(RIG_VIEWS as readonly string[]).includes(mirror)) warn(`views.${view}.mirror: "${mirror}" is not a direction`)
      views[view as RigView] = mirror && (RIG_VIEWS as readonly string[]).includes(mirror) && mirror !== view ? { mirror: mirror as RigView } : {}
    }
    for (const [view, v] of Object.entries(views)) {
      if (v.mirror && (!views[v.mirror] || views[v.mirror]!.mirror)) {
        warn(`views.${view}: it mirrors "${v.mirror}", which is not a drawn direction; drawn instead`)
        delete v.mirror
      }
    }
    if (Object.keys(views).length) rig.views = views
  }
  if (typeof raw.defaultView === 'string' && (RIG_VIEWS as readonly string[]).includes(raw.defaultView)) rig.defaultView = raw.defaultView as RigView
  const legs = readLegs(raw.legs, seen, warn)
  if (legs) rig.legs = legs
  const gear = readGear(raw.gear, warn)
  if (gear) rig.gear = gear
  return { ok: true, rig, warnings }
}

/** Parses `*.rig.json` text. Never throws. */
export function parseRig(text: string): RigParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` }
  }
  return readRig(raw)
}

export type RigAnimsParseResult = { ok: true; set: RigAnimsDoc; warnings: string[] } | { ok: false; error: string }

/** Parses `*.anims.json` text (a shared animation set). Never throws. */
export function parseRigAnims(text: string): RigAnimsParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` }
  }
  return readRigAnims(raw)
}

export function readRigAnims(raw: unknown): RigAnimsParseResult {
  if (!isObject(raw)) return { ok: false, error: 'An animation set file must be a JSON object.' }
  if (raw.format !== undefined && !isFormat(raw.format, RIG_ANIMS_FORMAT)) return { ok: false, error: `"format" must be "${RIG_ANIMS_FORMAT}" (got ${JSON.stringify(raw.format)}).` }
  const warnings: string[] = []
  const warn: Warn = (m) => {
    if (warnings.length < 200) warnings.push(m)
  }
  const parts: Record<string, { parent: string | null }> = {}
  if (isObject(raw.parts)) {
    for (const [name, value] of Object.entries(raw.parts)) parts[name] = { parent: isObject(value) && typeof value.parent === 'string' ? value.parent : null }
  }
  return {
    ok: true,
    warnings,
    set: {
      format: RIG_ANIMS_FORMAT,
      version: RIG_VERSION,
      name: typeof raw.name === 'string' ? raw.name : '',
      description: typeof raw.description === 'string' ? raw.description : '',
      parts,
      animations: readAnimations(raw.animations, warn),
    },
  }
}

// --- writing --------------------------------------------------------------------------

/** JSON with short lists (vectors, keys, key lists) on one line: compact and diff-friendly. */
export function stringifyCompact(value: unknown): string {
  const oneLine = (v: unknown) => JSON.stringify(v)
  const render = (v: unknown, indent: string): string => {
    if (Array.isArray(v)) {
      if (v.length === 0) return '[]'
      const flat = oneLine(v)
      const simple = v.every((item) => item === null || typeof item !== 'object' || (Array.isArray(item) && item.every((x) => x === null || typeof x !== 'object')))
      if (simple && flat.length + indent.length <= 110) return flat.replace(/,(?=[^\s])/g, ', ')
      const inner = indent + '  '
      return `[\n${v.map((item) => inner + render(item, inner)).join(',\n')}\n${indent}]`
    }
    if (v !== null && typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>).filter(([, item]) => item !== undefined)
      if (entries.length === 0) return '{}'
      const flat = oneLine(Object.fromEntries(entries))
      // Small objects of plain values (a part's pose) stay on one line.
      if (entries.every(([, item]) => item === null || typeof item !== 'object') && flat.length + indent.length <= 100) return flat.replace(/,"/g, ', "').replace(/":/g, '": ')
      const inner = indent + '  '
      return `{\n${entries.map(([key, item]) => `${inner}${JSON.stringify(key)}: ${render(item, inner)}`).join(',\n')}\n${indent}}`
    }
    return JSON.stringify(v)
  }
  return render(value, '') + '\n'
}

function compactPart(part: RigPart): Record<string, unknown> {
  return {
    name: part.name,
    parent: part.parent,
    image: part.image,
    pivot: part.pivot,
    at: part.at,
    rotation: part.rotation || undefined,
    scale: part.scale[0] === 1 && part.scale[1] === 1 ? undefined : part.scale,
    order: part.order,
    variants: Object.keys(part.variants).length ? part.variants : undefined,
    variant: part.variant,
    normalMap: part.normalMap,
    points: Object.keys(part.points).length ? part.points : undefined,
    visible: part.visible ? undefined : false,
    outline: part.outline ? undefined : false,
    tint: part.tint,
    views: part.views,
    spring: part.spring,
    chain: part.chain,
    flex: part.flex,
    filled: part.filled?.length ? part.filled : undefined,
  }
}

function compactAnimation(anim: RigAnimation): Record<string, unknown> {
  return {
    fps: anim.fps,
    frames: anim.frames,
    loop: anim.loop,
    ease: anim.ease === 'smooth' ? undefined : anim.ease,
    poses: anim.poses.length ? anim.poses : undefined,
    tracks: Object.keys(anim.tracks).length ? anim.tracks : undefined,
    events: anim.events.length ? anim.events : undefined,
    speed: anim.speed,
    holds: anim.holds,
    over: anim.over,
  }
}

/** Canonical file text of a rig. */
export function serializeRig(rig: RigDoc): string {
  return stringifyCompact({
    format: RIG_FORMAT,
    version: RIG_VERSION,
    name: rig.name || undefined,
    size: rig.size,
    origin: rig.origin,
    pixelsPerUnit: rig.pixelsPerUnit,
    style: rig.style,
    outline: rig.outline.mode === 'none' ? undefined : rig.outline,
    normals: rig.normals === 'parts' ? undefined : rig.normals,
    views: rig.views,
    defaultView: rig.defaultView,
    legs: rig.legs,
    gear: writeGear(rig.gear),
    use: rig.use.length
      ? rig.use.map((u) => (Object.keys(u.map).length || u.offsetScale !== 1 || u.only ? { file: u.file, map: Object.keys(u.map).length ? u.map : undefined, offsetScale: u.offsetScale === 1 ? undefined : u.offsetScale, only: u.only } : u.file))
      : undefined,
    parts: rig.parts.map(compactPart),
    animations: Object.fromEntries(Object.entries(rig.animations).map(([name, anim]) => [name, compactAnimation(anim)])),
  })
}

export function serializeRigAnims(set: RigAnimsDoc): string {
  return stringifyCompact({
    format: RIG_ANIMS_FORMAT,
    version: RIG_VERSION,
    name: set.name || undefined,
    description: set.description || undefined,
    parts: Object.keys(set.parts).length ? set.parts : undefined,
    animations: Object.fromEntries(Object.entries(set.animations).map(([name, anim]) => [name, compactAnimation(anim)])),
  })
}

/** A new, empty rig. */
export function createRig(options: { name?: string; size?: Vec2; pixelsPerUnit?: number; style?: RigStyle } = {}): RigDoc {
  const parsed = readRig({ name: options.name ?? '', size: options.size, pixelsPerUnit: options.pixelsPerUnit, style: options.style })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.rig
}

/** A default animation (8 frames at 10 fps, looping, smooth). */
export function createAnimation(partial: Partial<RigAnimation> = {}): RigAnimation {
  return { fps: 10, frames: 8, loop: true, ease: 'smooth', poses: [], tracks: {}, events: [], ...partial }
}

// --- helpers -----------------------------------------------------------------------------

export function isRigPath(path: string): boolean {
  return path.toLowerCase().endsWith(RIG_FILE_SUFFIX)
}

export function isRigAnimsPath(path: string): boolean {
  return path.toLowerCase().endsWith(RIG_ANIMS_SUFFIX)
}

/** The frame point of a rig that sits on the entity's position. */
export function rigOrigin(rig: Pick<RigDoc, 'size' | 'origin'>): Vec2 {
  return rig.origin ?? [rig.size[0] / 2, rig.size[1]]
}

/** Image path of a source ('' for none). */
export function sourcePath(source: RigSource | undefined): string {
  if (!source) return ''
  if (typeof source === 'string') return source
  return 'sheet' in source ? source.sheet : source.image
}

/** Stable text key of a source's pixels, for caches (its pivot does not change them). */
export function sourceKey(source: RigSource | undefined): string {
  if (!source) return ''
  if (typeof source === 'string') return source
  const { pivot: _pivot, ...pixels } = source
  return JSON.stringify(pixels)
}

/** Every source a rig uses (images, variants, normal maps). */
export function rigSources(rig: Pick<RigDoc, 'parts'>): RigSource[] {
  const out = new Map<string, RigSource>()
  for (const part of rig.parts) {
    const viewSources = Object.values(part.views ?? {}).flatMap((v) => [v.image, ...Object.values(v.variants ?? {})])
    const chainSources = part.chain ? [...(part.chain.images ?? []), part.chain.tip] : []
    for (const s of [part.image, part.normalMap, ...Object.values(part.variants), ...viewSources, ...chainSources]) if (s && sourcePath(s)) out.set(sourceKey(s), s)
  }
  return [...out.values()]
}

/** Zod schema of a pose part, for tool inputs. */
export const RigPartPoseSchema = z.strictObject({
  x: z.number().optional(),
  y: z.number().optional(),
  rot: z.number().optional(),
  sx: z.number().optional(),
  sy: z.number().optional(),
  squash: z.number().min(-0.9).max(0.9).optional(),
  worldRot: z.number().optional(),
  reach: z.tuple([z.number(), z.number()]).optional(),
  bend: z.union([z.literal(1), z.literal(-1)]).optional(),
  variant: z.string().optional(),
  visible: z.boolean().optional(),
  order: z.number().optional(),
  tint: z.string().regex(HEX).optional(),
  opacity: z.number().min(0).max(1).optional(),
  flash: z.number().min(0).max(1).optional(),
  smear: z.number().min(-360).max(360).optional(),
})
