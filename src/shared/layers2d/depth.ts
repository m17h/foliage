/**
 * Painted 2D depth: how far and near layers of a 2D scene soften (blur) and
 * fade into the air (haze), the way painted games show distance. Far
 * mountains go pale and bluish, a foreground branch across the view is out
 * of focus, the world the player stands in stays sharp.
 *
 * Two optional layer fields (spread into the layer schema in ./format.ts):
 *   - `blur`: how far the layer's picture is spread, in world units at the
 *     screen, so it looks the same at any window size. Pixel-art scenes (a
 *     pixel-perfect camera) never blur unless the layer opts in with
 *     `blurPixelArt`, so pixel art stays crisp.
 *   - `haze`: { color, amount }: pulls the layer toward a color (the air).
 *     Fine for pixel art too (it recolors, it never softens).
 *
 * "Add depth" (`addDepth`) sets both for every layer from its parallax in
 * one go: farther = more haze and a little blur, nearer than the sharp
 * layer = more blur. The values it writes stay editable per layer.
 *
 * Pure (no three.js); the compositor draws it (runtime/render/layers2d/depth.ts).
 */
import { z } from 'zod'
import type { Layer2D } from './format'
import type { SceneDoc } from '../scene'

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')

export const HazeSchema = z.object({
  /** The air's color: far layers are pulled toward it (usually the sky near the horizon). */
  color: HexColor.default('#a9bcd6'),
  /** 0 the layer as drawn, 1 only the color (keeping the layer's shape). */
  amount: z.number().min(0).max(1).default(0.4),
})
export type Haze = z.infer<typeof HazeSchema>

/** Layer fields of painted depth (all optional: existing scenes are unchanged). */
export const LayerDepthShape = {
  /** Softens the layer's picture: how far it spreads, world units at the screen (0 or absent: sharp). */
  blur: z.number().min(0).max(1000).optional(),
  /** Pixel-art scenes keep layers crisp and ignore `blur`; true blurs this layer anyway. */
  blurPixelArt: z.boolean().optional(),
  /** Pulls the layer toward a color, like distant things fading into the air. */
  haze: HazeSchema.optional(),
}

type DepthFields = Pick<Layer2D, 'blur' | 'blurPixelArt' | 'haze'>

/** Whether a layer's blur is drawn: some blur, and the scene is not pixel art (or the layer opts in). */
export function blurShown(layer: DepthFields, pixelArt: boolean): boolean {
  return (layer.blur ?? 0) > 0 && (!pixelArt || layer.blurPixelArt === true)
}

/** Whether a layer has haze that changes it. */
export function hazeShown(layer: DepthFields): boolean {
  return !!layer.haze && layer.haze.amount > 0
}

/** Whether a layer has depth effects drawn (blur shown or haze). */
export function depthShown(layer: DepthFields, pixelArt: boolean): boolean {
  return blurShown(layer, pixelArt) || hazeShown(layer)
}

// --- the scene's view -------------------------------------------------------------

type Doc = Pick<SceneDoc, 'mode' | 'entities' | 'environment'> & { layers?: Layer2D[] }

/** The scene camera's component (the first enabled camera), or undefined. */
function sceneCamera(doc: Pick<Doc, 'entities'>) {
  return doc.entities.find((e) => e.enabled !== false && e.components.camera)
}

/** The scene is pixel art: its camera is orthographic and pixel-perfect. */
export function isPixelArtScene(doc: Pick<Doc, 'entities'>): boolean {
  const camera = sceneCamera(doc)?.components.camera
  return camera?.projection === 'orthographic' && camera.pixelPerfect
}

/**
 * Height of the world the scene camera shows, in world units (at z = 0 for
 * a perspective camera). Blur is measured against it, so "Add depth" gives
 * the same look in a game drawn at 16 pixels per unit or 100.
 */
export function sceneViewHeight(doc: Pick<Doc, 'entities'>): number {
  const entity = sceneCamera(doc)
  const camera = entity?.components.camera
  if (!camera) return 10
  if (camera.projection === 'orthographic') return Math.max(0.01, camera.orthoSize * 2)
  const distance = Math.abs(entity!.transform.position[2]) || 10
  return Math.max(0.01, 2 * Math.tan(((camera.fov * Math.PI) / 180) / 2) * distance)
}

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/

function hexRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const n = Number.parseInt(h, 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

const rgbHex = (c: readonly number[]) => '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')

/**
 * A good air color for a scene: what its sky looks like near the horizon. The background, then each
 * sky fill in front of it as it mixes: a gradient's last color or a flat color, covering (normal) or
 * glowing over it (screen, add: a sky glow layer lightens the sky, it does not replace it).
 */
export function suggestedHazeColor(doc: Doc): string {
  const bg = doc.environment?.background
  let sky: [number, number, number] = hexRgb(typeof bg === 'string' && HEX.test(bg) ? bg : '#a9bcd6')
  for (const layer of doc.layers ?? []) {
    const fill = layer.fill
    if (!fill || !layer.visible || (fill.kind !== 'gradient' && fill.kind !== 'color')) continue
    const hex = fill.kind === 'gradient' && fill.colors?.length ? fill.colors[fill.colors.length - 1]! : fill.color
    if (!HEX.test(hex)) continue
    const c = hexRgb(hex)
    const k = Math.min(1, Math.max(0, layer.opacity ?? 1))
    if (layer.mix === 'normal') sky = [0, 1, 2].map((i) => sky[i]! + (c[i]! - sky[i]!) * k) as [number, number, number]
    else if (layer.mix === 'screen') sky = [0, 1, 2].map((i) => 1 - (1 - sky[i]!) * (1 - c[i]! * k)) as [number, number, number]
    else if (layer.mix === 'add') sky = [0, 1, 2].map((i) => sky[i]! + c[i]! * k) as [number, number, number]
  }
  return rgbHex(sky)
}

/**
 * How much "Add depth" hazes by default: less in a dark scene (a night sky, a cave), where far layers
 * fading into a dark air soon read as gone, more in a bright one.
 */
export function defaultHazeFor(airColor: string): number {
  const [r, g, b] = hexRgb(HEX.test(airColor) ? airColor : '#a9bcd6')
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const t = Math.min(1, Math.max(0, (light - 0.15) / 0.35))
  return Math.round((0.25 + 0.25 * t * t * (3 - 2 * t)) * 100) / 100
}

// --- "Add depth" ------------------------------------------------------------------

export interface DepthOptions {
  /** How much far layers fade into the air (0..1; the farthest layer gets about this much). */
  haze: number
  /** How much far and near layers soften (0..1). Ignored in pixel-art scenes. */
  blur: number
  /** The air's color. */
  color: string
  /** Parallax of the layer that stays sharp (1: the world). */
  focus: number
}

/** Blur of the farthest layer at full strength, as a share of the view's height. */
export const FAR_BLUR = 0.012
/** Blur of the nearest layer at full strength, as a share of the view's height. */
export const NEAR_BLUR = 0.04

export function defaultDepthOptions(doc: Doc): DepthOptions {
  const color = suggestedHazeColor(doc)
  return { haze: defaultHazeFor(color), blur: 0.5, color, focus: 1 }
}

/**
 * Whether "Add depth" changes a layer: one with objects or images (not a
 * generated fill: sky, wash, mist and vignette keep their own look), mixed
 * normally, and not fixed to the screen.
 */
export function takesDepth(layer: Layer2D): boolean {
  return !layer.fill && layer.mix === 'normal' && layer.parallax[0] > 0.02
}

const round = (v: number, digits = 3) => {
  const k = 10 ** digits
  return Math.round(v * k) / k
}

/**
 * Depth for one layer from its parallax: how far it is from the sharp
 * layer, far (0..1, at parallax 0) or near (0..1, at parallax focus + 1).
 */
export function depthOf(parallax: number, focus: number): { far: number; near: number } {
  const f = Math.max(0.05, focus)
  if (parallax < f) return { far: Math.min(1, (f - parallax) / f), near: 0 }
  return { far: 0, near: Math.min(1, Math.max(0, parallax - f)) }
}

/** The blur and haze "Add depth" gives a layer (undefined fields: none). */
export function layerDepth(layer: Layer2D, options: DepthOptions, viewHeight: number, pixelArt: boolean): DepthFields {
  const { far, near } = depthOf(layer.parallax[0], options.focus)
  const out: DepthFields = { blurPixelArt: layer.blurPixelArt }
  const amount = round(Math.min(1, Math.max(0, options.haze)) * far, 2)
  if (amount > 0.005) out.haze = { color: options.color, amount }
  // Far layers soften gently (most depth comes from the haze); near ones much more (out of focus).
  const share = far * FAR_BLUR + near * NEAR_BLUR
  const blur = pixelArt && !layer.blurPixelArt ? 0 : round(Math.min(1, Math.max(0, options.blur)) * share * viewHeight, 4)
  if (blur > 0) out.blur = blur
  else if (pixelArt && layer.blur) out.blur = layer.blur // kept as it was (not drawn in pixel art anyway)
  return out
}

/**
 * Sets blur and haze of every layer that takes depth (see `takesDepth`) from
 * its parallax: the layer at `focus` is sharp and clear, farther layers fade
 * into the air and soften a little, nearer ones soften more. Replaces earlier
 * depth on those layers; other layers are untouched. Pixel-art scenes get
 * haze only. Returns the scene and how many layers changed.
 */
export function addDepth<T extends Doc>(doc: T, options: DepthOptions): { doc: T; changed: number } {
  if (doc.mode !== '2d' || !doc.layers) return { doc, changed: 0 }
  const height = sceneViewHeight(doc)
  const pixelArt = isPixelArtScene(doc)
  let changed = 0
  const layers = doc.layers.map((layer) => {
    if (!takesDepth(layer)) return layer
    const depth = layerDepth(layer, options, height, pixelArt)
    const next: Layer2D = { ...layer }
    delete next.blur
    delete next.haze
    delete next.blurPixelArt
    if (depth.blur !== undefined) next.blur = depth.blur
    if (depth.haze) next.haze = depth.haze
    if (depth.blurPixelArt !== undefined) next.blurPixelArt = depth.blurPixelArt
    if (JSON.stringify(next) !== JSON.stringify(layer)) changed++
    return next
  })
  return changed ? { doc: { ...doc, layers }, changed } : { doc, changed: 0 }
}

/** Takes blur and haze off every layer (one step in the editor). */
export function removeDepth<T extends Doc>(doc: T): { doc: T; changed: number } {
  if (!doc.layers) return { doc, changed: 0 }
  let changed = 0
  const layers = doc.layers.map((layer) => {
    if (layer.blur === undefined && layer.haze === undefined) return layer
    changed++
    const next = { ...layer }
    delete next.blur
    delete next.haze
    return next
  })
  return changed ? { doc: { ...doc, layers }, changed } : { doc, changed: 0 }
}

/** Largest blur the Layers panel's slider offers: a share of the view's height (world units). */
export function blurSliderMax(viewHeight: number): number {
  const raw = viewHeight * 0.05
  // A round number: 1, 2 or 5 times a power of ten.
  const p = 10 ** Math.floor(Math.log10(raw))
  const m = raw / p
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p
}
