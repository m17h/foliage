/**
 * How a 3D world looks: the sky, fog, the camera's look (post-processing)
 * and the quality level. These are optional parts of a scene's
 * `environment`; a scene without them keeps the plain look it always had
 * (flat background color, studio reflections, no fog, no post-processing),
 * so existing scenes and 2D pixel art render exactly as before.
 *
 * Moods (`./moods`) fill all of them at once.
 */
import { z } from 'zod'

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')
const unit = (value: number) => z.number().min(0).max(1).default(value)

export const SKY_KINDS = ['procedural', 'image', 'color'] as const
export type SkyKind = (typeof SKY_KINDS)[number]

export const SKY_STYLES = ['realistic', 'stylized'] as const
export type SkyStyle = (typeof SKY_STYLES)[number]

/**
 * The sky. `procedural` is a physically inspired atmosphere lit by the sun
 * (the scene's first directional light, or `sun`), with haze, clouds and a
 * night sky with stars and a moon; `image` shows a panorama from the project;
 * `color` is the flat `background` color. Every kind also lights the scene
 * (reflections and soft light from all around) unless `lighting` is 0.
 */
export const SkySchema = z.object({
  kind: z.enum(SKY_KINDS).default('procedural'),
  /**
   * Hour of the day, 0-24. Changing it (inspector, `set_environment`,
   * `game.sky.timeOfDay`) turns the sun light; the sky always follows the sun
   * light. Used on its own when the scene has no directional light.
   */
  timeOfDay: z.number().min(0).max(24).default(14),
  /** Turns the sun's path around the vertical axis, in degrees (where east is). */
  heading: z.number().min(-360).max(360).default(0),
  /** Entity id of the light that is the sun. Omitted: the first enabled directional light. */
  sun: z.string().min(1).optional(),
  /** Dust and moisture in the air: 0 crisp and deep blue, 1 milky and pale. */
  haze: unit(0.25),
  /** How much of the sky clouds cover: 0 clear, 1 overcast. */
  clouds: unit(0.3),
  /** How fast clouds drift while the game plays (0 still). */
  cloudSpeed: z.number().min(0).max(10).default(1),
  /** How dark the clouds' undersides get: 0 white, 1 storm gray. */
  cloudShade: unit(0.25),
  /** Brightness of stars at night. */
  stars: unit(1),
  /** `stylized`: smooth bands of color and crisp clouds instead of a realistic atmosphere. */
  style: z.enum(SKY_STYLES).default('realistic'),
  /** Stylized skies: color overhead and at the horizon (omitted: from the atmosphere). */
  top: HexColor.optional(),
  horizon: HexColor.optional(),
  /** `image`: project path of a panorama (2:1 equirectangular .hdr, .exr, .png, .jpg, .webp), or 6 cube faces (+X, -X, +Y, -Y, +Z, -Z). */
  image: z.union([z.string(), z.array(z.string()).length(6)]).default(''),
  /** `image`: turns the panorama, degrees. */
  rotation: z.number().min(-360).max(360).default(0),
  /** Brightness of the sky as seen and as light. */
  brightness: z.number().min(0).max(10).default(1),
  /** How strongly the sky lights objects (reflections and fill light); 0 none. */
  lighting: z.number().min(0).max(4).default(1),
})
export type Sky = z.infer<typeof SkySchema>

/**
 * Fog: distance fog (everything fades with distance) and ground fog (thicker
 * low down). Its color is the sky's horizon color unless `color` is set, so
 * far things melt into the sky.
 */
export const FogSchema = z.object({
  /** Distance fog: 0 none, 1 thick (visibility of a few meters). */
  amount: unit(0.15),
  /** Ground fog that gathers below `height` meters: 0 none, 1 dense. */
  ground: unit(0),
  /** Height in meters ground fog reaches (thins out above). */
  height: z.number().min(0.1).max(1000).default(8),
  /** Meters in front of the camera that stay clear. */
  start: z.number().min(0).max(10000).default(0),
  /** `auto` follows the sky's horizon (and glows toward the sun); a hex color fixes it. */
  color: z.union([z.literal('auto'), HexColor]).default('auto'),
})
export type Fog = z.infer<typeof FogSchema>

export const TONE_MAPPINGS = ['neutral', 'filmic', 'agx'] as const
export type ToneMappingName = (typeof TONE_MAPPINGS)[number]

/** Named color grades: a starting point that the sliders adjust. */
export const GRADES = ['none', 'warm', 'cool', 'vivid', 'muted', 'cinematic', 'noir', 'storybook'] as const
export type GradeName = (typeof GRADES)[number]

/**
 * The camera's look (post-processing), drawn the same in the editor and in
 * Play. Signed values are offsets around 0 (no change).
 */
export const LookSchema = z.object({
  /** Overall brightness multiplier (1 unchanged). */
  exposure: z.number().min(0.05).max(8).default(1),
  toneMapping: z.enum(TONE_MAPPINGS).default('neutral'),
  grade: z.enum(GRADES).default('none'),
  /** Warmer (+) or cooler (-). */
  temperature: z.number().min(-1).max(1).default(0),
  /** Magenta (+) or green (-). */
  tint: z.number().min(-1).max(1).default(0),
  contrast: z.number().min(-1).max(1).default(0),
  saturation: z.number().min(-1).max(1).default(0),
  /** Glow around bright things (the sun, emissive materials). */
  bloom: unit(0.25),
  /** Soft contact shadows in corners and creases (ambient occlusion). */
  ao: unit(0.5),
  /** Darker corners. */
  vignette: unit(0.15),
  /** Smooth jagged edges. */
  antialias: z.boolean().default(true),
})
export type Look = z.infer<typeof LookSchema>

/**
 * Indoor light: rooms, caves and covered places. Present = on. Places with
 * something above them (roofs, ceilings, rock) get only `sky` of the light
 * from the sky (fill and reflections included; the sun is shadowed as
 * always), open sides and doorways let more in, and lamps and torches
 * spread a soft bounce around them (`bounce`). Open ground looks as before.
 */
export const IndoorSchema = z.object({
  /** Share of the sky's light that still reaches covered places: 0 dark, 1 as outside. */
  sky: z.number().min(0).max(1).default(0.12),
  /** Light from lamps and torches bouncing around rooms: 0 none, 1 natural, 2 strong. */
  bounce: z.number().min(0).max(2).default(1),
})
export type Indoor = z.infer<typeof IndoorSchema>

/**
 * Pixel art for 3D worlds (2.5D): the scene is drawn at a low resolution and
 * enlarged with hard square pixels, so models, terrain, light and effects all
 * read as pixel art while the world stays real 3D (any camera angle). Present
 * = on. `height` is the picture's height in art pixels (whole-number enlarging
 * on any window, so pixels stay square and even); an orthographic camera is
 * also snapped to the pixel grid (moves stay smooth, edges do not crawl).
 * Outlines and inner edges come from the depth, like drawn line art.
 */
export const PixelLookSchema = z.object({
  /** Art pixels from the top to the bottom of the picture: fewer = chunkier pixels. */
  height: z.number().int().min(90).max(1080).default(270),
  /** Dark outlines around shapes (where something stands in front of what is behind it): 0 none, 1 strong. */
  outline: unit(0.45),
  /** Light lines along creases and edges inside shapes (roof ridges, box corners): 0 none, 1 strong. */
  edges: unit(0.25),
  /**
   * Every light (sun, lamps, torches) reaches surfaces in this many steps of brightness, like shading drawn
   * with a short ramp; 0 smooth. Colors and textures themselves are not stepped (world/pixel-light.ts).
   */
  shades: z.number().int().min(0).max(16).default(4),
  /** Plain-colored surfaces (no picture of their own) painted in clusters of a few tones at the art-pixel size: 0 flat, 1 strong. */
  texture: unit(0),
  /**
   * Leaves, bushes and crowns (materials named leaf, foliage, bush, crown, hedge...) lit as one soft round
   * shape instead of facet by facet: 0 as modeled, 1 fully round. Looks turned on from now start at
   * NEW_PIXEL_ROUND; saved looks keep theirs (0 when they have none).
   */
  round: unit(0),
  /**
   * Each art pixel pushed away from the average of its neighbours: soft light and averaged textures read as
   * crisp clusters with edges. 0 as drawn. Looks turned on from now start at NEW_PIXEL_CRISP.
   */
  crisp: unit(0),
})
/** Rounded foliage of a pixel look turned on now (patch.ts). */
export const NEW_PIXEL_ROUND = 0.7
/** Crispness of a pixel look turned on now (patch.ts). */
export const NEW_PIXEL_CRISP = 0.35
export type PixelLook = z.infer<typeof PixelLookSchema>

export const QUALITY_LEVELS = ['low', 'medium', 'high'] as const
export type Quality = (typeof QUALITY_LEVELS)[number]
export const DEFAULT_QUALITY: Quality = 'medium'

/** Fields added to the scene `environment`; all optional (see the file comment). */
export const LookEnvironmentShape = {
  sky: SkySchema.optional(),
  fog: FogSchema.optional(),
  look: LookSchema.optional(),
  /** Id of the mood last applied (moods.ts); only for showing it as chosen. */
  mood: z.string().max(60).optional(),
  /** Scales the expensive parts (shadows, ambient occlusion, bloom, anti-aliasing). Omitted: medium. */
  quality: z.enum(QUALITY_LEVELS).optional(),
  /** Indoor light for rooms and caves (see IndoorSchema). Omitted: off, everything lit as outdoors. */
  indoor: IndoorSchema.optional(),
  /** 3D drawn as pixel art (2.5D, see PixelLookSchema). Omitted: off. 2D scenes ignore it. */
  pixels: PixelLookSchema.optional(),
}

export const defaultSky = (): Sky => SkySchema.parse({})
export const defaultFog = (): Fog => FogSchema.parse({})
export const defaultLook = (): Look => LookSchema.parse({})
export const defaultIndoor = (): Indoor => IndoorSchema.parse({})
export const defaultPixelLook = (): PixelLook => PixelLookSchema.parse({})
