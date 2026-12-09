/**
 * The settings of the inspector's Particles section, in plain words: which
 * field of the effect file each one changes, how it reads and writes it, and
 * which control shows it. Common settings first; the rest is under More.
 * Pure (no React), so the editing model is unit tested: every setting writes
 * a valid effect and reads back what it wrote.
 */
import {
  BLEND_MODES,
  EMITTER_SHAPES,
  PARTICLE_ALIGNS,
  PARTICLE_SHAPES,
  PICTURE_PLAY_MODES,
  type EffectDoc,
  type Emitter,
  type ParticleShape,
} from '@shared/effects/format'
import { docField, isPlainObject, readField, tidy, type EffectRaw, type FieldOp } from '@shared/effects/edit'
import { paletteColors, paletteOps, pictureKind } from '@shared/effects/picture'

export type Control =
  | { kind: 'slider'; min: number; max: number; step: number; unit?: string; precision?: number }
  | { kind: 'number'; min?: number; max?: number; step: number; unit?: string; precision?: number }
  | { kind: 'range'; min: number; max: number; step: number; unit?: string }
  | { kind: 'switch' }
  | { kind: 'select'; options: readonly { value: string; label: string }[] }
  | { kind: 'segmented'; options: readonly { value: string; label: string }[] }
  | { kind: 'vec3'; step: number; unit?: string }
  | { kind: 'color' }
  | { kind: 'text' }
  | { kind: 'curve'; max: number }
  | { kind: 'gradient' }
  /** An engine shape or the project's own picture (a file path), with "Your own picture…" and "Draw your own…". */
  | { kind: 'picture'; options: readonly { value: string; label: string }[] }
  /** A palette the whole effect moves onto: '' none, a built-in name or a project file. */
  | { kind: 'palette' }

export interface ParticleField {
  id: string
  /** A field of the effect itself, or of the emitter ("part") being edited. */
  scope: 'effect' | 'emitter'
  /** Where it lives in the file (for the plain cases). */
  path: readonly string[]
  label: string
  hint: string
  control: Control
  /** Under More. */
  more?: boolean
  /** Shown only when this holds. */
  when?: (emitter: Emitter, doc: EffectDoc) => boolean
  /** Reads the value in effect (default: the field at `path`, defaults filled in). */
  read?: (emitter: Emitter, doc: EffectDoc) => unknown
  /** The changes that set it (default: the field at `path`). */
  write?: (value: unknown, raw: EffectRaw, emitter: string) => FieldOp[]
}

const opt = <T extends string>(values: readonly T[], labels: Record<T, string>) => values.map((value) => ({ value, label: labels[value] }))

export const EMITTER_SHAPE_LABELS: Record<(typeof EMITTER_SHAPES)[number], string> = {
  point: 'A point',
  sphere: 'A ball',
  box: 'A box',
  cone: 'A cone',
  disc: 'A disc',
  circle: 'A ring',
  line: 'A line',
}

export const PICTURE_LABELS: Record<(typeof PARTICLE_SHAPES)[number], string> = {
  soft: 'Soft dot',
  glow: 'Glow',
  spark: 'Spark',
  streak: 'Streak',
  smoke: 'Smoke puff',
  flame: 'Flame',
  ring: 'Ring',
  star: 'Star',
  leaf: 'Leaf',
  drop: 'Drop',
  snow: 'Snowflake',
  bubble: 'Bubble',
  confetti: 'Confetti',
  square: 'Square',
  heart: 'Heart',
  cross: 'Cross',
  petal: 'Petal',
  shard: 'Shard',
}

const BLEND_LABELS: Record<(typeof BLEND_MODES)[number], string> = { add: 'Glow', normal: 'Normal' }
const ALIGN_LABELS: Record<(typeof PARTICLE_ALIGNS)[number], string> = { camera: 'The camera', velocity: 'Where they go', ground: 'Flat on the ground', upright: 'Upright' }

const PLAY_LABELS: Record<(typeof PICTURE_PLAY_MODES)[number], string> = { life: 'Over its life', random: 'One at random', fps: 'Per second' }

const hasPicture = (e: Emitter) => !!e.render.picture
const isShape = (value: unknown): value is ParticleShape => typeof value === 'string' && (PARTICLE_SHAPES as readonly string[]).includes(value)

/** The picture a part draws: its own picture's file, or the engine shape. */
export function pictureValue(e: Emitter): string {
  return e.render.picture?.file ?? e.render.shape
}

/** The changes that make a part draw an engine shape or a picture file (keeping how a picture plays). */
export function pictureOps(value: string, raw: EffectRaw, emitter: string): FieldOp[] {
  if (isShape(value)) return [set(emitter, ['render', 'shape'], value), set(emitter, ['render', 'picture'], undefined)]
  const before = readField(raw, { emitter, path: ['render', 'picture'] })
  const keep = isPlainObject(before) ? before : {}
  const next: Record<string, unknown> = { file: value }
  for (const key of ['play', 'fps', 'loop', 'tint']) if (keep[key] !== undefined) next[key] = keep[key]
  return [set(emitter, ['render', 'picture'], next)]
}

/** The palette value to write: a name or file and its colors (a project file's colors are read by the caller). */
export interface PaletteChoice {
  spec: string
  colors: readonly string[] | null
}

const hasRadius = (e: Emitter) => e.shape.type === 'sphere' || e.shape.type === 'cone' || e.shape.type === 'disc' || e.shape.type === 'circle'

const set = (emitter: string | null, path: readonly string[], value: unknown): FieldOp => ({ emitter, path, value })

function burstsOf(raw: EffectRaw, emitter: string): Record<string, unknown>[] {
  const list = readField(raw, { emitter, path: ['bursts'] })
  return Array.isArray(list) ? (list.filter(isPlainObject) as Record<string, unknown>[]) : []
}

/** Changes the first burst (making one at the start of the cycle when there is none). */
function writeBurst(field: string, value: number, raw: EffectRaw, emitter: string): FieldOp[] {
  const list = burstsOf(raw, emitter)
  const first = list[0] ?? { time: 0, count: 10 }
  return [set(emitter, ['bursts'], [{ ...first, [field]: value }, ...list.slice(1)])]
}

export const PARTICLE_FIELDS: readonly ParticleField[] = [
  // --- the effect: common
  {
    id: 'loop',
    scope: 'effect',
    path: ['loop'],
    label: 'Plays',
    hint: 'Again and again (fire, fountains) or once (explosions, hits)',
    control: { kind: 'segmented', options: [{ value: 'loop', label: 'Repeats' }, { value: 'once', label: 'Once' }] },
    read: (_e, doc) => (doc.loop ? 'loop' : 'once'),
    write: (value) => [set(null, ['loop'], value === 'loop')],
  },

  // --- the part: how many
  { id: 'rate', scope: 'emitter', path: ['rate'], label: 'Per second', hint: 'How many particles come out each second', control: { kind: 'slider', min: 0, max: 300, step: 1, precision: 0 } },
  {
    id: 'burst',
    scope: 'emitter',
    path: ['bursts'],
    label: 'Burst',
    hint: 'Particles all at once at the start of each cycle (0: none)',
    control: { kind: 'number', min: 0, max: 5000, step: 1, precision: 0 },
    read: (e) => e.bursts[0]?.count ?? 0,
    write: (value, raw, emitter) => {
      const count = Math.round(Number(value))
      if (count <= 0) return [set(emitter, ['bursts'], undefined)]
      return writeBurst('count', count, raw, emitter)
    },
  },
  // --- how long and how they move
  { id: 'lifetime', scope: 'emitter', path: ['lifetime'], label: 'Lifetime', hint: 'Seconds each particle lives (shortest to longest)', control: { kind: 'range', min: 0.01, max: 60, step: 0.05, unit: ' s' } },
  { id: 'speed', scope: 'emitter', path: ['speed'], label: 'Speed', hint: 'How fast they leave (meters per second, slowest to fastest)', control: { kind: 'range', min: 0, max: 100, step: 0.1, unit: ' m/s' } },
  { id: 'spread', scope: 'emitter', path: ['spread'], label: 'Spread', hint: 'How far they stray from their direction', control: { kind: 'slider', min: 0, max: 180, step: 1, unit: '°', precision: 0 } },
  { id: 'gravity', scope: 'emitter', path: ['forces', 'gravity'], label: 'Gravity', hint: 'Pulls them down; below 0 they rise like hot air (9.8 falls like a stone)', control: { kind: 'slider', min: -15, max: 15, step: 0.1, precision: 1 } },
  // --- how they look over their life
  { id: 'size', scope: 'emitter', path: ['size'], label: 'Size', hint: 'Particle size in meters (smallest to largest)', control: { kind: 'range', min: 0.001, max: 50, step: 0.01, unit: ' m' } },
  { id: 'sizeOverLife', scope: 'emitter', path: ['sizeOverLife'], label: 'Size change', hint: 'Size over each particle’s life: grows or shrinks from birth (left) to end (right). Drag points; click to add one, double-click one to remove it', control: { kind: 'curve', max: 3 } },
  { id: 'color', scope: 'emitter', path: ['color'], label: 'Colors', hint: 'Color over each particle’s life, from birth (left) to end (right). Click a mark to change its color, drag it to move it, click the bar to add one', control: { kind: 'gradient' } },
  { id: 'opacity', scope: 'emitter', path: ['opacity'], label: 'Fade', hint: 'How visible they are over their life, from birth (left) to end (right). Drag points; click to add one, double-click one to remove it', control: { kind: 'curve', max: 1 } },
  // --- where they come from
  { id: 'shape', scope: 'emitter', path: ['shape', 'type'], label: 'Comes from', hint: 'The shape particles start in', control: { kind: 'select', options: opt(EMITTER_SHAPES, EMITTER_SHAPE_LABELS) } },
  { id: 'radius', scope: 'emitter', path: ['shape', 'radius'], label: 'Radius', hint: 'How wide the shape is (meters)', control: { kind: 'number', min: 0, max: 1000, step: 0.05, unit: ' m', precision: 2 }, when: hasRadius },
  { id: 'angle', scope: 'emitter', path: ['shape', 'angle'], label: 'Cone angle', hint: '0 a straight jet, 90 a half ball', control: { kind: 'slider', min: 0, max: 180, step: 1, unit: '°', precision: 0 }, when: (e) => e.shape.type === 'cone' },
  { id: 'boxSize', scope: 'emitter', path: ['shape', 'size'], label: 'Box size', hint: 'Width, height and depth in meters', control: { kind: 'vec3', step: 0.1, unit: ' m' }, when: (e) => e.shape.type === 'box' },
  {
    id: 'lineLength',
    scope: 'emitter',
    path: ['shape', 'size'],
    label: 'Length',
    hint: 'How long the line is (meters, along X)',
    control: { kind: 'number', min: 0, max: 1000, step: 0.1, unit: ' m', precision: 2 },
    when: (e) => e.shape.type === 'line',
    read: (e) => e.shape.size[0],
    write: (value, _raw, emitter) => [set(emitter, ['shape', 'size'], [tidy(Number(value)), 0, 0])],
  },
  // --- the look
  {
    id: 'picture',
    scope: 'emitter',
    path: ['render', 'shape'],
    label: 'Picture',
    hint: 'What each particle looks like: a picture drawn by the engine, or your own (a pixel art document or an image)',
    control: { kind: 'picture', options: opt(PARTICLE_SHAPES, PICTURE_LABELS) },
    read: (e) => pictureValue(e),
    write: (value, raw, emitter) => pictureOps(String(value), raw, emitter),
  },
  { id: 'blend', scope: 'emitter', path: ['render', 'blend'], label: 'Mixing', hint: 'Glow adds light (fire, sparks, magic); Normal covers (smoke, dust, leaves)', control: { kind: 'segmented', options: opt(BLEND_MODES, BLEND_LABELS) } },
  { id: 'brightness', scope: 'emitter', path: ['brightness'], label: 'Brightness', hint: 'Above 1 glows (fire 4–6, sparks 8–10)', control: { kind: 'slider', min: 0, max: 12, step: 0.1, precision: 1 } },
  {
    id: 'palette',
    scope: 'effect',
    path: ['pixel', 'palette'],
    label: 'Palette',
    hint: 'Moves every color of the effect onto a palette (one step to undo); in pixel art its colors then stay on it',
    control: { kind: 'palette' },
    read: (_e, doc) => (typeof doc.pixel.palette === 'string' ? doc.pixel.palette : doc.pixel.palette ? 'colors' : ''),
    write: (value, raw) => {
      const choice: PaletteChoice = typeof value === 'string' ? { spec: value, colors: paletteColors(value) } : (value as PaletteChoice)
      if (choice.spec === 'colors') return []
      return paletteOps(raw, choice.spec || undefined, choice.colors)
    },
  },

  // --- More: the part
  { id: 'max', scope: 'emitter', path: ['max'], label: 'Most at once', hint: 'Particles alive at the same time at most', more: true, control: { kind: 'number', min: 1, max: 20000, step: 10, precision: 0 } },
  { id: 'perMeter', scope: 'emitter', path: ['ratePerMeter'], label: 'Per meter moved', hint: 'Extra particles as the object moves (trails)', more: true, control: { kind: 'number', min: 0, max: 1000, step: 1, precision: 1 } },
  {
    id: 'burstCycles',
    scope: 'emitter',
    path: ['bursts'],
    label: 'Burst repeats',
    hint: 'How many times the burst comes each cycle',
    more: true,
    control: { kind: 'number', min: 1, max: 100, step: 1, precision: 0 },
    when: (e) => e.bursts.length > 0,
    read: (e) => e.bursts[0]?.cycles ?? 1,
    write: (value, raw, emitter) => writeBurst('cycles', Math.max(1, Math.round(Number(value))), raw, emitter),
  },
  {
    id: 'burstInterval',
    scope: 'emitter',
    path: ['bursts'],
    label: 'Repeats every',
    hint: 'Seconds between repeats of the burst',
    more: true,
    control: { kind: 'number', min: 0.01, max: 60, step: 0.05, unit: ' s', precision: 2 },
    when: (e) => (e.bursts[0]?.cycles ?? 1) > 1,
    read: (e) => e.bursts[0]?.interval ?? 0.1,
    write: (value, raw, emitter) => writeBurst('interval', tidy(Number(value)), raw, emitter),
  },
  { id: 'delay', scope: 'emitter', path: ['delay'], label: 'Starts after', hint: 'Seconds into each cycle before this part starts', more: true, control: { kind: 'number', min: 0, max: 600, step: 0.05, unit: ' s', precision: 2 } },
  { id: 'direction', scope: 'emitter', path: ['direction'], label: 'Direction', hint: 'Which way they leave (Y is up); balls send them outward', more: true, control: { kind: 'vec3', step: 0.1 } },
  { id: 'velocity', scope: 'emitter', path: ['velocity'], label: 'Extra push', hint: 'Start velocity added to every particle (m/s)', more: true, control: { kind: 'vec3', step: 0.1, unit: ' m/s' } },
  { id: 'inherit', scope: 'emitter', path: ['inherit'], label: 'Takes motion', hint: 'How much of the object\'s own motion new particles take', more: true, control: { kind: 'slider', min: 0, max: 1, step: 0.01, precision: 2 } },
  { id: 'drag', scope: 'emitter', path: ['forces', 'drag'], label: 'Air drag', hint: 'How fast they lose speed', more: true, control: { kind: 'slider', min: 0, max: 10, step: 0.05, precision: 2 } },
  { id: 'wind', scope: 'emitter', path: ['forces', 'wind'], label: 'Wind', hint: 'How much the scene\'s wind carries them (1 like a leaf)', more: true, control: { kind: 'slider', min: 0, max: 4, step: 0.05, precision: 2 } },
  {
    id: 'swirl',
    scope: 'emitter',
    path: ['forces', 'turbulence'],
    label: 'Swirl',
    hint: 'Swirling motion (smoke, magic)',
    more: true,
    control: { kind: 'slider', min: 0, max: 10, step: 0.05, precision: 2 },
    read: (e) => (typeof e.forces.turbulence === 'number' ? e.forces.turbulence : e.forces.turbulence.strength),
    write: (value, raw, emitter) =>
      isPlainObject(readField(raw, { emitter, path: ['forces', 'turbulence'] }))
        ? [set(emitter, ['forces', 'turbulence', 'strength'], value)]
        : [set(emitter, ['forces', 'turbulence'], value)],
  },
  { id: 'orbit', scope: 'emitter', path: ['forces', 'orbit'], label: 'Orbit', hint: 'Spin around the object\'s up axis (degrees per second: portals, whirls)', more: true, control: { kind: 'number', min: -3600, max: 3600, step: 5, unit: '°/s', precision: 0 } },
  { id: 'rotation', scope: 'emitter', path: ['rotation'], label: 'Start turn', hint: 'How each particle is turned at birth (degrees)', more: true, control: { kind: 'range', min: -360, max: 360, step: 1, unit: '°' } },
  { id: 'spin', scope: 'emitter', path: ['spin'], label: 'Spin', hint: 'Degrees per second each particle turns', more: true, control: { kind: 'range', min: -3600, max: 3600, step: 5, unit: '°/s' } },
  { id: 'aspect', scope: 'emitter', path: ['aspect'], label: 'Width ÷ height', hint: '1 square, 2 twice as wide', more: true, control: { kind: 'number', min: 0.05, max: 20, step: 0.05, precision: 2 } },
  { id: 'flicker', scope: 'emitter', path: ['flicker'], label: 'Twinkle', hint: 'Rapid on and off', more: true, control: { kind: 'slider', min: 0, max: 1, step: 0.01, precision: 2 } },
  { id: 'align', scope: 'emitter', path: ['render', 'align'], label: 'Faces', hint: 'Which way each particle faces', more: true, control: { kind: 'select', options: opt(PARTICLE_ALIGNS, ALIGN_LABELS) } },
  { id: 'stretch', scope: 'emitter', path: ['render', 'stretch'], label: 'Stretch', hint: 'Seconds of motion each particle stretches over (rain about 0.03)', more: true, control: { kind: 'number', min: 0, max: 2, step: 0.01, unit: ' s', precision: 3 }, when: (e) => e.render.align === 'velocity' },
  { id: 'lit', scope: 'emitter', path: ['render', 'lit'], label: 'Lit by scene', hint: 'Shaded by the scene\'s light (smoke, dust)', more: true, control: { kind: 'switch' } },
  { id: 'soft', scope: 'emitter', path: ['render', 'soft'], label: 'Soft edge', hint: 'Fades out within this many meters of the ground instead of cutting into it', more: true, control: { kind: 'number', min: 0, max: 20, step: 0.05, unit: ' m', precision: 2 } },
  {
    id: 'picturePlay',
    scope: 'emitter',
    path: ['render', 'picture', 'play'],
    label: 'Frames play',
    hint: 'How the picture\'s frames play: over each particle\'s life, one frame at random for each particle, or a set number per second',
    more: true,
    control: { kind: 'segmented', options: opt(PICTURE_PLAY_MODES, PLAY_LABELS) },
    when: hasPicture,
  },
  { id: 'pictureFps', scope: 'emitter', path: ['render', 'picture', 'fps'], label: 'Frames a second', hint: 'How fast the picture\'s frames play', more: true, control: { kind: 'number', min: 0.1, max: 60, step: 1, precision: 1 }, when: (e) => e.render.picture?.play === 'fps', read: (e) => e.render.picture?.fps ?? 12 },
  { id: 'pictureLoop', scope: 'emitter', path: ['render', 'picture', 'loop'], label: 'Repeats', hint: 'Starts the frames again after the last one (each particle from its own frame), or stays on the last one', more: true, control: { kind: 'switch' }, when: (e) => e.render.picture?.play === 'fps' },
  {
    id: 'pictureTint',
    scope: 'emitter',
    path: ['render', 'picture', 'tint'],
    label: 'Takes colors',
    hint: 'The picture takes the colors over life (white art turns the effect\'s colors); off keeps the picture\'s own colors',
    more: true,
    control: { kind: 'switch' },
    when: hasPicture,
  },
  { id: 'pictureColumns', scope: 'emitter', path: ['render', 'picture', 'columns'], label: 'Frames across', hint: 'The image is a sheet of frames: how many across', more: true, control: { kind: 'number', min: 1, max: 64, step: 1, precision: 0 }, when: (e) => !!e.render.picture && pictureKind(e.render.picture.file) === 'image' },
  { id: 'pictureRows', scope: 'emitter', path: ['render', 'picture', 'rows'], label: 'Frames down', hint: 'The image is a sheet of frames: how many down', more: true, control: { kind: 'number', min: 1, max: 64, step: 1, precision: 0 }, when: (e) => !!e.render.picture && pictureKind(e.render.picture.file) === 'image' },
  {
    id: 'frames',
    scope: 'emitter',
    path: ['render', 'frames'],
    label: 'Animation',
    hint: 'How many times the picture animates over a life',
    more: true,
    control: { kind: 'number', min: 0, max: 20, step: 0.1, precision: 1 },
    when: (e) => (e.render.picture ? e.render.picture.play === 'life' : e.render.shape === 'smoke' || e.render.shape === 'flame'),
  },
  {
    id: 'space',
    scope: 'emitter',
    path: ['space'],
    label: 'When it moves',
    hint: 'Particles stay where they were born (smoke behind a torch), or move with the object (portals)',
    more: true,
    control: { kind: 'segmented', options: [{ value: 'world', label: 'Stay behind' }, { value: 'local', label: 'Move with it' }] },
  },
  {
    id: 'collide',
    scope: 'emitter',
    path: ['collide'],
    label: 'Hits ground',
    hint: 'Bounces on the terrain or the floor under the effect',
    more: true,
    control: { kind: 'switch' },
    read: (e) => !!e.collide,
    write: (value, _raw, emitter) => [set(emitter, ['collide'], value ? {} : undefined)],
  },
  { id: 'bounce', scope: 'emitter', path: ['collide', 'bounce'], label: 'Bounce', hint: '0 stops dead, 1 bounces back with all its speed', more: true, control: { kind: 'slider', min: 0, max: 1, step: 0.01, precision: 2 }, when: (e) => !!e.collide },
  { id: 'surface', scope: 'emitter', path: ['shape', 'surface'], label: 'Edge only', hint: 'Start only on the shape\'s edge (ball shell, ring rim, box faces)', more: true, control: { kind: 'switch' }, when: (e) => e.shape.type !== 'point' && e.shape.type !== 'line' },
  { id: 'offset', scope: 'emitter', path: ['shape', 'offset'], label: 'Shape offset', hint: 'Where the shape sits from the object (meters)', more: true, control: { kind: 'vec3', step: 0.05, unit: ' m' } },
  { id: 'order', scope: 'emitter', path: ['render', 'order'], label: 'Draw order', hint: 'Higher draws on top of other effects', more: true, control: { kind: 'number', min: -100, max: 100, step: 1, precision: 0 } },

  // --- More: the effect
  { id: 'duration', scope: 'effect', path: ['duration'], label: 'Cycle', hint: 'Seconds of one cycle (bursts and delays count from its start)', more: true, control: { kind: 'number', min: 0.05, max: 600, step: 0.1, unit: ' s', precision: 2 } },
  { id: 'prewarm', scope: 'effect', path: ['prewarm'], label: 'Already going', hint: 'Starts as if it had been playing a while (fire is already burning)', more: true, control: { kind: 'switch' } },
  {
    id: 'pixelFps',
    scope: 'effect',
    path: ['pixel', 'fps'],
    label: 'Pixel steps',
    hint: 'In pixel art, particles move and animate in steps, like hand-drawn effects (12 a second is classic)',
    more: true,
    control: { kind: 'select', options: [{ value: '0', label: 'Smooth' }, { value: '24', label: '24 a second' }, { value: '12', label: '12 a second' }, { value: '8', label: '8 a second' }, { value: '6', label: '6 a second' }] },
    read: (_e, doc) => String(doc.pixel.fps ?? 0),
    write: (value) => [set(null, ['pixel', 'fps'], Number(value) > 0 ? Number(value) : undefined)],
  },
  {
    id: 'light',
    scope: 'effect',
    path: ['light'],
    label: 'Light',
    hint: 'A light the effect gives off',
    more: true,
    control: { kind: 'switch' },
    read: (_e, doc) => !!doc.light,
    write: (value, raw) => [set(null, ['light'], value ? { color: typeof raw.color === 'string' ? raw.color : '#ffffff' } : undefined)],
  },
  { id: 'lightColor', scope: 'effect', path: ['light', 'color'], label: 'Light color', hint: 'The color of its light', more: true, control: { kind: 'color' }, when: (_e, doc) => !!doc.light },
  { id: 'lightIntensity', scope: 'effect', path: ['light', 'intensity'], label: 'Light strength', hint: 'How bright its light is', more: true, control: { kind: 'slider', min: 0, max: 40, step: 0.1, precision: 1 }, when: (_e, doc) => !!doc.light },
  { id: 'lightRange', scope: 'effect', path: ['light', 'range'], label: 'Light reach', hint: 'Meters its light reaches', more: true, control: { kind: 'number', min: 0.1, max: 500, step: 0.5, unit: ' m', precision: 1 }, when: (_e, doc) => !!doc.light },
  { id: 'lightFlicker', scope: 'effect', path: ['light', 'flicker'], label: 'Light flicker', hint: '0 steady, 1 flickers strongly (fire)', more: true, control: { kind: 'slider', min: 0, max: 1, step: 0.01, precision: 2 }, when: (_e, doc) => !!doc.light },
  { id: 'mainColor', scope: 'effect', path: ['color'], label: 'Main color', hint: 'The color the Effect section\'s Color recolors from', more: true, control: { kind: 'color' } },
  { id: 'extent', scope: 'effect', path: ['extent'], label: 'Size across', hint: 'How big it is in meters (for framing and previews)', more: true, control: { kind: 'number', min: 0.05, max: 1000, step: 0.1, unit: ' m', precision: 2 } },
  { id: 'name', scope: 'effect', path: ['name'], label: 'Name', hint: 'The effect\'s name', more: true, control: { kind: 'text' } },
]

/** The setting's value in effect for a part of the effect. */
export function fieldValue(field: ParticleField, doc: EffectDoc, emitter: Emitter): unknown {
  if (field.read) return field.read(emitter, doc)
  return docField(doc, { emitter: field.scope === 'effect' ? null : emitter.name, path: field.path })
}

/** The changes that set the setting to `value` for the part called `emitter`. */
export function fieldOps(field: ParticleField, value: unknown, raw: EffectRaw, emitter: string): FieldOp[] {
  if (field.write) return field.write(value, raw, emitter)
  const v = typeof value === 'number' ? tidy(value, 4) : value
  return [set(field.scope === 'effect' ? null : emitter, field.path, v)]
}

const fmt = (value: unknown): string => {
  if (typeof value === 'number') return String(tidy(value, 3))
  if (typeof value === 'boolean') return value ? 'on' : 'off'
  if (typeof value === 'string') return value.length > 24 ? `${value.slice(0, 24)}…` : value
  if (Array.isArray(value) && value.length <= 3 && value.every((v) => typeof v === 'number')) return value.map((v) => tidy(v as number, 3)).join('–')
  return ''
}

/** The undo label (also what Claude is told the user changed by hand): "flames: per second 60". */
export function fieldLabel(field: ParticleField, value: unknown, emitter: string | null): string {
  const c = field.control
  const shown =
    c.kind === 'select' || c.kind === 'segmented' || c.kind === 'picture'
      ? (c.options.find((o) => o.value === value)?.label ?? (typeof value === 'string' ? (value.split('/').pop() ?? value) : fmt(value)))
      : c.kind === 'palette'
        ? (typeof value === 'string' ? value : (value as PaletteChoice | null)?.spec) || 'own colors'
        : fmt(value)
  const what = `${field.label.toLowerCase()}${shown ? ` ${shown}` : ''}`
  return `Effect ${field.scope === 'emitter' && emitter ? `${emitter}: ` : ''}${what}`
}

/** The settings shown for this part now (common or More). */
export function visibleFields(doc: EffectDoc, emitter: Emitter, more: boolean): ParticleField[] {
  return PARTICLE_FIELDS.filter((f) => !!f.more === more && (!f.when || f.when(emitter, doc)))
}
