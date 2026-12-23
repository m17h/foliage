/**
 * Layers of a 2D scene: the file format.
 *
 * A 2D scene may list `layers` (back to front). Every object belongs to one
 * (`entity.layer`, else its parent's, else the layer with id "world", else
 * the first); draw order inside a layer works as before (Z, then `order`).
 * A layer can move with the camera at its own rate (parallax), drift,
 * repeat forever, be lit by the scene's lights, mix with what is below it in
 * several ways, and carry a generated fill (a color or gradient wash, mist,
 * clouds, a vignette, light shafts) that needs no image.
 *
 * Scenes without `layers` keep the drawing path they always had (one
 * implicit layer, the same pixels). The first change made through layers
 * writes them out.
 *
 * Sprites gain per-sprite layering (mix, shadow, outline, color overlay,
 * gradient map, stacked images, glow); lights gain 2D fields (softness,
 * flicker); the environment gains `screen` (2D screen effects) and
 * `light2d` (how 2D light falls). All optional: see the spreads at the end.
 */
import { z } from 'zod'
import { LayerDepthShape } from './depth'
import { Light2DShadowShape, LightShadowShape, SpriteOccluderShape, SpriteShadowModeShape } from './shadows'

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')
const Vec2 = z.tuple([z.number(), z.number()])
export type Vec2 = [number, number]

// --- mixing -------------------------------------------------------------------

/**
 * How a layer mixes with what is below it ("blend modes"). Computed on
 * display colors, like drawing apps do.
 */
export const MIX_MODES = [
  'normal',
  'multiply',
  'darken',
  'colorBurn',
  'screen',
  'lighten',
  'add',
  'colorDodge',
  'overlay',
  'softLight',
  'hardLight',
  'difference',
  'subtract',
  'hue',
  'saturation',
  'color',
  'luminosity',
] as const
export type MixMode = (typeof MIX_MODES)[number]

/** Label, the short letter shown in the Layers panel, and one plain line about it. */
export const MIX_INFO: Record<MixMode, { label: string; letter: string; line: string; group: number }> = {
  normal: { label: 'Normal', letter: 'N', line: 'Covers what is below', group: 0 },
  multiply: { label: 'Multiply', letter: 'M', line: 'Darkens: tints and shadows', group: 1 },
  darken: { label: 'Darken', letter: 'Da', line: 'Keeps the darker color', group: 1 },
  colorBurn: { label: 'Color burn', letter: 'Cb', line: 'Deep, saturated darkening', group: 1 },
  screen: { label: 'Screen', letter: 'S', line: 'Lightens: haze and soft light', group: 2 },
  lighten: { label: 'Lighten', letter: 'Li', line: 'Keeps the lighter color', group: 2 },
  add: { label: 'Add', letter: 'A', line: 'Glows: light, fire, magic', group: 2 },
  colorDodge: { label: 'Color dodge', letter: 'Cd', line: 'Bright, burning glow', group: 2 },
  overlay: { label: 'Overlay', letter: 'O', line: 'More contrast, keeps the light and dark', group: 3 },
  softLight: { label: 'Soft light', letter: 'Sl', line: 'A gentle overlay', group: 3 },
  hardLight: { label: 'Hard light', letter: 'Hl', line: 'A strong overlay', group: 3 },
  difference: { label: 'Difference', letter: 'Di', line: 'Inverts where it is bright', group: 4 },
  subtract: { label: 'Subtract', letter: 'Su', line: 'Takes its color away', group: 4 },
  hue: { label: 'Hue', letter: 'H', line: 'Its hue on what is below', group: 5 },
  saturation: { label: 'Saturation', letter: 'Sa', line: 'Its colorfulness on what is below', group: 5 },
  color: { label: 'Color', letter: 'C', line: 'Its hue and colorfulness: recolors', group: 5 },
  luminosity: { label: 'Luminosity', letter: 'L', line: 'Its brightness on what is below', group: 5 },
}

/** Index of a mode in the compositing shader. */
export function mixIndex(mode: MixMode): number {
  const i = MIX_MODES.indexOf(mode)
  return i < 0 ? 0 : i
}

/** How a single sprite mixes with what is drawn before it in its layer (the GPU does these directly). */
export const SPRITE_MIX_MODES = ['normal', 'add', 'multiply', 'screen'] as const
export type SpriteMixMode = (typeof SPRITE_MIX_MODES)[number]

// --- fills --------------------------------------------------------------------

export const FILL_KINDS = ['color', 'gradient', 'mist', 'clouds', 'vignette', 'shafts'] as const
export type FillKind = (typeof FILL_KINDS)[number]

/**
 * A generated fill: what a layer shows without any image. It is drawn before
 * the layer's own objects. `color` and `gradient` cover the screen (a wash:
 * sky, dusk tint, darkness); `mist`, `clouds` and `shafts` live in the
 * layer's world (they move with its depth and drift); `vignette` darkens the
 * screen's edges. Generated fills are drawn in art pixels when the scene is
 * pixel art (`pixelate`), so they match the art.
 */
export const FillSchema = z.object({
  kind: z.enum(FILL_KINDS).default('color'),
  /** Main color (color, mist, clouds, vignette, shafts). */
  color: HexColor.default('#ffffff'),
  /** Gradient: colors from top to bottom (2 to 5). */
  colors: z.array(HexColor).min(2).max(5).optional(),
  /** Gradient and shafts: direction in degrees (0 = top to bottom; shafts lean by it). */
  angle: z.number().min(-180).max(180).default(0),
  /** How much there is: mist and cloud cover, shaft strength, vignette size (0..1). */
  amount: z.number().min(0).max(1).default(0.5),
  /** Size of the features in world units (mist and cloud puffs, shaft width). */
  scale: z.number().min(0.1).max(1000).default(6),
  /** Mist, clouds and shafts: height (world Y) of the band's middle. */
  height: z.number().min(-100000).max(100000).default(0),
  /** Mist, clouds and shafts: how tall the band is, in world units (0 = everywhere). */
  thickness: z.number().min(0).max(100000).default(6),
  /** How fast it churns (mist, clouds, shafts sway); the layer's drift moves it along. */
  speed: z.number().min(0).max(10).default(1),
  /** Softness of edges (mist, clouds, shafts, vignette): 0 crisp, 1 very soft. */
  softness: z.number().min(0).max(1).default(0.5),
  /** Draw it in the scene's art pixels (pixel art scenes; off: smooth). */
  pixelate: z.boolean().default(true),
  /** Changes the random pattern. */
  seed: z.number().int().min(0).max(100000).default(1),
})
export type Fill = z.infer<typeof FillSchema>

export const REPEAT_MODES = ['none', 'x', 'y', 'both'] as const
export type RepeatMode = (typeof REPEAT_MODES)[number]

// --- layers -------------------------------------------------------------------

export const LAYER_ID = /^[a-z0-9][a-z0-9_-]{0,59}$/

/** One layer of a 2D scene. */
export const Layer2DSchema = z.object({
  /** Stable id objects refer to (`entity.layer`): lowercase letters, digits, - and _. */
  id: z.string().regex(LAYER_ID, 'Layer ids use lowercase letters, digits, "-" and "_" (like "far-hills")'),
  name: z.string().min(1).max(60).default('Layer'),
  /** Hidden layers are not drawn (in the editor or the game). */
  visible: z.boolean().default(true),
  /** Locked layers cannot be picked or moved in the viewport. */
  locked: z.boolean().default(false),
  /**
   * Who locked it: `engine` for layers the engine made and locked so they aren't
   * picked by accident (generated backdrops; they don't protect against edits),
   * `user` for the user's lock (protects it from the AI). Omitted: the user's,
   * except the generated backdrop layers of projects saved before this field.
   */
  lockedBy: z.enum(['engine', 'user']).optional(),
  opacity: z.number().min(0).max(1).default(1),
  /** Color multiplied with everything in the layer; white leaves it unchanged. */
  tint: HexColor.default('#ffffff'),
  mix: z.enum(MIX_MODES).default('normal'),
  /**
   * How much the layer moves with the camera, per axis: 1 like the world, 0
   * fixed to the screen (very far), between 0 and 1 far (moves slower), above
   * 1 near (moves faster: foreground). Measured from where the scene's
   * camera starts.
   */
  parallax: Vec2.default([1, 1]),
  /** Moves on its own while the game plays, world units per second (clouds, mist). */
  drift: Vec2.default([0, 0]),
  /** Shifts the whole layer (world units); game code moves layers with this. */
  offset: Vec2.default([0, 0]),
  /** Repeats the layer's contents forever along x, y or both (backgrounds). */
  repeat: z.enum(REPEAT_MODES).default('none'),
  /** Repeat spacing in world units per axis; omitted: the size of the layer's contents. */
  repeatSize: Vec2.optional(),
  /** Lit by the scene's lights and fill light (2D light); off shows the art as drawn. */
  light: z.boolean().default(false),
  /** A generated fill drawn before the layer's objects. */
  fill: FillSchema.optional(),
  /** Painted depth: `blur`, `blurPixelArt`, `haze` (./depth.ts). */
  ...LayerDepthShape,
})
export type Layer2D = z.infer<typeof Layer2DSchema>

export const LayersSchema = z.array(Layer2DSchema).max(200)

/** Objects without a layer of their own are in this layer when the scene has it, else in the first. */
export const DEFAULT_LAYER_ID = 'world'

export const defaultLayer = (fields: Partial<Layer2D> & { id: string }): Layer2D => Layer2DSchema.parse(fields)

/** Layers of a new 2D scene. */
export function defaultLayers(): Layer2D[] {
  return [
    defaultLayer({ id: 'background', name: 'Background', parallax: [0.5, 0.5] }),
    defaultLayer({ id: 'world', name: 'World' }),
    defaultLayer({ id: 'foreground', name: 'Foreground', parallax: [1.3, 1.3] }),
  ]
}

/** The one layer an old scene (without `layers`) is drawn as. */
export function implicitLayers(): Layer2D[] {
  return [defaultLayer({ id: DEFAULT_LAYER_ID, name: 'World' })]
}

// --- depth (parallax by feel) -----------------------------------------------------

/**
 * The Layers panel's "Depth" (-1 far ... 0 with the world ... 1 near) and
 * the parallax factor it stands for. Far goes to 0 (fixed to the screen),
 * near to 2 (moves twice as fast as the world).
 */
export function depthToParallax(depth: number): number {
  const d = Math.max(-1, Math.min(1, depth))
  return Math.round((1 + d) * 1000) / 1000
}

export function parallaxToDepth(parallax: number): number {
  return Math.max(-1, Math.min(1, parallax - 1))
}

/** Plain words for a depth. */
export function depthLabel(parallax: number): string {
  if (parallax <= 0.02) return 'On the screen'
  if (parallax < 0.35) return 'Very far'
  if (parallax < 0.8) return 'Far'
  if (parallax < 0.97) return 'A little far'
  if (parallax <= 1.03) return 'With the world'
  if (parallax <= 1.4) return 'Near'
  return 'Very near'
}

// --- per-sprite layering ----------------------------------------------------------

export const SpriteShadowSchema = z.object({
  color: HexColor.default('#000000'),
  opacity: z.number().min(0).max(1).default(0.45),
  /** Where it falls, in art pixels (x right, y up). */
  offset: Vec2.default([2, -2]),
  /** Softness in art pixels (0 = a crisp pixel shadow). */
  blur: z.number().min(0).max(16).default(2),
  // Shadows that lean away from lights (shadows.ts).
  ...SpriteShadowModeShape,
})
export type SpriteShadow = z.infer<typeof SpriteShadowSchema>

export const SpriteOutlineSchema = z.object({
  color: HexColor.default('#000000'),
  /** Width in art pixels. */
  width: z.number().int().min(1).max(4).default(1),
  opacity: z.number().min(0).max(1).default(1),
})
export type SpriteOutline = z.infer<typeof SpriteOutlineSchema>

export const SpriteOverlaySchema = z.object({
  color: HexColor.default('#ffffff'),
  /** 0 the art as drawn, 1 the color only (a hit flash, a silhouette). */
  amount: z.number().min(0).max(1).default(1),
})

export const GradientMapSchema = z.object({
  /** Colors from dark to light (2 to 5): the art's brightness picks a color. */
  colors: z.array(HexColor).min(2).max(5),
  amount: z.number().min(0).max(1).default(1),
})
export type GradientMap = z.infer<typeof GradientMapSchema>

/** An extra image drawn with the sprite (a shadow blob, a glow, a second part), without another object. */
export const StackImageSchema = z.object({
  image: z.string().min(1),
  /** Drawn before the sprite (true) or after it. */
  behind: z.boolean().default(false),
  /** World units from the sprite's origin. */
  offset: Vec2.default([0, 0]),
  scale: Vec2.default([1, 1]),
  color: HexColor.default('#ffffff'),
  opacity: z.number().min(0).max(1).default(1),
  mix: z.enum(SPRITE_MIX_MODES).default('normal'),
  /** Animation of its own sheet; empty: shows the sprite's frame when the sheets have as many frames, else frame 0. */
  animation: z.string().default(''),
  /** Glows (not darkened by 2D light). */
  glow: z.boolean().default(false),
})
export type StackImage = z.infer<typeof StackImageSchema>

export const SpriteGlowSchema = z.object({
  /** Light it gives off around itself (lights what is near in lit layers; 0 none). */
  light: z.number().min(0).max(10).default(1),
  /** How far the light reaches past the sprite, world units. */
  radius: z.number().min(0).max(1000).default(3),
  /** Color of the light; "auto" is the art's own color. */
  color: z.union([z.literal('auto'), HexColor]).default('auto'),
  /** Soft halo around the art (needs the Look's bloom; 0 none). */
  halo: z.number().min(0).max(4).default(1),
})
export type SpriteGlow = z.infer<typeof SpriteGlowSchema>

export const SPRITE_LIGHT_MODES = ['auto', 'none'] as const
export const NORMAL_MODES = ['auto', 'art', 'flat'] as const
export type NormalMode = (typeof NORMAL_MODES)[number]

/** Fields added to the sprite component (all optional). */
export const SpriteLayeringShape = {
  /** How the sprite mixes with what is drawn before it in its layer. */
  mix: z.enum(SPRITE_MIX_MODES).optional(),
  /** A shadow under the sprite, the shape of its art. */
  shadow: SpriteShadowSchema.optional(),
  /** An outline around the art. */
  outline: SpriteOutlineSchema.optional(),
  /** A flat color over the art. */
  overlay: SpriteOverlaySchema.optional(),
  /** Recolors the art by brightness. */
  gradientMap: GradientMapSchema.optional(),
  /** More images drawn with this one. */
  stack: z.array(StackImageSchema).max(64).optional(),
  /** Gives off light and a halo; not darkened by 2D light itself. */
  glow: SpriteGlowSchema.optional(),
  /** `none`: 2D light does not change this sprite (it shows as drawn in a lit layer). */
  light: z.enum(SPRITE_LIGHT_MODES).optional(),
  /**
   * Shape of the art for 2D light: `auto` uses the sheet's normal map, else
   * one made from pixel art automatically; `art` always makes one from the
   * art; `flat` lights it evenly.
   */
  normals: z.enum(NORMAL_MODES).optional(),
  // Blocks 2D light (shadows.ts).
  ...SpriteOccluderShape,
}

/** Fields added to the light component for 2D light (all optional). */
export const Light2DShape = {
  /** 2D light: 0 a wide, even pool; 1 a small bright core with a soft glow reaching to its range. */
  softness: z.number().min(0).max(1).optional(),
  /** 2D light: flickers like a flame (0 steady, 1 strongly). */
  flicker: z.number().min(0).max(1).optional(),
  // Casts shadows in 2D (shadows.ts).
  ...LightShadowShape,
}

// --- environment ------------------------------------------------------------------

/** Retro screen effects (2D scenes with layers). All 0 / off by default. */
export const ScreenSchema = z.object({
  /** Dark lines like an old screen. */
  scanlines: z.number().min(0).max(1).default(0),
  /** Colors split at the edges. */
  aberration: z.number().min(0).max(1).default(0),
  /** Film grain. */
  grain: z.number().min(0).max(1).default(0),
  /** Bends the picture like a tube screen (resamples the picture). */
  curvature: z.number().min(0).max(1).default(0),
  /** Fewer colors per channel (0 off, else 2-32 levels), dithered in art pixels. */
  colors: z.number().int().min(0).max(32).default(0),
})
export type Screen = z.infer<typeof ScreenSchema>

/** How 2D light falls (2D scenes with layers). */
export const Light2DSettingsSchema = z.object({
  /** Light changes in whole art pixels (pixel art keeps crisp pixels). */
  pixel: z.boolean().default(true),
  /** Light in steps (0 smooth, 2-8 bands): a classic pixel-art look. */
  bands: z.number().int().min(0).max(8).default(0),
  /** How strongly shaped (normal-mapped) art reacts to light, 0..2. */
  shape: z.number().min(0).max(2).default(1),
  // Walls, solid tiles and marked sprites block light (shadows.ts).
  ...Light2DShadowShape,
})
export type Light2DSettings = z.infer<typeof Light2DSettingsSchema>

/** Fields added to the scene environment. */
export const Layers2DEnvironmentShape = {
  screen: ScreenSchema.optional(),
  light2d: Light2DSettingsSchema.optional(),
}

export const defaultScreen = (): Screen => ScreenSchema.parse({})
export const defaultLight2d = (): Light2DSettings => Light2DSettingsSchema.parse({})
export const defaultFill = (kind: FillKind): Fill => FillSchema.parse({ kind, ...FILL_STARTS[kind] })

/** Good first values for each fill kind. */
export const FILL_STARTS: Record<FillKind, Partial<Fill>> = {
  color: { color: '#ff9a5c' },
  gradient: { colors: ['#2b3a73', '#e08a6a'] },
  mist: { color: '#c9d6ff', amount: 0.45, scale: 7, thickness: 5, softness: 0.7 },
  clouds: { color: '#ffffff', amount: 0.45, scale: 10, height: 8, thickness: 8, softness: 0.4 },
  vignette: { color: '#000000', amount: 0.5, softness: 0.6 },
  shafts: { color: '#fff1c4', amount: 0.35, scale: 2.5, angle: 20, thickness: 0, softness: 0.7 },
}

/** The mix a fill usually wants (applied when a fill layer is made). */
export const FILL_MIX: Record<FillKind, MixMode> = {
  color: 'multiply',
  gradient: 'normal',
  mist: 'screen',
  clouds: 'normal',
  vignette: 'multiply',
  shafts: 'add',
}

export const FILL_LABELS: Record<FillKind, string> = {
  color: 'Color wash',
  gradient: 'Gradient',
  mist: 'Mist',
  clouds: 'Clouds',
  vignette: 'Vignette',
  shafts: 'Light shafts',
}
