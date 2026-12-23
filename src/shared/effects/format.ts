/**
 * Effect files (`*.effect.json`, format `foliage.effect`): fire, smoke,
 * sparks, rain splashes, magic... A readable recipe a person or the AI can
 * write: an effect is one or more emitters, each with a shape it spawns
 * particles from, how many (a rate and bursts), how long they live, how they
 * move (speed, forces), how they change over their life (size, color,
 * opacity) and how they are drawn. The built-in library (`./library`) is
 * written in exactly this format, so any built-in can be copied into a
 * project and edited.
 *
 *   {
 *     "format": "foliage.effect", "version": 1,
 *     "name": "Campfire", "category": "fire", "color": "#ff7a1f",
 *     "emitters": [{
 *       "name": "flames", "shape": { "type": "disc", "radius": 0.25 },
 *       "rate": 45, "lifetime": [0.5, 0.9], "speed": [0.6, 1.2],
 *       "size": [0.35, 0.55], "sizeOverLife": [0.6, 1, 0.2],
 *       "color": ["#fff2b0", "#ff8a2a", "#c2300a"], "opacity": [0, 1, 0],
 *       "brightness": 4, "forces": { "gravity": -1.5, "turbulence": 0.6 },
 *       "render": { "shape": "flame", "blend": "add" }
 *     }],
 *     "light": { "color": "#ff9440", "intensity": 6, "range": 7, "flicker": 0.35 }
 *   }
 *
 * Numbers that vary per particle take a value or a `[min, max]` range.
 * Curves over a particle's life take evenly spaced values (`[0, 1, 0]`: up
 * then down) or `[time, value]` pairs. Colors over life take hex colors,
 * evenly spaced, or `[time, "#hex"]` pairs. Units: meters, seconds,
 * degrees. Y is up.
 */
import { z } from 'zod'
import { parseLenient } from '../repair-input'
import { formatField } from '../naming'
import { BUILTIN_PALETTES } from '../pixel/palettes'
import { BUILTIN_PICTURE_NAMES, builtinPicture, isBuiltinPicture } from './builtin-pictures'
import { DistortSchema } from './distort'

export const EFFECT_FORMAT = 'foliage.effect'
export const EFFECT_VERSION = 1
export const EFFECT_FILE_SUFFIX = '.effect.json'
/** Built-in effects are named `builtin:<id>` (see ./library). */
export const BUILTIN_EFFECT_PREFIX = 'builtin:'

export const EFFECT_CATEGORIES = ['fire', 'smoke', 'water', 'magic', 'nature', 'impacts', 'movement', 'rewards', 'other'] as const
export type EffectCategory = (typeof EFFECT_CATEGORIES)[number]

/** `picture`: the object's own picture, one particle per art pixel (or small block) where it is drawn, in its colors (breaking sprites). */
export const EMITTER_SHAPES = ['point', 'sphere', 'box', 'cone', 'disc', 'circle', 'line', 'picture'] as const
export type EmitterShapeKind = (typeof EMITTER_SHAPES)[number]

/** Particle pictures drawn by the engine (no image files); `render.picture` uses the project's own art instead. */
export const PARTICLE_SHAPES = [
  'soft', 'glow', 'spark', 'streak', 'smoke', 'flame', 'ring', 'star', 'leaf', 'drop', 'snow', 'bubble', 'confetti', 'square', 'heart', 'cross', 'petal', 'shard',
] as const
export type ParticleShape = (typeof PARTICLE_SHAPES)[number]

export const BLEND_MODES = ['add', 'normal'] as const
export type BlendMode = (typeof BLEND_MODES)[number]

/**
 * How a particle faces: `camera` (a billboard), `velocity` (stretched along
 * its motion: rain, sparks), `ground` (lying flat: ripples, scorch marks),
 * `upright` (turns only around the vertical: flames seen from above stay
 * standing).
 */
export const PARTICLE_ALIGNS = ['camera', 'velocity', 'ground', 'upright'] as const
export type ParticleAlign = (typeof PARTICLE_ALIGNS)[number]

export const SPACES = ['world', 'local'] as const
export const SUB_EVENTS = ['death', 'collide', 'birth'] as const
export type SubEvent = (typeof SUB_EVENTS)[number]

const HexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Expected a hex color like "#aabbcc"')
const finite = z.number()

/** A value, or a [min, max] range picked per particle. */
export const RangeSchema = z.union([finite, z.tuple([finite, finite])])
export type Range = z.infer<typeof RangeSchema>

/** A curve over life: evenly spaced values, or [time 0..1, value] pairs. */
export const CurveSchema = z.union([
  finite,
  z.array(finite).min(1).max(500),
  z.array(z.tuple([z.number().min(0).max(1), finite])).min(1).max(500),
])
export type Curve = z.infer<typeof CurveSchema>

/** Colors over life: one color, evenly spaced colors, or [time 0..1, color] pairs. */
export const GradientSchema = z.union([
  HexColor,
  z.array(HexColor).min(1).max(256),
  z.array(z.tuple([z.number().min(0).max(1), HexColor])).min(1).max(256),
])
export type Gradient = z.infer<typeof GradientSchema>

export const Vec3 = z.tuple([finite, finite, finite])

export const EmitterShapeSchema = z.strictObject({
  type: z.enum(EMITTER_SHAPES).default('point'),
  /** sphere, cone, disc, circle: radius in meters. */
  radius: z.number().min(0).max(100_000).default(0.5),
  /** box: full size; line: length along X (first value). */
  size: Vec3.default([1, 1, 1]),
  /** cone: half angle in degrees (0 a straight jet, 90 a half sphere). */
  angle: z.number().min(0).max(180).default(25),
  /** Spawn only on the surface (sphere shell, circle rim, box faces) instead of inside. */
  surface: z.boolean().default(false),
  /** Offset of the shape from the object, local meters. */
  offset: Vec3.default([0, 0, 0]),
  /** picture: art pixels per particle side (1 every pixel; 2 blocks of 2 x 2). Omitted: 1 for pixel art, bigger for painted art and when the picture has more pixels than the part's `max`. */
  chunk: z.number().int().min(1).max(256).optional(),
  /** picture: how much particles fly out from the picture's middle (1) rather than along `direction` (0). */
  outward: z.number().min(0).max(1).optional(),
  /** picture: the whole picture breaks off over this many seconds, in the order the sprite dissolves (crumbling); omitted: as rate and bursts say. */
  breakTime: z.number().min(0.01).max(60).optional(),
})
export type EmitterShape = z.infer<typeof EmitterShapeSchema>

export const BurstSchema = z.strictObject({
  /** Seconds into the effect's cycle. */
  time: z.number().min(0).default(0),
  count: z.number().int().min(1).max(100_000),
  /** Repeat this many times... */
  cycles: z.number().int().min(1).max(10_000).default(1),
  /** ...this many seconds apart. */
  interval: z.number().min(0.001).max(600).default(0.1),
  /** 0..1: chance that this burst happens each cycle. */
  chance: z.number().min(0).max(1).default(1),
})
export type Burst = z.infer<typeof BurstSchema>

export const TurbulenceSchema = z.union([
  z.number().min(0).max(100),
  z.strictObject({ strength: z.number().min(0).max(100).default(1), scale: z.number().min(0.01).max(100).default(1), speed: z.number().min(0).max(20).default(1) }),
])

export const ForcesSchema = z.strictObject({
  /** Acceleration down (m/s²); negative floats up (hot air). 9.8 falls like a stone. */
  gravity: finite.default(0),
  /** Air resistance: how fast particles lose speed (per second). */
  drag: z.number().min(0).max(100).default(0),
  /** How much the scene's wind carries them (0 not at all, 1 like a leaf). */
  wind: z.number().min(0).max(100).default(0),
  /** Swirling noise (a number for strength, or { strength, scale, speed }). */
  turbulence: TurbulenceSchema.default(0),
  /** Pull toward a point (local to the object): positive pulls in, negative pushes out. */
  attract: z.strictObject({ point: Vec3.default([0, 0, 0]), strength: finite.default(1) }).optional(),
  /** Spin around the object's vertical axis, degrees per second (portals, whirls). */
  orbit: finite.default(0),
  /** Constant acceleration, m/s² (local axes when space is local). */
  acceleration: Vec3.default([0, 0, 0]),
})
export type Forces = z.infer<typeof ForcesSchema>

export const CollideSchema = z.strictObject({
  /** 0 stops dead, 1 bounces back with all its speed. */
  bounce: z.number().min(0).max(1).default(0.3),
  /** Speed kept along the ground on a hit (0..1). */
  friction: z.number().min(0).max(1).default(0.6),
  /** Particles end when they touch the ground (rain drops). */
  die: z.boolean().default(false),
  /** Extra height above the ground that counts as touching it (meters). */
  offset: z.number().min(-1000).max(1000).default(0),
})

export const TrailSchema = z.strictObject({
  /** Seconds of motion the ribbon follows behind each particle. */
  length: z.number().min(0.02).max(60).default(0.4),
  /** Width at the particle (meters); it narrows to nothing at the tail. */
  width: z.number().min(0.001).max(10).default(0.05),
  /** Points per ribbon (more is smoother). */
  points: z.number().int().min(3).max(128).default(10),
  color: GradientSchema.optional(),
})

/** Forks off a beam (lightning). */
export const BeamBranchesSchema = z.strictObject({
  /** Forks on each beam. */
  count: z.number().int().min(0).max(32).default(2),
  /** How long a fork is, as a share of the beam (0..1). */
  length: z.number().min(0.02).max(1).default(0.3),
  /** Degrees a fork turns away from the beam. */
  spread: z.number().min(0).max(180).default(35),
})

/**
 * A beam part (`beam`): instead of particles, the part draws beams from the
 * object to a target (lasers, lightning, loot beams, tethers). Each beam is
 * one "particle" of the part: rate and bursts start beams, `lifetime` is how
 * long each shows, `size` is its width, and colors, fade and size change over
 * life work as for particles. The target is a point set from game code or the
 * effect component (another object, or a point), else `to`.
 */
export const BeamSchema = z.strictObject({
  /** Where it ends when nothing else sets a target: a point from the object (local meters). [0, 4, 0] stands straight up (loot beams). */
  to: Vec3.default([0, 3, 0]),
  /** Straight pieces along it: more pieces bend in more places. */
  segments: z.number().int().min(1).max(256).default(16),
  /** How far it strays sideways at most (meters): 0 straight (lasers), 0.2-0.6 lightning. */
  jag: z.number().min(0).max(1000).default(0),
  /** A new jagged shape this many times a second (lightning flicker; 0 keeps one shape for its life). */
  rejag: z.number().min(0).max(60).default(0),
  /** Forks off the beam (lightning). */
  branches: BeamBranchesSchema.optional(),
  /** Width along it, from the object (left) to the target (right), times the part's size. */
  widthOverLength: CurveSchema.default(1),
  /** Colors along it, from the object to the target (multiplied with the colors over life). */
  colorOverLength: GradientSchema.optional(),
  /** A soft glow around the core, times its width (0 none). Pixel art draws it as a darker rim. */
  glow: z.number().min(0).max(100).default(1.5),
  /** Seconds it takes to reach the target from the object (0 at once): zaps, loot beams rising. */
  grow: z.number().min(0).max(100).default(0),
})
export type Beam = z.infer<typeof BeamSchema>

/**
 * A trail part (`ribbon`): instead of particles, the part draws the object's
 * own path behind it (sword swings, dashes, comets). Along the trail, from the
 * object to its end, it takes the part's colors (`color`), fade (`opacity`)
 * and width (`size` times `sizeOverLife`), as a particle's life would.
 */
export const RibbonSchema = z.strictObject({
  /** Seconds of the object's path it keeps (a longer trail). */
  length: z.number().min(0.02).max(600).default(0.3),
  /** Points along it (more is smoother; fast swings want more). */
  points: z.number().int().min(3).max(1024).default(24),
  /** It draws only while the object moves at least this fast (m/s): a dash shows, walking does not. */
  minSpeed: z.number().min(0).max(500).default(0),
  /** A band from the object to this point (local meters) instead of a line: a sword's blade, [0, 0.9, 0]. */
  edge: Vec3.optional(),
})
export type Ribbon = z.infer<typeof RibbonSchema>

/** How a particle picture with several frames plays: over each particle's life, one random frame each, or at a fixed speed. */
export const PICTURE_PLAY_MODES = ['life', 'random', 'fps'] as const
export type PicturePlayMode = (typeof PICTURE_PLAY_MODES)[number]

/**
 * The project's own particle picture (instead of an engine shape): a
 * `*.pixel.json` document (its frames), a `*.sprite.json` sheet (its frames)
 * or an image (PNG...; a sprite sheet when it has columns and rows). In 2D
 * pixel art one picture pixel is one art pixel: the picture's size sets the
 * particle's size there.
 */
export const PictureSchema = z.strictObject({
  /** Project path: `effects/coin.pixel.json`, `art/puff.png`, `art/runes.sprite.json`; or one of the engine's own (`builtin:sparkle`). */
  file: z.string().min(1).max(500),
  /** Images only: frames across and down (a sprite sheet read left to right, top to bottom). */
  columns: z.number().int().min(1).max(64).default(1),
  rows: z.number().int().min(1).max(64).default(1),
  /** Frames used (omitted: all of them). */
  frames: z.number().int().min(1).max(4096).optional(),
  /** Pixel documents and sprite sheets: play this animation (tag) only. */
  animation: z.string().min(1).max(60).optional(),
  /** `life`: the frames play over each particle's life (render.frames times); `random`: each particle shows one random frame; `fps`: frames per second. */
  play: z.enum(PICTURE_PLAY_MODES).default('life'),
  /** With play fps: frames per second (omitted: the picture's own timing, else 12). */
  fps: z.number().min(0.1).max(60).optional(),
  /** With play fps: start again after the last frame (each particle from its own frame), or stay on the last one. */
  loop: z.boolean().default(true),
  /** Multiply the picture by the color over life (white art takes the effect's colors); off keeps the picture's own colors. */
  tint: z.boolean().default(false),
  /** Only pixel art (2D) draws the picture; smooth drawing (3D) draws the part's engine `shape` instead. */
  pixelOnly: z.boolean().optional(),
})
export type Picture = z.infer<typeof PictureSchema>

export const RenderSchema = z.strictObject({
  shape: z.enum(PARTICLE_SHAPES).default('soft'),
  /** The project's own picture instead of `shape` (shape stays the fallback while it loads or if it is missing). */
  picture: PictureSchema.optional(),
  /**
   * A shader of its own instead of `shape`: GLSL with `vec4 particle(vec2 uv, float life, float random, float age)`,
   * color (times the color over life) and opacity at a point of the particle (uv 0..1, life 0..1, age in seconds).
   */
  glsl: z.string().min(1).max(100_000).optional(),
  /** `add` glows (fire, sparks, magic); `normal` covers (smoke, dust, leaves). */
  blend: z.enum(BLEND_MODES).default('add'),
  align: z.enum(PARTICLE_ALIGNS).default('camera'),
  /** With align velocity: seconds of motion a particle stretches over (rain ~0.03). */
  stretch: z.number().min(0).max(60).default(0.04),
  /** Shaded by the scene's light (smoke and dust take the sun's and the sky's color). */
  lit: z.boolean().default(false),
  /** Fades out within this many meters of the ground instead of cutting into it. */
  soft: z.number().min(0).max(1000).default(0.25),
  /** Flipbook speed for animated shapes (smoke, flame): plays this many times over a particle's life. */
  frames: z.number().min(0).max(1000).default(1),
  /** Ribbons behind each particle. */
  trail: TrailSchema.optional(),
  /** Draw order among effects that overlap (higher is drawn later, on top). */
  order: z.number().int().min(-100_000).max(100_000).default(0),
})
export type Render = z.infer<typeof RenderSchema>

export const SubEmitterSchema = z.strictObject({
  /** When: a particle dies, hits the ground, or is born. */
  on: z.enum(SUB_EVENTS).default('death'),
  /** Name of another emitter of this effect; it then only emits through this. */
  emitter: z.string().min(1).max(60),
  count: RangeSchema.default(10),
  /** 0..1 chance per particle. */
  chance: z.number().min(0).max(1).default(1),
  /** Share of the particle's velocity the new particles start with. */
  inherit: z.number().min(0).max(1).default(0),
})

export const EmitterSchema = z.strictObject({
  name: z.string().min(1).max(60).default('main'),
  shape: EmitterShapeSchema.default(EmitterShapeSchema.parse({})),
  /** Particles per second while the effect plays. */
  rate: z.number().min(0).max(100_000).default(10),
  /** Extra particles per meter the object moves (trails behind moving things). */
  ratePerMeter: z.number().min(0).max(1000).default(0),
  bursts: z.array(BurstSchema).max(500).default([]),
  /** Seconds into each cycle before this emitter starts. */
  delay: z.number().min(0).max(600).default(0),
  /** Seconds it emits in each cycle (omitted: the whole cycle). */
  duration: z.number().min(0).max(600).optional(),
  /** Most particles alive at once. */
  max: z.number().int().min(1).max(100_000).default(500),
  /** Seconds a particle lives. */
  lifetime: RangeSchema.default([1, 1.5]),
  /** Start speed along the emission direction (m/s). */
  speed: RangeSchema.default([1, 2]),
  /** Emission direction (local). Spheres emit outward; cones open around this direction. */
  direction: Vec3.default([0, 1, 0]),
  /** Random spread around the direction, degrees. */
  spread: z.number().min(0).max(180).default(0),
  /** Extra start velocity (m/s, local). */
  velocity: Vec3.default([0, 0, 0]),
  /** Share of the object's own velocity new particles take (0..1). */
  inherit: z.number().min(0).max(1).default(0),
  /** Start size (meters). */
  size: RangeSchema.default([0.2, 0.3]),
  /** Size multiplier over life. */
  sizeOverLife: CurveSchema.default(1),
  /** Width / height of a particle (1 square, 2 twice as wide). */
  aspect: z.number().min(0.001).max(1000).default(1),
  /** Start rotation (degrees) and spin (degrees per second). */
  rotation: RangeSchema.default([0, 360]),
  spin: RangeSchema.default(0),
  /** Color over life. */
  color: GradientSchema.default('#ffffff'),
  /** Each particle picks one of these colors (multiplied with the color over life): confetti, autumn leaves. */
  palette: z.array(HexColor).min(1).max(256).optional(),
  /** Randomly mixes each particle's color toward this one (0..1 of the way, per particle). */
  colorVariation: z.strictObject({ color: HexColor, amount: z.number().min(0).max(1).default(1) }).optional(),
  /** Opacity over life. */
  opacity: CurveSchema.default([0, 1, 1, 0]),
  /** Multiplies the color: above 1 glows through bloom (fire, magic). */
  brightness: z.number().min(0).max(10_000).default(1),
  /** Rapid on/off twinkle (0..1). */
  flicker: z.number().min(0).max(1).default(0),
  forces: ForcesSchema.default(ForcesSchema.parse({})),
  /** Collide with the ground (terrain, or the floor under the effect). */
  collide: CollideSchema.optional(),
  /** `world`: particles stay where they were born when the object moves (smoke behind a torch); `local`: they move with it. */
  space: z.enum(SPACES).default('world'),
  render: RenderSchema.default(RenderSchema.parse({})),
  subEmitters: z.array(SubEmitterSchema).max(64).default([]),
  /** This part draws beams from the object to a target instead of particles. */
  beam: BeamSchema.optional(),
  /** This part draws the object's own path as a trail instead of particles. */
  ribbon: RibbonSchema.optional(),
  /** This part's particles bend the picture behind them instead of drawing color (heat haze, shockwaves, swirls, wobble). */
  distort: DistortSchema.optional(),
})
export type Emitter = z.infer<typeof EmitterSchema>

/** What a part draws: particles (the default), beams, the object's trail, or bends of the picture behind it. */
export type PartKind = 'particles' | 'beam' | 'ribbon' | 'distort'
export function partKind(e: Pick<Emitter, 'beam' | 'ribbon'> & { distort?: unknown }): PartKind {
  return e.beam ? 'beam' : e.ribbon ? 'ribbon' : e.distort ? 'distort' : 'particles'
}
export type EmitterInput = z.input<typeof EmitterSchema>

export const EffectLightSchema = z.strictObject({
  color: HexColor.default('#ffffff'),
  /** Brightness (like a point light's intensity). */
  intensity: z.number().min(0).max(100_000).default(4),
  /** Reach in meters. */
  range: z.number().min(0.01).max(100_000).default(6),
  /** 0 steady, 1 flickers strongly (fire). */
  flicker: z.number().min(0).max(1).default(0),
  /** Light follows how much the emitters emit: on for bursts (explosions flash then fade). */
  followBursts: z.boolean().default(false),
  /** Seconds the light takes to fade after a burst. */
  fade: z.number().min(0.01).max(30).default(0.4),
  offset: Vec3.default([0, 0.4, 0]),
})
export type EffectLight = z.infer<typeof EffectLightSchema>

/** How the 2D pixel-art version differs (all optional): it always snaps to pixels and uses few colors. */
export const PixelVariantSchema = z.strictObject({
  /** Particle size multiplier in pixel art. */
  size: z.number().min(0.05).max(20).default(1),
  /** Colors per gradient in pixel art (the gradient's stops, at most this many). */
  colors: z.number().int().min(2).max(64).default(4),
  /** Pixels per meter of the art (omitted: the scene's camera, else 16). */
  pixelsPerUnit: z.number().min(1).max(512).optional(),
  /** Stepped motion: particles move and animate at this many frames per second, like hand-drawn effects (12 is classic; omitted: every frame). */
  fps: z.number().min(1).max(60).optional(),
  /** Every color drawn snaps to this palette: a built-in palette name ("meadow"), a project `*.pixel.json` or `*.pixelstyle.json` (its palette), or hex colors. */
  palette: z.union([z.string().min(1).max(500), z.array(HexColor).min(2).max(64)]).optional(),
})

/** When an effect's impact plays: as it starts, or on every burst (each hit of a combo, each blast of a volley). */
export const IMPACT_WHEN = ['start', 'bursts'] as const
export type ImpactWhen = (typeof IMPACT_WHEN)[number]

/** Longest hit-stop (milliseconds): a freeze longer than this reads as a stutter, not a hit (game code slows time itself for a longer one). */
export const MAX_HIT_STOP_MS = 250

/**
 * Impact feel (all optional): the screen shakes, flashes or freezes for a moment when the effect
 * starts or bursts. Plays in Play and exported games (never in the editor's view); the player can turn
 * shaking and flashing down in the game's Settings.
 */
export const ImpactSchema = z.strictObject({
  /** Screen shake strength, 0 none .. 1 a big explosion. */
  shake: z.number().min(0).max(1).default(0),
  /** Seconds the shake lasts. */
  shakeTime: z.number().min(0.02).max(30).default(0.25),
  /** A flash of the whole screen: its color and strength (0..1). */
  flash: z.strictObject({ color: HexColor.default('#ffffff'), strength: z.number().min(0).max(1).default(0.4) }).optional(),
  /** Hit-stop: the game freezes this many milliseconds (0 none; at most MAX_HIT_STOP_MS). */
  hitStop: z.number().min(0).max(MAX_HIT_STOP_MS).default(0),
  /** `start`: once when it starts; `bursts`: on every burst. */
  when: z.enum(IMPACT_WHEN).default('start'),
})
export type Impact = z.infer<typeof ImpactSchema>

/**
 * What particles that hit the ground (`collide`) land on in 2D scenes: `auto` lands on what is solid
 * (tiles and fixed objects) in side view, and uses a fake height in top-down scenes (no gravity);
 * `solid` and `height` choose one; `none` lets them fall through (as before 2D had ground).
 */
export const GROUND_2D_MODES = ['auto', 'solid', 'height', 'none'] as const
export type Ground2DMode = (typeof GROUND_2D_MODES)[number]

export const Ground2DSchema = z.strictObject({
  mode: z.enum(GROUND_2D_MODES).default('auto'),
  /**
   * Height mode (top-down): particles fly up and fall back to the line they started on, and the effect's
   * depth (Z) spreads them over the ground by this much (0 keeps them on one line; 0.5 a 3/4 view).
   */
  depth: z.number().min(0).max(2).default(0.5),
})
export type Ground2D = z.infer<typeof Ground2DSchema>

/** Scenery an effect brings in 3D (generated): logs with coals, a ring of stones, a torch stick, a brazier. */
export const EFFECT_PROPS = ['logs', 'stones', 'torch', 'brazier'] as const
export type EffectProp = (typeof EFFECT_PROPS)[number]

export const EffectFieldsSchema = z.strictObject({
  name: z.string().min(1).max(80).default('Effect'),
  description: z.string().max(400).default(''),
  category: z.enum(EFFECT_CATEGORIES).default('other'),
  /** Words the picker's search finds it by besides its name and kind ("hit", "coin", "pickup", "blue"). */
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  /**
   * Effects of one family are versions of one effect (sizes, colors: "fireball" small, big and
   * blue): the picker shows them as one card with each version on it.
   */
  family: z.string().min(1).max(60).optional(),
  /** Seconds of one cycle: bursts and delays count from its start. */
  duration: z.number().min(0.05).max(600).default(2),
  /** Plays again and again (fire, fountains) or once (explosions, hits). */
  loop: z.boolean().default(true),
  /** Starts as if it had been playing a while (fire is already burning). */
  prewarm: z.boolean().default(false),
  /** The effect's main color: choosing another color recolors the whole effect around it. */
  color: HexColor.default('#ffffff'),
  /** How big the effect is (meters across), for placing and previews. */
  extent: z.number().min(0.05).max(1000).default(1.5),
  emitters: z.array(EmitterSchema).min(1).max(64),
  light: EffectLightSchema.optional(),
  /** Scenery it comes with in 3D (the component's `props: false` hides it). */
  props: z.array(z.enum(EFFECT_PROPS)).max(4).default([]),
  /** The sound it carries (a built-in or project sound) in scenes with automatic sound; loops while it plays, one-shots when it starts. */
  sound: z.string().min(1).max(500).optional(),
  pixel: PixelVariantSchema.default(PixelVariantSchema.parse({})),
  /** Shake, flash and hit-stop when it starts or bursts (Play and exported games). */
  impact: ImpactSchema.optional(),
  /** 2D scenes: what particles that hit the ground land on (omitted: automatic). */
  ground2d: Ground2DSchema.optional(),
  /**
   * Fields the user set by hand or pinned, per part name ("@effect" for the effect's own), as dotted
   * paths ("forces.gravity"): the editor writes it, Claude's changes keep these values and the
   * workbench's Takes never change them (a pin covers what is inside the field too).
   */
  hand: z.record(z.string().min(1).max(80), z.array(z.string().min(1).max(120)).max(100)).optional(),
})

export const EffectDocSchema = EffectFieldsSchema.extend({
  format: formatField(EFFECT_FORMAT),
  version: z.literal(EFFECT_VERSION).default(EFFECT_VERSION),
})
export type EffectDoc = z.infer<typeof EffectDocSchema>
export type EffectDocInput = z.input<typeof EffectDocSchema>

// --- the effect component --------------------------------------------------------------

export const EFFECT_STYLES = ['auto', 'smooth', 'pixel'] as const
export type EffectStyle = (typeof EFFECT_STYLES)[number]

/**
 * The `effect` component: plays an effect file or a built-in at the object.
 * Only `effect` is needed; the rest scale and recolor it.
 */
export const EffectComponentSchema = z.object({
  /** `builtin:<id>` or a project `*.effect.json` path. */
  effect: z.string().min(1).max(500).default('builtin:campfire'),
  /** Starts when the scene starts (the editor plays it while the object is selected). */
  autoplay: z.boolean().default(true),
  /** Overrides the effect's own looping (omitted: as the effect says). */
  loop: z.boolean().optional(),
  /** How many particles (multiplies every rate and burst). */
  amount: z.number().min(0).max(10).default(1),
  /** Size multiplier (particles, shapes and speeds together). */
  size: z.number().min(0.01).max(100).default(1),
  /** Time multiplier (2 plays twice as fast). */
  speed: z.number().min(0).max(10).default(1),
  /** Recolors the whole effect around this color (omitted: its own colors). */
  color: HexColor.optional(),
  /** Its light (if the effect has one). */
  light: z.boolean().default(true),
  /** The scenery it comes with in 3D (a campfire's logs and stones). */
  props: z.boolean().default(true),
  /** `auto` draws pixel art in 2D scenes and smooth particles in 3D. */
  style: z.enum(EFFECT_STYLES).default('auto'),
  /** Bone of the object's model to follow (e.g. "hand_r"): the effect moves with it. */
  bone: z.string().min(1).max(100).optional(),
  /** Where its beams go: another object (its id or name) or a point from this object ([x, y, z] meters); omitted: the beam's own `to`. */
  target: z.union([z.string().min(1).max(200), Vec3]).optional(),
  /** Fixed random seed: the effect plays the same way every time. */
  seed: z.number().int().min(0).max(2 ** 31 - 1).optional(),
  /** The sound it carries: omitted, the effect's own (scenes with automatic sound); `false` silent; a sound ("builtin:fire", a .sound.json or audio file) instead. */
  sound: z.union([z.boolean(), z.string().min(1).max(500)]).optional(),
  /** Volume of the sound it carries (0..2, omitted: 1). */
  soundVolume: z.number().min(0).max(2).optional(),
})
export type EffectComponent = z.infer<typeof EffectComponentSchema>

// --- parsing -----------------------------------------------------------------------------

export type EffectParseResult = { ok: true; doc: EffectDoc; warnings: string[]; /** readEffect: what the file says, put right. */ input?: unknown } | { ok: false; error: string }

function issues(error: z.ZodError): string {
  return error.issues
    .slice(0, 6)
    .map((issue) => {
      const path = issue.path.length ? issue.path.join('.') : '(root)'
      let message = issue.message
      if (issue.code === 'unrecognized_keys') message = `unknown field${issue.keys.length > 1 ? 's' : ''} ${issue.keys.join(', ')}`
      return `${path}: ${message}`
    })
    .join('\n')
}

const PICTURE_FILE = /\.(pixel\.json|sprite\.json|png|jpe?g|webp|gif)$/i

/** Checks what the schema cannot: sub-emitter names, loops of sub-emitters. */
function integrity(doc: EffectDoc): { error: string | null; warnings: string[] } {
  const names = new Set<string>()
  const warnings: string[] = []
  for (const e of doc.emitters) {
    if (names.has(e.name)) return { error: `emitters: two emitters are named "${e.name}"; names must differ.`, warnings }
    names.add(e.name)
  }
  for (const e of doc.emitters) {
    for (const sub of e.subEmitters) {
      if (!names.has(sub.emitter)) return { error: `emitters.${e.name}.subEmitters: no emitter is named "${sub.emitter}". Emitters: ${[...names].join(', ')}.`, warnings }
      if (sub.emitter === e.name) return { error: `emitters.${e.name}.subEmitters: an emitter cannot trigger itself.`, warnings }
    }
  }
  // A chain of sub-emitters must end (rocket -> burst -> glitter, never back).
  const subsOf = new Map(doc.emitters.map((e) => [e.name, e.subEmitters.map((s) => s.emitter)]))
  const visit = (name: string, path: string[]): string | null => {
    if (path.includes(name)) return `emitters: sub-emitters loop (${[...path, name].join(' -> ')}).`
    for (const next of subsOf.get(name) ?? []) {
      const found = visit(next, [...path, name])
      if (found) return found
    }
    return null
  }
  for (const e of doc.emitters) {
    const loop = visit(e.name, [])
    if (loop) return { error: loop, warnings }
  }
  const triggered = new Set(doc.emitters.flatMap((e) => e.subEmitters.map((s) => s.emitter)))
  for (const e of doc.emitters) {
    if (e.beam && e.ribbon) return { error: `emitters.${e.name}: a part draws a beam or a trail (ribbon), not both.`, warnings }
    if (e.distort && (e.beam || e.ribbon)) return { error: `emitters.${e.name}: a part bends the picture (distort) or draws a ${e.beam ? 'beam' : 'trail (ribbon)'}, not both.`, warnings }
    if (e.shape.type === 'picture' && (e.beam || e.ribbon || e.distort)) return { error: `emitters.${e.name}.shape: "picture" (the object's own pixels) is for particle parts; a ${e.beam ? 'beam' : e.ribbon ? 'trail' : 'bending'} part comes from a point.`, warnings }
    if (e.shape.type === 'picture' && triggered.has(e.name)) warnings.push(`Part "${e.name}" comes from the object's picture but is started by another part's subEmitters: it starts at that particle as a small ball instead.`)
    if ((e.beam || e.ribbon) && triggered.has(e.name)) return { error: `emitters.${e.name}: a ${e.beam ? 'beam' : 'trail (ribbon)'} part cannot be started by another part's subEmitters; it starts with the effect.`, warnings }
    if (e.ribbon && e.subEmitters.length) warnings.push(`Part "${e.name}" draws a trail, which has no particles to start other parts: its subEmitters do nothing.`)
    if (e.ribbon && firstValue(e.opacity) < 0.05) warnings.push(`Part "${e.name}" is a trail whose opacity starts at 0 at the object (opacity runs along the trail, from the object to its end): use [1, 0].`)
  }
  if (doc.emitters.every((e) => triggered.has(e.name))) return { error: 'emitters: every emitter is a sub-emitter, so nothing starts the effect.', warnings }
  for (const e of doc.emitters) {
    const picture = e.render.picture
    if (picture && isBuiltinPicture(picture.file)) {
      if (!builtinPicture(picture.file)) return { error: `emitters.${e.name}.render.picture.file: there is no built-in picture "${picture.file}". Built-ins: ${BUILTIN_PICTURE_NAMES.map((n) => `builtin:${n}`).join(', ')}.`, warnings }
      continue
    }
    if (picture && !PICTURE_FILE.test(picture.file)) return { error: `emitters.${e.name}.render.picture.file: "${picture.file}" is not a picture. Use a project *.pixel.json, *.sprite.json or image (png, jpg, webp, gif), or a built-in picture (${BUILTIN_PICTURE_NAMES.map((n) => `builtin:${n}`).join(', ')}).`, warnings }
  }
  const palette = doc.pixel.palette
  if (typeof palette === 'string' && !/\.(pixel|pixelstyle)\.json$/i.test(palette) && !BUILTIN_PALETTES.some((p) => p.name === palette.toLowerCase())) {
    return { error: `pixel.palette: there is no built-in palette "${palette}". Built-ins: ${BUILTIN_PALETTES.map((p) => p.name).join(', ')}; or name a project *.pixel.json or *.pixelstyle.json, or give hex colors.`, warnings }
  }
  for (const e of doc.emitters) {
    if (!triggered.has(e.name) && !e.ribbon && e.rate === 0 && e.bursts.length === 0 && e.ratePerMeter === 0 && !(e.shape.type === 'picture' && e.shape.breakTime)) warnings.push(`Emitter "${e.name}" has no rate, ratePerMeter or bursts, so it never emits.`)
    const life = Array.isArray(e.lifetime) ? Math.max(...e.lifetime) : e.lifetime
    if (life <= 0) return { error: `emitters.${e.name}.lifetime: particles must live longer than 0 seconds.`, warnings }
  }
  return { error: null, warnings }
}

/** A curve's first value (at the start of a life, or the object's end of a trail). */
function firstValue(curve: Curve): number {
  if (typeof curve === 'number') return curve
  const first = curve[0]
  return Array.isArray(first) ? first[1] : (first ?? 1)
}

/** `render.shape` naming a file is the project's own picture: written where pictures go. */
function ownPictures(value: unknown): unknown {
  const doc = value as { emitters?: unknown } | null
  if (!doc || !Array.isArray(doc.emitters)) return value
  const file = (shape: unknown) => typeof shape === 'string' && (shape.startsWith('builtin:') || /\.(?:png|jpe?g|webp|gif|json)$/i.test(shape))
  if (!doc.emitters.some((e) => file((e as { render?: { shape?: unknown } } | null)?.render?.shape))) return value
  return { ...doc, emitters: doc.emitters.map((e: { render?: { shape?: unknown; picture?: unknown } }) => {
    if (!file(e?.render?.shape)) return e
    const { shape, ...render } = e.render!
    return { ...e, render: { ...render, picture: render.picture ?? { file: shape } } }
  }) }
}

/** Validates an already parsed value as an effect. Errors name the field and what is allowed. */
export function validateEffect(value: unknown): EffectParseResult {
  return checked(value, (doc) => EffectDocSchema.safeParse(doc))
}

/** The same for a file someone wrote: one slip must not cost the whole effect, so it is read as it was meant, and said. */
export function readEffect(value: unknown): EffectParseResult {
  return checked(value, (doc) => parseLenient(EffectDocSchema, doc))
}

function checked(value: unknown, parse: (doc: unknown) => { success: true; data: EffectDoc; notes?: string[]; input?: unknown } | { success: false; error: z.ZodError }): EffectParseResult {
  const parsed = parse(ownPictures(value))
  if (!parsed.success) return { ok: false, error: issues(parsed.error) + (parsed.error.issues.some((i) => i.path.join('.').endsWith('render.shape')) ? '\nA look of your own: render.picture {file: "assets/petal.png"} or render.glsl (a shader).' : '') }
  const { error, warnings } = integrity(parsed.data)
  if (error) return { ok: false, error }
  return { ok: true, doc: parsed.data, warnings: [...(parsed.notes ?? []), ...warnings], ...(parsed.input !== undefined ? { input: parsed.input } : {}) }
}

/** Parses effect file text. Never throws. */
export function parseEffect(text: string): EffectParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` }
  }
  return readEffect(raw)
}

export function isEffectPath(path: string): boolean {
  return path.toLowerCase().endsWith(EFFECT_FILE_SUFFIX)
}

export function isBuiltinEffect(ref: string): boolean {
  return ref.startsWith(BUILTIN_EFFECT_PREFIX)
}

/** The value or the middle of a range. */
export function rangeMid(range: Range): number {
  return typeof range === 'number' ? range : (range[0] + range[1]) / 2
}

export function rangeMax(range: Range): number {
  return typeof range === 'number' ? range : Math.max(range[0], range[1])
}
