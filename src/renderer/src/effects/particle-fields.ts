/**
 * The settings of an effect file in plain words: which field each one
 * changes, how it reads and writes it, which control shows it, and where it
 * shows. Pure (no React), so the editing model is unit tested: every setting
 * writes a valid effect and reads back what it wrote.
 *
 * Two places show them:
 *   - the inspector's Particles section: the `simple` settings (about six),
 *     the rest of the plain ones under More, and "Open in workbench";
 *   - the effect workbench: every setting, in named groups (`group`): the
 *     part's common settings on top, then How many, Where they start,
 *     Movement, Look, Colors, Trail, Hits the ground; for the effect itself
 *     Effect, Light and Pixel art. Lists (bursts, chains between parts) have
 *     their own editors there (workbench/).
 *
 * A setting added here (with a group) shows in the workbench by itself.
 */
import {
  BLEND_MODES,
  EFFECT_CATEGORIES,
  EFFECT_PROPS,
  EMITTER_SHAPES,
  GROUND_2D_MODES,
  partKind,
  type PartKind,
  PARTICLE_ALIGNS,
  PARTICLE_SHAPES,
  PICTURE_PLAY_MODES,
  type EffectDoc,
  type Emitter,
  type ParticleShape,
} from '@shared/effects/format'
import { CATEGORY_LABELS } from '@shared/effects/library'
import { DISTORT_KIND_LABELS, DISTORT_KINDS } from '@shared/effects/distort'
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
  /** A longer text: code. */
  | { kind: 'code'; placeholder?: string }
  | { kind: 'curve'; max: number }
  | { kind: 'gradient' }
  /** An engine shape or the project's own picture (a file path), with "Your own picture…" and "Draw your own…". */
  | { kind: 'picture'; options: readonly { value: string; label: string }[] }
  /** A palette the whole effect moves onto: '' none, a built-in name or a project file. */
  | { kind: 'palette' }
  /** A short list of colors (each particle picks one). */
  | { kind: 'colors' }
  /** Any of these, on or off (a list of the chosen values). */
  | { kind: 'flags'; options: readonly { value: string; label: string }[] }
  /** A sound ('' none): built-in or the project's. */
  | { kind: 'sound' }
  /** Short words (the effect's tags): chips with a field to add one. */
  | { kind: 'tags' }

/**
 * Where a setting shows in the workbench: `common` on top of a part; named
 * groups after it. `effect`, `light` and `pixel` are settings of the whole effect.
 */
export const FIELD_GROUPS = ['common', 'beam', 'ribbon', 'bend', 'amount', 'start', 'motion', 'look', 'color', 'trail', 'ground', 'effect', 'light', 'pixel', 'plane'] as const
export type FieldGroup = (typeof FIELD_GROUPS)[number]

/** Workbench group titles (sentence case, plain words). */
export const GROUP_TITLES: Record<FieldGroup, string> = {
  common: 'Part',
  beam: 'Beam',
  ribbon: 'Trail of its path',
  bend: 'Bend',
  amount: 'How many',
  start: 'Where they start',
  motion: 'Movement',
  look: 'Look',
  color: 'Colors',
  trail: 'Trail',
  ground: 'Hits the ground',
  effect: 'Effect',
  light: 'Light',
  pixel: 'Pixel art',
  plane: 'Ground in 2D',
}

export interface ParticleField {
  id: string
  /** A field of the effect itself, or of the emitter ("part") being edited. */
  scope: 'effect' | 'emitter'
  /** Where it lives in the file (for the plain cases). */
  path: readonly string[]
  label: string
  hint: string
  control: Control
  /** Where it shows in the workbench. */
  group: FieldGroup
  /** The kinds of part it belongs to (part settings; default particles only). */
  kinds?: readonly PartKind[]
  /** The inspector's first view (the rest is under More); a function decides per part. */
  simple?: boolean | ((emitter: Emitter, doc: EffectDoc) => boolean)
  /** Shows only in the inspector (the workbench has a fuller editor for it) or only in the workbench. */
  only?: 'inspector' | 'workbench'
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
  picture: 'Its own picture',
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
const PROP_LABELS: Record<(typeof EFFECT_PROPS)[number], string> = { logs: 'Logs', stones: 'Stones', torch: 'Torch stick', brazier: 'Brazier' }

const PLAY_LABELS: Record<(typeof PICTURE_PLAY_MODES)[number], string> = { life: 'Over its life', random: 'One at random', fps: 'Per second' }

const hasPicture = (e: Emitter) => !!e.render.picture
const ALL_KINDS: readonly PartKind[] = ['particles', 'beam', 'ribbon', 'distort']
/** Parts that draw (bends only move the picture: no colors, mixing or brightness). */
const DRAWING: readonly PartKind[] = ['particles', 'beam', 'ribbon']
const PARTS_AND_BEAMS: readonly PartKind[] = ['particles', 'beam', 'distort']
/** Parts whose particles move (particles and bends). */
const MOVING: readonly PartKind[] = ['particles', 'distort']
const BEAM: readonly PartKind[] = ['beam']
const RIBBON: readonly PartKind[] = ['ribbon']
const BEND: readonly PartKind[] = ['distort']
const KIND_LABELS: Record<PartKind, string> = { particles: 'Particles', beam: 'A beam to a target', ribbon: 'A trail of its path', distort: 'A bend of the picture' }
const isPicture = (e: Emitter) => e.shape.type === 'picture'
const bendIs = (...kinds: string[]) => (e: Emitter) => !!e.distort && kinds.includes(e.distort.kind)

/** The changes that make a part draw particles, a beam or the trail of its path (a new trail fades along its length). */
export function kindOps(kind: PartKind, raw: EffectRaw, emitter: string): FieldOp[] {
  const ops: FieldOp[] = [
    set(emitter, ['beam'], kind === 'beam' ? (readField(raw, { emitter, path: ['beam'] }) ?? {}) : undefined),
    set(emitter, ['ribbon'], kind === 'ribbon' ? (readField(raw, { emitter, path: ['ribbon'] }) ?? {}) : undefined),
    set(emitter, ['distort'], kind === 'distort' ? (readField(raw, { emitter, path: ['distort'] }) ?? {}) : undefined),
  ]
  // A bend or a beam does not come from the object's picture (pieces are particles).
  if (kind !== 'particles' && readField(raw, { emitter, path: ['shape', 'type'] }) === 'picture') ops.push(set(emitter, ['shape', 'type'], 'point'))
  if (kind === 'ribbon' && readField(raw, { emitter, path: ['opacity'] }) === undefined) ops.push(set(emitter, ['opacity'], [1, 0]))
  // A beam starts as one beam each cycle (a stream of particles would be a stream of beams).
  if (kind === 'beam' && readField(raw, { emitter, path: ['beam'] }) === undefined) ops.push(set(emitter, ['rate'], 0), set(emitter, ['bursts'], [{ time: 0, count: 1 }]), set(emitter, ['max'], 4))
  return ops
}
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
  for (const key of ['play', 'fps', 'loop', 'tint', 'pixelOnly']) if (keep[key] !== undefined) next[key] = keep[key]
  // The engine's own pictures are drawn in grays to take the part's colors.
  if (pictureKind(value) === 'builtin' && next.tint === undefined) next.tint = true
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

const turbulenceStrength = (e: Emitter) => (typeof e.forces.turbulence === 'number' ? e.forces.turbulence : e.forces.turbulence.strength)

/** Writes one field of the turbulence, turning a plain strength into `{ strength, scale, speed }` when needed. */
function writeTurbulence(key: 'strength' | 'scale' | 'speed', value: unknown, raw: EffectRaw, emitter: string): FieldOp[] {
  const now = readField(raw, { emitter, path: ['forces', 'turbulence'] })
  if (isPlainObject(now)) return [set(emitter, ['forces', 'turbulence', key], value)]
  if (key === 'strength') return [set(emitter, ['forces', 'turbulence'], value)]
  return [set(emitter, ['forces', 'turbulence'], { strength: typeof now === 'number' ? now : 0, [key]: value })]
}

/** Loops: a stream (per second) is what people change; one-shots: their burst. */
const burstFirst = (e: Emitter) => e.rate === 0 && e.bursts.length > 0

export const PARTICLE_FIELDS: readonly ParticleField[] = [
  // --- the effect: how it plays (the inspector's first row)
  {
    id: 'loop',
    scope: 'effect',
    path: ['loop'],
    label: 'Plays',
    hint: 'Again and again (fire, fountains) or once (explosions, hits)',
    group: 'effect',
    simple: true,
    control: { kind: 'segmented', options: [{ value: 'loop', label: 'Repeats' }, { value: 'once', label: 'Once' }] },
    read: (_e, doc) => (doc.loop ? 'loop' : 'once'),
    write: (value) => [set(null, ['loop'], value === 'loop')],
  },

  // --- a part: what it draws
  {
    id: 'kind',
    kinds: ALL_KINDS,
    scope: 'emitter',
    path: ['beam'],
    label: 'Draws',
    hint: 'Particles; a beam from the object to a target (lasers, lightning, loot beams); a trail along the path the object moves (dashes, sword swings, comets); or a bend of the picture behind it (heat haze, shockwaves, portals)',
    group: 'common',
    only: 'workbench',
    // Four kinds do not fit side by side in the panel: a list.
    control: { kind: 'select', options: (['particles', 'beam', 'ribbon', 'distort'] as const).map((value) => ({ value, label: KIND_LABELS[value] })) },
    // Parts started by other parts draw particles or bends (a beam or a trail starts with the effect).
    when: (e, doc) => !doc.emitters.some((p) => p.subEmitters.some((s) => s.emitter === e.name)),
    read: (e) => partKind(e),
    write: (value, raw, emitter) => kindOps(value as PartKind, raw, emitter),
  },
  {
    id: 'kindStarted',
    kinds: MOVING,
    scope: 'emitter',
    path: ['distort'],
    label: 'Draws',
    hint: 'Particles, or bends of the picture behind them (a shockwave where a rocket bursts)',
    group: 'common',
    only: 'workbench',
    control: { kind: 'select', options: (['particles', 'distort'] as const).map((value) => ({ value, label: KIND_LABELS[value] })) },
    when: (e, doc) => doc.emitters.some((p) => p.subEmitters.some((s) => s.emitter === e.name)),
    read: (e) => partKind(e),
    write: (value, raw, emitter) => kindOps(value as PartKind, raw, emitter),
  },
  {
    id: 'bendKind',
    kinds: BEND,
    scope: 'emitter',
    path: ['distort', 'kind'],
    label: 'Bend',
    hint: 'Heat haze shimmers and rises (fire, lava, hot sand); a shockwave is a ring that pushes the picture outward; a swirl turns it round the middle (portals); wobble is slow waves (under water, dreams)',
    group: 'common',
    simple: true,
    control: { kind: 'select', options: opt(DISTORT_KINDS, DISTORT_KIND_LABELS) },
  },
  {
    id: 'bendStrength',
    kinds: BEND,
    scope: 'emitter',
    path: ['distort', 'strength'],
    label: 'Strength',
    hint: 'How far the picture moves at most (meters), times the fade over life. In pixel art it moves whole art pixels: at 16 px a meter 0.07 is one pixel',
    group: 'common',
    simple: true,
    control: { kind: 'slider', min: 0, max: 1, step: 0.005, unit: ' m', precision: 3 },
  },
  { id: 'beamWidth', kinds: BEAM, scope: 'emitter', path: ['size'], label: 'Width', hint: 'How wide each beam is (meters, narrowest to widest beam)', group: 'common', simple: true, control: { kind: 'range', min: 0.001, max: 20, step: 0.01, unit: ' m' } },
  { id: 'ribbonWidth', kinds: RIBBON, scope: 'emitter', path: ['size'], label: 'Width', hint: 'How wide the trail is at the object (meters)', group: 'common', simple: true, control: { kind: 'range', min: 0.001, max: 20, step: 0.01, unit: ' m' } },
  { id: 'ribbonColor', kinds: RIBBON, scope: 'emitter', path: ['color'], label: 'Colors along', hint: 'The trail’s colors from the object (left) to its end (right)', group: 'common', simple: true, control: { kind: 'gradient' } },
  { id: 'ribbonFade', kinds: RIBBON, scope: 'emitter', path: ['opacity'], label: 'Fade along', hint: 'How visible the trail is from the object (left) to its end (right)', group: 'common', simple: true, control: { kind: 'curve', max: 1 } },
  { id: 'ribbonWidthAlong', kinds: RIBBON, scope: 'emitter', path: ['sizeOverLife'], label: 'Width along', hint: 'How wide the trail is from the object (left) to its end (right), times its width', group: 'common', control: { kind: 'curve', max: 3 } },

  // --- a part: the common settings
  { id: 'rate', kinds: PARTS_AND_BEAMS, scope: 'emitter', path: ['rate'], label: 'Per second', hint: 'How many particles come out each second', group: 'common', simple: (e) => !burstFirst(e), control: { kind: 'slider', min: 0, max: 300, step: 1, precision: 0 } },
  {
    id: 'burst',
    kinds: PARTS_AND_BEAMS,
    scope: 'emitter',
    path: ['bursts'],
    label: 'Burst',
    hint: 'Particles all at once at the start of each cycle (0: none)',
    group: 'amount',
    only: 'inspector',
    simple: burstFirst,
    control: { kind: 'number', min: 0, max: 5000, step: 1, precision: 0 },
    read: (e) => e.bursts[0]?.count ?? 0,
    write: (value, raw, emitter) => {
      const count = Math.round(Number(value))
      if (count <= 0) return [set(emitter, ['bursts'], undefined)]
      return writeBurst('count', count, raw, emitter)
    },
  },
  { id: 'lifetime', kinds: PARTS_AND_BEAMS, scope: 'emitter', path: ['lifetime'], label: 'Lifetime', hint: 'Seconds each particle lives (shortest to longest)', group: 'common', simple: true, control: { kind: 'range', min: 0.01, max: 60, step: 0.05, unit: ' s' } },
  { id: 'speed', kinds: MOVING, scope: 'emitter', path: ['speed'], label: 'Speed', hint: 'How fast they leave (meters per second, slowest to fastest)', group: 'common', control: { kind: 'range', min: 0, max: 100, step: 0.1, unit: ' m/s' } },
  { id: 'spread', kinds: MOVING, scope: 'emitter', path: ['spread'], label: 'Spread', hint: 'How far they stray from their direction', group: 'common', control: { kind: 'slider', min: 0, max: 180, step: 1, unit: '°', precision: 0 } },
  { id: 'gravity', kinds: MOVING, scope: 'emitter', path: ['forces', 'gravity'], label: 'Gravity', hint: 'Pulls them down; below 0 they rise like hot air (9.8 falls like a stone)', group: 'common', control: { kind: 'slider', min: -15, max: 15, step: 0.1, precision: 1 } },
  {
    id: 'swirl',
    kinds: MOVING,
    scope: 'emitter',
    path: ['forces', 'turbulence'],
    label: 'Swirl',
    hint: 'Swirling motion (smoke, magic)',
    group: 'common',
    simple: true,
    control: { kind: 'slider', min: 0, max: 10, step: 0.05, precision: 2 },
    read: turbulenceStrength,
    write: (value, raw, emitter) => writeTurbulence('strength', value, raw, emitter),
  },
  { id: 'size', kinds: MOVING, scope: 'emitter', path: ['size'], label: 'Size', hint: 'Particle size in meters (smallest to largest)', group: 'common', simple: true, control: { kind: 'range', min: 0.001, max: 50, step: 0.01, unit: ' m' } },
  { id: 'sizeOverLife', kinds: PARTS_AND_BEAMS, scope: 'emitter', path: ['sizeOverLife'], label: 'Size change', hint: 'Size over each particle’s life: grows or shrinks from birth (left) to end (right). Drag points; click to add one, double-click one to remove it', group: 'common', control: { kind: 'curve', max: 3 } },
  { id: 'color', kinds: ['particles', 'beam'], scope: 'emitter', path: ['color'], label: 'Colors', hint: 'Color over each particle’s life, from birth (left) to end (right). Click a mark to change its color, drag it to move it, click the bar to add one', group: 'common', simple: true, control: { kind: 'gradient' } },
  { id: 'opacity', kinds: PARTS_AND_BEAMS, scope: 'emitter', path: ['opacity'], label: 'Fade', hint: 'How visible they are over their life, from birth (left) to end (right). Drag points; click to add one, double-click one to remove it', group: 'common', control: { kind: 'curve', max: 1 } },
  {
    id: 'picture',
    scope: 'emitter',
    path: ['render', 'shape'],
    label: 'Picture',
    hint: 'What each particle looks like: a picture drawn by the engine, or your own (a pixel art document or an image)',
    group: 'common',
    simple: true,
    control: { kind: 'picture', options: opt(PARTICLE_SHAPES, PICTURE_LABELS) },
    read: (e) => pictureValue(e),
    write: (value, raw, emitter) => pictureOps(String(value), raw, emitter),
  },
  { id: 'glsl', scope: 'emitter', path: ['render', 'glsl'], label: 'Own shader', hint: 'Code that draws each particle instead of the picture. Claude can write one; empty it to go back to the picture', group: 'look', only: 'workbench', control: { kind: 'code', placeholder: 'vec4 particle(vec2 uv, float life, float random, float age) { … }' }, read: (e) => e.render.glsl ?? '', write: (value, _raw, emitter) => [set(emitter, ['render', 'glsl'], String(value ?? '').trim() || undefined)] },
  { id: 'blend', kinds: DRAWING, scope: 'emitter', path: ['render', 'blend'], label: 'Mixing', hint: 'Glow adds light (fire, sparks, magic); Normal covers (smoke, dust, leaves)', group: 'common', control: { kind: 'segmented', options: opt(BLEND_MODES, BLEND_LABELS) } },
  { id: 'brightness', kinds: DRAWING, scope: 'emitter', path: ['brightness'], label: 'Brightness', hint: 'Above 1 glows (fire 4–6, sparks 8–10)', group: 'common', control: { kind: 'slider', min: 0, max: 12, step: 0.1, precision: 1 } },

  // --- Beam
  { id: 'beamTo', kinds: BEAM, scope: 'emitter', path: ['beam', 'to'], label: 'Ends at', hint: 'Where it goes when nothing aims it: a point from the object (meters, Y up). Game code or the object’s target aims it at something', group: 'beam', control: { kind: 'vec3', step: 0.1, unit: ' m' } },
  { id: 'beamJag', kinds: BEAM, scope: 'emitter', path: ['beam', 'jag'], label: 'Jagged', hint: 'How far it strays sideways at most (meters): 0 straight like a laser, 0.2–0.6 lightning', group: 'beam', control: { kind: 'slider', min: 0, max: 2, step: 0.01, unit: ' m', precision: 2 } },
  { id: 'beamSegments', kinds: BEAM, scope: 'emitter', path: ['beam', 'segments'], label: 'Bends', hint: 'Straight pieces along it: more pieces bend in more places', group: 'beam', control: { kind: 'number', min: 1, max: 64, step: 1, precision: 0 } },
  { id: 'beamRejag', kinds: BEAM, scope: 'emitter', path: ['beam', 'rejag'], label: 'New shape', hint: 'A new jagged shape this many times a second (lightning flickers; 0 keeps one shape)', group: 'beam', control: { kind: 'slider', min: 0, max: 60, step: 1, unit: '/s', precision: 0 } },
  {
    id: 'beamForks',
    kinds: BEAM,
    scope: 'emitter',
    path: ['beam', 'branches'],
    label: 'Forks',
    hint: 'Smaller forks off the beam (lightning)',
    group: 'beam',
    control: { kind: 'switch' },
    read: (e) => !!e.beam?.branches,
    write: (value, _raw, emitter) => [set(emitter, ['beam', 'branches'], value ? {} : undefined)],
  },
  { id: 'beamForkCount', kinds: BEAM, scope: 'emitter', path: ['beam', 'branches', 'count'], label: 'How many forks', hint: 'Forks on each beam', group: 'beam', control: { kind: 'number', min: 0, max: 8, step: 1, precision: 0 }, when: (e) => !!e.beam?.branches },
  { id: 'beamForkLength', kinds: BEAM, scope: 'emitter', path: ['beam', 'branches', 'length'], label: 'Fork length', hint: 'How long a fork is, as a share of the beam', group: 'beam', control: { kind: 'slider', min: 0.02, max: 1, step: 0.01, precision: 2 }, when: (e) => !!e.beam?.branches },
  { id: 'beamForkSpread', kinds: BEAM, scope: 'emitter', path: ['beam', 'branches', 'spread'], label: 'Fork angle', hint: 'How far forks turn away from the beam', group: 'beam', control: { kind: 'slider', min: 0, max: 90, step: 1, unit: '°', precision: 0 }, when: (e) => !!e.beam?.branches },
  { id: 'beamWidthAlong', kinds: BEAM, scope: 'emitter', path: ['beam', 'widthOverLength'], label: 'Width along', hint: 'How wide it is from the object (left) to the target (right), times its width', group: 'beam', control: { kind: 'curve', max: 3 } },
  {
    id: 'beamOwnColors',
    kinds: BEAM,
    scope: 'emitter',
    path: ['beam', 'colorOverLength'],
    label: 'Colors along',
    hint: 'Colors change from the object to the target too (mixed with its colors over its life)',
    group: 'beam',
    control: { kind: 'switch' },
    read: (e) => e.beam?.colorOverLength !== undefined,
    write: (value, _raw, emitter) => [set(emitter, ['beam', 'colorOverLength'], value ? ['#ffffff', '#ffffff'] : undefined)],
  },
  { id: 'beamColors', kinds: BEAM, scope: 'emitter', path: ['beam', 'colorOverLength'], label: 'Along it', hint: 'Its colors from the object (left) to the target (right)', group: 'beam', control: { kind: 'gradient' }, when: (e) => e.beam?.colorOverLength !== undefined },
  { id: 'beamGlow', kinds: BEAM, scope: 'emitter', path: ['beam', 'glow'], label: 'Glow', hint: 'A soft glow around its core, times its width (0 none); in pixel art a rim in its last color', group: 'beam', control: { kind: 'slider', min: 0, max: 8, step: 0.1, precision: 1 } },
  { id: 'beamGrow', kinds: BEAM, scope: 'emitter', path: ['beam', 'grow'], label: 'Grows in', hint: 'Seconds it takes to reach the target from the object (0 at once)', group: 'beam', control: { kind: 'number', min: 0, max: 10, step: 0.05, unit: ' s', precision: 2 } },

  // --- Bend
  { id: 'bendScale', kinds: BEND, scope: 'emitter', path: ['distort', 'scale'], label: 'Ripple size', hint: 'How big the ripples are (meters)', group: 'bend', control: { kind: 'slider', min: 0.02, max: 4, step: 0.01, unit: ' m', precision: 2 }, when: bendIs('haze', 'wobble') },
  { id: 'bendSpeed', kinds: BEND, scope: 'emitter', path: ['distort', 'speed'], label: 'Ripple speed', hint: 'How fast the ripples move (the swirl’s shimmer)', group: 'bend', control: { kind: 'slider', min: 0, max: 8, step: 0.05, precision: 2 }, when: bendIs('haze', 'wobble', 'swirl') },
  { id: 'bendRing', kinds: BEND, scope: 'emitter', path: ['distort', 'ring'], label: 'Ring width', hint: 'How wide the ring is, as a share of its radius', group: 'bend', control: { kind: 'slider', min: 0.02, max: 1, step: 0.01, precision: 2 }, when: bendIs('shockwave') },
  { id: 'bendSoft', kinds: BEND, scope: 'emitter', path: ['distort', 'soft'], label: 'Soft edge', hint: 'How softly it fades out toward its edge (0 a hard edge, 1 from the middle)', group: 'bend', control: { kind: 'slider', min: 0, max: 1, step: 0.01, precision: 2 } },
  { id: 'bendSplit', kinds: BEND, scope: 'emitter', path: ['distort', 'split'], label: 'Color split', hint: 'Colors split apart where it bends: a shockwave’s rainbow edge (0 none)', group: 'bend', control: { kind: 'slider', min: 0, max: 1, step: 0.01, precision: 2 } },

  // --- Trail of its path
  { id: 'ribbonLength', kinds: RIBBON, scope: 'emitter', path: ['ribbon', 'length'], label: 'Trail length', hint: 'Seconds of its path the trail keeps (a longer trail)', group: 'ribbon', control: { kind: 'number', min: 0.02, max: 10, step: 0.02, unit: ' s', precision: 2 } },
  { id: 'ribbonMinSpeed', kinds: RIBBON, scope: 'emitter', path: ['ribbon', 'minSpeed'], label: 'Shows from', hint: 'It draws only while the object moves at least this fast: a dash shows, walking does not (0 always)', group: 'ribbon', control: { kind: 'number', min: 0, max: 500, step: 0.5, unit: ' m/s', precision: 1 } },
  { id: 'ribbonPoints', kinds: RIBBON, scope: 'emitter', path: ['ribbon', 'points'], label: 'Smoothness', hint: 'Points along it (fast swings want more; more costs a little more)', group: 'ribbon', control: { kind: 'number', min: 3, max: 64, step: 1, precision: 0 } },
  {
    id: 'ribbonBand',
    kinds: RIBBON,
    scope: 'emitter',
    path: ['ribbon', 'edge'],
    label: 'A band',
    hint: 'A band from the object to a second point instead of a line: the sweep of a blade',
    group: 'ribbon',
    control: { kind: 'switch' },
    read: (e) => e.ribbon?.edge !== undefined,
    write: (value, _raw, emitter) => [set(emitter, ['ribbon', 'edge'], value ? [0, 0.9, 0] : undefined)],
  },
  { id: 'ribbonEdge', kinds: RIBBON, scope: 'emitter', path: ['ribbon', 'edge'], label: 'Band to', hint: 'The band’s other edge: a point from the object (meters), like a blade’s tip', group: 'ribbon', control: { kind: 'vec3', step: 0.05, unit: ' m' }, when: (e) => e.ribbon?.edge !== undefined },

  // --- How many
  { id: 'perMeter', kinds: MOVING, scope: 'emitter', path: ['ratePerMeter'], label: 'Per meter moved', hint: 'Extra particles as the object moves (trails)', group: 'amount', control: { kind: 'number', min: 0, max: 1000, step: 1, precision: 1 } },
  { id: 'max', kinds: PARTS_AND_BEAMS, scope: 'emitter', path: ['max'], label: 'Most at once', hint: 'Particles alive at the same time at most', group: 'amount', control: { kind: 'number', min: 1, max: 20000, step: 10, precision: 0 } },
  {
    id: 'burstCycles',
    kinds: PARTS_AND_BEAMS,
    scope: 'emitter',
    path: ['bursts'],
    label: 'Burst repeats',
    hint: 'How many times the burst comes each cycle',
    group: 'amount',
    only: 'inspector',
    control: { kind: 'number', min: 1, max: 100, step: 1, precision: 0 },
    when: (e) => e.bursts.length > 0,
    read: (e) => e.bursts[0]?.cycles ?? 1,
    write: (value, raw, emitter) => writeBurst('cycles', Math.max(1, Math.round(Number(value))), raw, emitter),
  },
  {
    id: 'burstInterval',
    kinds: PARTS_AND_BEAMS,
    scope: 'emitter',
    path: ['bursts'],
    label: 'Repeats every',
    hint: 'Seconds between repeats of the burst',
    group: 'amount',
    only: 'inspector',
    control: { kind: 'number', min: 0.01, max: 60, step: 0.05, unit: ' s', precision: 2 },
    when: (e) => (e.bursts[0]?.cycles ?? 1) > 1,
    read: (e) => e.bursts[0]?.interval ?? 0.1,
    write: (value, raw, emitter) => writeBurst('interval', tidy(Number(value)), raw, emitter),
  },
  { id: 'delay', kinds: ALL_KINDS, scope: 'emitter', path: ['delay'], label: 'Starts after', hint: 'Seconds into each cycle before this part starts', group: 'amount', control: { kind: 'number', min: 0, max: 600, step: 0.05, unit: ' s', precision: 2 } },
  {
    id: 'partStops',
    kinds: ALL_KINDS,
    scope: 'emitter',
    path: ['duration'],
    label: 'Stops early',
    hint: 'This part stops coming out before the cycle ends (off: it comes out the whole cycle)',
    group: 'amount',
    only: 'workbench',
    control: { kind: 'switch' },
    read: (e) => e.duration !== undefined,
    write: (value, raw, emitter) => {
      const cycle = typeof raw.duration === 'number' ? raw.duration : 2
      return [set(emitter, ['duration'], value ? tidy(Math.max(0.05, cycle / 2), 2) : undefined)]
    },
  },
  { id: 'partDuration', kinds: ALL_KINDS, scope: 'emitter', path: ['duration'], label: 'Comes out for', hint: 'Seconds this part comes out in each cycle (after it starts)', group: 'amount', only: 'workbench', control: { kind: 'number', min: 0, max: 600, step: 0.05, unit: ' s', precision: 2 }, when: (e) => e.duration !== undefined },

  // --- Where they start
  { id: 'shape', kinds: MOVING, scope: 'emitter', path: ['shape', 'type'], label: 'Comes from', hint: 'The shape particles start in', group: 'start', control: { kind: 'select', options: opt(EMITTER_SHAPES, EMITTER_SHAPE_LABELS) } },
  { id: 'radius', kinds: MOVING, scope: 'emitter', path: ['shape', 'radius'], label: 'Radius', hint: 'How wide the shape is (meters)', group: 'start', control: { kind: 'number', min: 0, max: 1000, step: 0.05, unit: ' m', precision: 2 }, when: hasRadius },
  { id: 'angle', kinds: MOVING, scope: 'emitter', path: ['shape', 'angle'], label: 'Cone angle', hint: '0 a straight jet, 90 a half ball', group: 'start', control: { kind: 'slider', min: 0, max: 180, step: 1, unit: '°', precision: 0 }, when: (e) => e.shape.type === 'cone' },
  { id: 'boxSize', kinds: MOVING, scope: 'emitter', path: ['shape', 'size'], label: 'Box size', hint: 'Width, height and depth in meters', group: 'start', control: { kind: 'vec3', step: 0.1, unit: ' m' }, when: (e) => e.shape.type === 'box' },
  {
    id: 'lineLength',
    kinds: MOVING,
    scope: 'emitter',
    path: ['shape', 'size'],
    label: 'Length',
    hint: 'How long the line is (meters, along X)',
    group: 'start',
    control: { kind: 'number', min: 0, max: 1000, step: 0.1, unit: ' m', precision: 2 },
    when: (e) => e.shape.type === 'line',
    read: (e) => e.shape.size[0],
    write: (value, _raw, emitter) => [set(emitter, ['shape', 'size'], [tidy(Number(value)), 0, 0])],
  },
  { id: 'surface', kinds: MOVING, scope: 'emitter', path: ['shape', 'surface'], label: 'Edge only', hint: 'Start only on the shape\'s edge (ball shell, ring rim, box faces)', group: 'start', control: { kind: 'switch' }, when: (e) => e.shape.type !== 'point' && e.shape.type !== 'line' },
  {
    id: 'pieceSize',
    scope: 'emitter',
    path: ['shape', 'chunk'],
    label: 'Piece size',
    hint: 'Art pixels per piece: every pixel, or blocks of pixels (automatic: every pixel of pixel art, blobs of painted art, bigger when the picture has more pixels than “Most at once”)',
    group: 'start',
    simple: isPicture,
    control: { kind: 'select', options: [{ value: '0', label: 'Automatic' }, { value: '1', label: 'Every pixel' }, { value: '2', label: '2 × 2 pixels' }, { value: '3', label: '3 × 3 pixels' }, { value: '4', label: '4 × 4 pixels' }] },
    when: isPicture,
    read: (e) => String(e.shape.chunk ?? 0),
    write: (value, _raw, emitter) => [set(emitter, ['shape', 'chunk'], Number(value) > 0 ? Number(value) : undefined)],
  },
  { id: 'outward', scope: 'emitter', path: ['shape', 'outward'], label: 'Fly outward', hint: 'How much the pieces fly out from the picture’s middle (1) rather than along their direction (0)', group: 'start', simple: isPicture, control: { kind: 'slider', min: 0, max: 1, step: 0.05, precision: 2 }, when: isPicture, read: (e) => e.shape.outward ?? 0 },
  {
    id: 'breakOver',
    scope: 'emitter',
    path: ['shape', 'breakTime'],
    label: 'Crumbles',
    hint: 'The picture breaks off piece by piece over a time, in the order its sprite dissolves (off: as the rate and bursts say)',
    group: 'start',
    control: { kind: 'switch' },
    when: isPicture,
    read: (e) => e.shape.breakTime !== undefined,
    write: (value, _raw, emitter) => [set(emitter, ['shape', 'breakTime'], value ? 1 : undefined)],
  },
  { id: 'breakTime', scope: 'emitter', path: ['shape', 'breakTime'], label: 'Crumbles over', hint: 'Seconds the whole picture takes to break off', group: 'start', control: { kind: 'number', min: 0.01, max: 60, step: 0.1, unit: ' s', precision: 2 }, when: (e) => isPicture(e) && e.shape.breakTime !== undefined },
  { id: 'offset', kinds: ALL_KINDS, scope: 'emitter', path: ['shape', 'offset'], label: 'Shape offset', hint: 'Where the shape sits from the object (meters)', group: 'start', control: { kind: 'vec3', step: 0.05, unit: ' m' } },
  { id: 'direction', kinds: MOVING, scope: 'emitter', path: ['direction'], label: 'Direction', hint: 'Which way they leave (Y is up); balls send them outward', group: 'start', control: { kind: 'vec3', step: 0.1 } },
  { id: 'velocity', kinds: MOVING, scope: 'emitter', path: ['velocity'], label: 'Extra push', hint: 'Start velocity added to every particle (m/s)', group: 'start', control: { kind: 'vec3', step: 0.1, unit: ' m/s' } },
  { id: 'inherit', kinds: MOVING, scope: 'emitter', path: ['inherit'], label: 'Takes motion', hint: 'How much of the object\'s own motion new particles take', group: 'start', control: { kind: 'slider', min: 0, max: 1, step: 0.01, precision: 2 } },

  // --- Movement
  { id: 'drag', kinds: MOVING, scope: 'emitter', path: ['forces', 'drag'], label: 'Air drag', hint: 'How fast they lose speed', group: 'motion', control: { kind: 'slider', min: 0, max: 10, step: 0.05, precision: 2 } },
  { id: 'wind', kinds: MOVING, scope: 'emitter', path: ['forces', 'wind'], label: 'Wind', hint: 'How much the scene\'s wind carries them (1 like a leaf)', group: 'motion', control: { kind: 'slider', min: 0, max: 4, step: 0.05, precision: 2 } },
  {
    id: 'swirlScale',
    kinds: MOVING,
    scope: 'emitter',
    path: ['forces', 'turbulence', 'scale'],
    label: 'Swirl size',
    hint: 'How big the swirls are: small makes jittery motion, big makes slow waves',
    group: 'motion',
    only: 'workbench',
    control: { kind: 'slider', min: 0.05, max: 10, step: 0.05, precision: 2 },
    when: (e) => turbulenceStrength(e) > 0,
    read: (e) => (typeof e.forces.turbulence === 'number' ? 1 : e.forces.turbulence.scale),
    write: (value, raw, emitter) => writeTurbulence('scale', value, raw, emitter),
  },
  {
    id: 'swirlSpeed',
    kinds: MOVING,
    scope: 'emitter',
    path: ['forces', 'turbulence', 'speed'],
    label: 'Swirl speed',
    hint: 'How fast the swirls change',
    group: 'motion',
    only: 'workbench',
    control: { kind: 'slider', min: 0, max: 20, step: 0.05, precision: 2 },
    when: (e) => turbulenceStrength(e) > 0,
    read: (e) => (typeof e.forces.turbulence === 'number' ? 1 : e.forces.turbulence.speed),
    write: (value, raw, emitter) => writeTurbulence('speed', value, raw, emitter),
  },
  { id: 'orbit', kinds: MOVING, scope: 'emitter', path: ['forces', 'orbit'], label: 'Orbit', hint: 'Spin around the object\'s up axis (degrees per second: portals, whirls)', group: 'motion', control: { kind: 'number', min: -3600, max: 3600, step: 5, unit: '°/s', precision: 0 } },
  {
    id: 'attract',
    kinds: MOVING,
    scope: 'emitter',
    path: ['forces', 'attract'],
    label: 'Pull',
    hint: 'Pulled toward a point (or pushed away from it): portals, magnets, gathering magic',
    group: 'motion',
    only: 'workbench',
    control: { kind: 'switch' },
    read: (e) => !!e.forces.attract,
    write: (value, _raw, emitter) => [set(emitter, ['forces', 'attract'], value ? { strength: 2 } : undefined)],
  },
  { id: 'attractStrength', kinds: MOVING, scope: 'emitter', path: ['forces', 'attract', 'strength'], label: 'Pull strength', hint: 'Above 0 pulls in, below 0 pushes out', group: 'motion', only: 'workbench', control: { kind: 'slider', min: -20, max: 20, step: 0.1, precision: 1 }, when: (e) => !!e.forces.attract },
  { id: 'attractPoint', kinds: MOVING, scope: 'emitter', path: ['forces', 'attract', 'point'], label: 'Pull toward', hint: 'The point they are pulled to, from the object (meters)', group: 'motion', only: 'workbench', control: { kind: 'vec3', step: 0.05, unit: ' m' }, when: (e) => !!e.forces.attract },
  { id: 'acceleration', kinds: MOVING, scope: 'emitter', path: ['forces', 'acceleration'], label: 'Steady push', hint: 'A push that keeps speeding them up (m/s² along X, Y and Z)', group: 'motion', only: 'workbench', control: { kind: 'vec3', step: 0.1, unit: ' m/s²' } },
  {
    id: 'space',
    kinds: MOVING,
    scope: 'emitter',
    path: ['space'],
    label: 'When it moves',
    hint: 'Particles stay where they were born (smoke behind a torch), or move with the object (portals)',
    group: 'motion',
    control: { kind: 'segmented', options: [{ value: 'world', label: 'Stay behind' }, { value: 'local', label: 'Move with it' }] },
  },

  // --- Look
  { id: 'rotation', scope: 'emitter', path: ['rotation'], label: 'Start turn', hint: 'How each particle is turned at birth (degrees)', group: 'look', control: { kind: 'range', min: -360, max: 360, step: 1, unit: '°' } },
  { id: 'spin', scope: 'emitter', path: ['spin'], label: 'Spin', hint: 'Degrees per second each particle turns', group: 'look', control: { kind: 'range', min: -3600, max: 3600, step: 5, unit: '°/s' } },
  { id: 'aspect', scope: 'emitter', path: ['aspect'], label: 'Width ÷ height', hint: '1 square, 2 twice as wide', group: 'look', control: { kind: 'number', min: 0.05, max: 20, step: 0.05, precision: 2 } },
  { id: 'flicker', kinds: ['particles', 'beam'], scope: 'emitter', path: ['flicker'], label: 'Twinkle', hint: 'Rapid on and off', group: 'look', control: { kind: 'slider', min: 0, max: 1, step: 0.01, precision: 2 } },
  { id: 'align', scope: 'emitter', path: ['render', 'align'], label: 'Faces', hint: 'Which way each particle faces', group: 'look', control: { kind: 'select', options: opt(PARTICLE_ALIGNS, ALIGN_LABELS) } },
  { id: 'stretch', scope: 'emitter', path: ['render', 'stretch'], label: 'Stretch', hint: 'Seconds of motion each particle stretches over (rain about 0.03)', group: 'look', control: { kind: 'number', min: 0, max: 2, step: 0.01, unit: ' s', precision: 3 }, when: (e) => e.render.align === 'velocity' },
  { id: 'lit', scope: 'emitter', path: ['render', 'lit'], label: 'Lit by scene', hint: 'Shaded by the scene\'s light (smoke, dust)', group: 'look', control: { kind: 'switch' } },
  { id: 'soft', scope: 'emitter', path: ['render', 'soft'], label: 'Soft edge', hint: 'Fades out within this many meters of the ground instead of cutting into it', group: 'look', control: { kind: 'number', min: 0, max: 20, step: 0.05, unit: ' m', precision: 2 } },
  {
    id: 'picturePlay',
    scope: 'emitter',
    path: ['render', 'picture', 'play'],
    label: 'Frames play',
    hint: 'How the picture\'s frames play: over each particle\'s life, one frame at random for each particle, or a set number per second',
    group: 'look',
    control: { kind: 'segmented', options: opt(PICTURE_PLAY_MODES, PLAY_LABELS) },
    when: hasPicture,
  },
  { id: 'pictureFps', scope: 'emitter', path: ['render', 'picture', 'fps'], label: 'Frames a second', hint: 'How fast the picture\'s frames play', group: 'look', control: { kind: 'number', min: 0.1, max: 60, step: 1, precision: 1 }, when: (e) => e.render.picture?.play === 'fps', read: (e) => e.render.picture?.fps ?? 12 },
  { id: 'pictureLoop', scope: 'emitter', path: ['render', 'picture', 'loop'], label: 'Repeats', hint: 'Starts the frames again after the last one (each particle from its own frame), or stays on the last one', group: 'look', control: { kind: 'switch' }, when: (e) => e.render.picture?.play === 'fps' },
  {
    id: 'pictureTint',
    scope: 'emitter',
    path: ['render', 'picture', 'tint'],
    label: 'Takes colors',
    hint: 'The picture takes the colors over life (white art turns the effect\'s colors); off keeps the picture\'s own colors',
    group: 'look',
    control: { kind: 'switch' },
    when: hasPicture,
  },
  {
    id: 'picturePixelOnly',
    scope: 'emitter',
    path: ['render', 'picture', 'pixelOnly'],
    label: 'Only in pixel art',
    hint: 'Draws the picture in 2D pixel art only; smooth 3D draws an engine picture instead (chosen below)',
    group: 'look',
    only: 'workbench',
    control: { kind: 'switch' },
    when: hasPicture,
    read: (e) => e.render.picture?.pixelOnly ?? false,
    write: (value, _raw, emitter) => [set(emitter, ['render', 'picture', 'pixelOnly'], value ? true : undefined)],
  },
  { id: 'pictureSmoothShape', scope: 'emitter', path: ['render', 'shape'], label: 'In 3D', hint: 'The engine picture smooth 3D draws instead of the pixel art picture', group: 'look', only: 'workbench', control: { kind: 'select', options: opt(PARTICLE_SHAPES, PICTURE_LABELS) }, when: (e) => !!e.render.picture?.pixelOnly },
  { id: 'pictureColumns', scope: 'emitter', path: ['render', 'picture', 'columns'], label: 'Frames across', hint: 'The image is a sheet of frames: how many across', group: 'look', control: { kind: 'number', min: 1, max: 64, step: 1, precision: 0 }, when: (e) => !!e.render.picture && pictureKind(e.render.picture.file) === 'image' },
  { id: 'pictureRows', scope: 'emitter', path: ['render', 'picture', 'rows'], label: 'Frames down', hint: 'The image is a sheet of frames: how many down', group: 'look', control: { kind: 'number', min: 1, max: 64, step: 1, precision: 0 }, when: (e) => !!e.render.picture && pictureKind(e.render.picture.file) === 'image' },
  {
    id: 'pictureFrames',
    scope: 'emitter',
    path: ['render', 'picture', 'frames'],
    label: 'Frames used',
    hint: 'How many of the picture\'s frames are used, from the first (0: all of them)',
    group: 'look',
    only: 'workbench',
    control: { kind: 'number', min: 0, max: 4096, step: 1, precision: 0 },
    when: hasPicture,
    read: (e) => e.render.picture?.frames ?? 0,
    write: (value, _raw, emitter) => [set(emitter, ['render', 'picture', 'frames'], Math.round(Number(value)) > 0 ? Math.round(Number(value)) : undefined)],
  },
  {
    id: 'pictureAnimation',
    scope: 'emitter',
    path: ['render', 'picture', 'animation'],
    label: 'Its animation',
    hint: 'Plays only this animation of the picture (its name; empty: every frame)',
    group: 'look',
    only: 'workbench',
    control: { kind: 'text' },
    when: (e) => !!e.render.picture && (pictureKind(e.render.picture.file) === 'pixel' || pictureKind(e.render.picture.file) === 'sheet'),
    read: (e) => e.render.picture?.animation ?? '',
    write: (value, _raw, emitter) => [set(emitter, ['render', 'picture', 'animation'], String(value ?? '').trim() || undefined)],
  },
  {
    id: 'frames',
    scope: 'emitter',
    path: ['render', 'frames'],
    label: 'Animation',
    hint: 'How many times the picture animates over a life',
    group: 'look',
    control: { kind: 'number', min: 0, max: 20, step: 0.1, precision: 1 },
    when: (e) => (e.render.picture ? e.render.picture.play === 'life' : e.render.shape === 'smoke' || e.render.shape === 'flame'),
  },
  { id: 'order', kinds: DRAWING, scope: 'emitter', path: ['render', 'order'], label: 'Draw order', hint: 'Higher draws on top of other effects', group: 'look', control: { kind: 'number', min: -100, max: 100, step: 1, precision: 0 } },

  // --- Colors
  {
    id: 'randomColors',
    scope: 'emitter',
    path: ['palette'],
    label: 'Random colors',
    hint: 'Each particle picks one of these colors, mixed with its colors over life (confetti, autumn leaves)',
    group: 'color',
    only: 'workbench',
    control: { kind: 'colors' },
    read: (e) => e.palette ?? [],
    write: (value, _raw, emitter) => [set(emitter, ['palette'], Array.isArray(value) && value.length ? [...value] : undefined)],
  },
  {
    id: 'variation',
    scope: 'emitter',
    path: ['colorVariation'],
    label: 'Color variation',
    hint: 'Each particle’s color is mixed a random amount toward another color',
    group: 'color',
    only: 'workbench',
    control: { kind: 'switch' },
    read: (e) => !!e.colorVariation,
    write: (value, _raw, emitter) => [set(emitter, ['colorVariation'], value ? { color: '#ffffff', amount: 0.5 } : undefined)],
  },
  { id: 'variationColor', scope: 'emitter', path: ['colorVariation', 'color'], label: 'Varies toward', hint: 'The color particles may be mixed toward', group: 'color', only: 'workbench', control: { kind: 'color' }, when: (e) => !!e.colorVariation },
  { id: 'variationAmount', scope: 'emitter', path: ['colorVariation', 'amount'], label: 'Up to', hint: 'How far toward it a particle may go (1: all the way)', group: 'color', only: 'workbench', control: { kind: 'slider', min: 0, max: 1, step: 0.01, precision: 2 }, when: (e) => !!e.colorVariation },

  // --- Trail
  {
    id: 'trail',
    scope: 'emitter',
    path: ['render', 'trail'],
    label: 'Trail',
    hint: 'A ribbon behind each particle (sparks, comets, magic bolts)',
    group: 'trail',
    only: 'workbench',
    control: { kind: 'switch' },
    read: (e) => !!e.render.trail,
    write: (value, _raw, emitter) => [set(emitter, ['render', 'trail'], value ? {} : undefined)],
  },
  { id: 'trailLength', scope: 'emitter', path: ['render', 'trail', 'length'], label: 'Trail length', hint: 'Seconds of motion the ribbon follows', group: 'trail', only: 'workbench', control: { kind: 'number', min: 0.02, max: 5, step: 0.02, unit: ' s', precision: 2 }, when: (e) => !!e.render.trail },
  { id: 'trailWidth', scope: 'emitter', path: ['render', 'trail', 'width'], label: 'Trail width', hint: 'Width at the particle (meters); it narrows to nothing at the end', group: 'trail', only: 'workbench', control: { kind: 'number', min: 0.001, max: 10, step: 0.01, unit: ' m', precision: 3 }, when: (e) => !!e.render.trail },
  { id: 'trailPoints', scope: 'emitter', path: ['render', 'trail', 'points'], label: 'Smoothness', hint: 'Points along each ribbon (more is smoother, and costs more)', group: 'trail', only: 'workbench', control: { kind: 'number', min: 3, max: 24, step: 1, precision: 0 }, when: (e) => !!e.render.trail },
  {
    id: 'trailOwnColor',
    scope: 'emitter',
    path: ['render', 'trail', 'color'],
    label: 'Own colors',
    hint: 'The trail has colors of its own (off: the particles’ colors)',
    group: 'trail',
    only: 'workbench',
    control: { kind: 'switch' },
    when: (e) => !!e.render.trail,
    read: (e) => e.render.trail?.color !== undefined,
    write: (value, raw, emitter) => {
      const color = readField(raw, { emitter, path: ['color'] })
      return [set(emitter, ['render', 'trail', 'color'], value ? (color ?? '#ffffff') : undefined)]
    },
  },
  { id: 'trailColor', scope: 'emitter', path: ['render', 'trail', 'color'], label: 'Trail colors', hint: 'The trail’s color from the particle (left) to its end (right)', group: 'trail', only: 'workbench', control: { kind: 'gradient' }, when: (e) => e.render.trail?.color !== undefined },

  // --- Hits the ground
  {
    id: 'collide',
    scope: 'emitter',
    path: ['collide'],
    label: 'Hits ground',
    hint: 'Bounces on the terrain or the floor under the effect',
    group: 'ground',
    control: { kind: 'switch' },
    read: (e) => !!e.collide,
    write: (value, _raw, emitter) => [set(emitter, ['collide'], value ? {} : undefined)],
  },
  { id: 'bounce', scope: 'emitter', path: ['collide', 'bounce'], label: 'Bounce', hint: '0 stops dead, 1 bounces back with all its speed', group: 'ground', control: { kind: 'slider', min: 0, max: 1, step: 0.01, precision: 2 }, when: (e) => !!e.collide },
  { id: 'friction', scope: 'emitter', path: ['collide', 'friction'], label: 'Slide', hint: 'Speed kept along the ground on a hit (0 stops, 1 slides on)', group: 'ground', only: 'workbench', control: { kind: 'slider', min: 0, max: 1, step: 0.01, precision: 2 }, when: (e) => !!e.collide },
  { id: 'collideDie', scope: 'emitter', path: ['collide', 'die'], label: 'End on the ground', hint: 'Particles end when they touch the ground (rain drops); a chain can start a splash then', group: 'ground', only: 'workbench', control: { kind: 'switch' }, when: (e) => !!e.collide },
  { id: 'collideOffset', scope: 'emitter', path: ['collide', 'offset'], label: 'Ground height', hint: 'Extra height above the ground that counts as touching it (meters)', group: 'ground', only: 'workbench', control: { kind: 'number', min: -10, max: 10, step: 0.01, unit: ' m', precision: 2 }, when: (e) => !!e.collide },

  // --- the effect itself
  { id: 'name', scope: 'effect', path: ['name'], label: 'Name', hint: 'The effect\'s name', group: 'effect', control: { kind: 'text' } },
  { id: 'description', scope: 'effect', path: ['description'], label: 'About', hint: 'A line about the effect (shown in the picker)', group: 'effect', only: 'workbench', control: { kind: 'text' } },
  { id: 'category', scope: 'effect', path: ['category'], label: 'Kind', hint: 'Where it is listed in the picker', group: 'effect', only: 'workbench', control: { kind: 'select', options: opt(EFFECT_CATEGORIES, CATEGORY_LABELS) } },
  {
    id: 'tags',
    scope: 'effect',
    path: ['tags'],
    label: 'Tags',
    hint: 'Words the effect picker’s search finds it by (hit, coin, pickup, blue...)',
    group: 'effect',
    control: { kind: 'tags' },
    read: (_e, doc) => doc.tags ?? [],
    write: (value) => [set(null, ['tags'], Array.isArray(value) && value.length ? value : undefined)],
  },
  {
    id: 'family',
    scope: 'effect',
    path: ['family'],
    label: 'Family',
    hint: 'Effects with the same family show as one card in the effect picker, with each version on it (sizes or colors of one effect)',
    group: 'effect',
    only: 'workbench',
    control: { kind: 'text' },
    read: (_e, doc) => doc.family ?? '',
    write: (value) => [set(null, ['family'], typeof value === 'string' && value.trim() ? value.trim().slice(0, 60) : undefined)],
  },
  { id: 'duration', scope: 'effect', path: ['duration'], label: 'Cycle', hint: 'Seconds of one cycle (bursts and delays count from its start)', group: 'effect', control: { kind: 'number', min: 0.05, max: 600, step: 0.1, unit: ' s', precision: 2 } },
  { id: 'prewarm', scope: 'effect', path: ['prewarm'], label: 'Already going', hint: 'Starts as if it had been playing a while (fire is already burning)', group: 'effect', control: { kind: 'switch' } },
  { id: 'mainColor', scope: 'effect', path: ['color'], label: 'Main color', hint: 'The color the Effect section\'s Color recolors from', group: 'effect', control: { kind: 'color' } },
  { id: 'extent', scope: 'effect', path: ['extent'], label: 'Size across', hint: 'How big it is in meters (for framing and previews)', group: 'effect', control: { kind: 'number', min: 0.05, max: 1000, step: 0.1, unit: ' m', precision: 2 } },
  {
    id: 'sound',
    scope: 'effect',
    path: ['sound'],
    label: 'Sound',
    hint: 'The sound it carries in scenes with automatic sound: loops while it plays, or plays once when it starts',
    group: 'effect',
    only: 'workbench',
    control: { kind: 'sound' },
    read: (_e, doc) => doc.sound ?? '',
    write: (value) => [set(null, ['sound'], String(value ?? '') || undefined)],
  },
  {
    id: 'props',
    scope: 'effect',
    path: ['props'],
    label: 'Scenery in 3D',
    hint: 'What it comes with in 3D scenes (a campfire’s logs and stones)',
    group: 'effect',
    only: 'workbench',
    control: { kind: 'flags', options: opt(EFFECT_PROPS, PROP_LABELS) },
    write: (value) => [set(null, ['props'], Array.isArray(value) && value.length ? [...value] : undefined)],
  },

  // --- its light
  {
    id: 'light',
    scope: 'effect',
    path: ['light'],
    label: 'Light',
    hint: 'A light the effect gives off',
    group: 'light',
    control: { kind: 'switch' },
    read: (_e, doc) => !!doc.light,
    write: (value, raw) => [set(null, ['light'], value ? { color: typeof raw.color === 'string' ? raw.color : '#ffffff' } : undefined)],
  },
  { id: 'lightColor', scope: 'effect', path: ['light', 'color'], label: 'Light color', hint: 'The color of its light', group: 'light', control: { kind: 'color' }, when: (_e, doc) => !!doc.light },
  { id: 'lightIntensity', scope: 'effect', path: ['light', 'intensity'], label: 'Light strength', hint: 'How bright its light is', group: 'light', control: { kind: 'slider', min: 0, max: 40, step: 0.1, precision: 1 }, when: (_e, doc) => !!doc.light },
  { id: 'lightRange', scope: 'effect', path: ['light', 'range'], label: 'Light reach', hint: 'Meters its light reaches', group: 'light', control: { kind: 'number', min: 0.1, max: 500, step: 0.5, unit: ' m', precision: 1 }, when: (_e, doc) => !!doc.light },
  { id: 'lightFlicker', scope: 'effect', path: ['light', 'flicker'], label: 'Light flicker', hint: '0 steady, 1 flickers strongly (fire)', group: 'light', control: { kind: 'slider', min: 0, max: 1, step: 0.01, precision: 2 }, when: (_e, doc) => !!doc.light },
  { id: 'lightFollow', scope: 'effect', path: ['light', 'followBursts'], label: 'Flashes', hint: 'The light flashes with each burst, then fades (explosions, hits)', group: 'light', only: 'workbench', control: { kind: 'switch' }, when: (_e, doc) => !!doc.light },
  { id: 'lightFade', scope: 'effect', path: ['light', 'fade'], label: 'Fades in', hint: 'Seconds the light takes to fade after a burst', group: 'light', only: 'workbench', control: { kind: 'number', min: 0.01, max: 30, step: 0.05, unit: ' s', precision: 2 }, when: (_e, doc) => !!doc.light?.followBursts },
  { id: 'lightOffset', scope: 'effect', path: ['light', 'offset'], label: 'Light at', hint: 'Where the light sits from the object (meters)', group: 'light', only: 'workbench', control: { kind: 'vec3', step: 0.05, unit: ' m' }, when: (_e, doc) => !!doc.light },

  // --- pixel art
  {
    id: 'palette',
    scope: 'effect',
    path: ['pixel', 'palette'],
    label: 'Palette',
    hint: 'Moves every color of the effect onto a palette (one step to undo); in pixel art its colors then stay on it',
    group: 'pixel',
    control: { kind: 'palette' },
    read: (_e, doc) => (typeof doc.pixel.palette === 'string' ? doc.pixel.palette : doc.pixel.palette ? 'colors' : ''),
    write: (value, raw) => {
      const choice: PaletteChoice = typeof value === 'string' ? { spec: value, colors: paletteColors(value) } : (value as PaletteChoice)
      if (choice.spec === 'colors') return []
      return paletteOps(raw, choice.spec || undefined, choice.colors)
    },
  },
  {
    id: 'pixelFps',
    scope: 'effect',
    path: ['pixel', 'fps'],
    label: 'Pixel steps',
    hint: 'In pixel art, particles move and animate in steps, like hand-drawn effects (12 a second is classic)',
    group: 'pixel',
    control: { kind: 'select', options: [{ value: '0', label: 'Smooth' }, { value: '24', label: '24 a second' }, { value: '12', label: '12 a second' }, { value: '8', label: '8 a second' }, { value: '6', label: '6 a second' }] },
    read: (_e, doc) => String(doc.pixel.fps ?? 0),
    write: (value) => [set(null, ['pixel', 'fps'], Number(value) > 0 ? Number(value) : undefined)],
  },
  { id: 'pixelSize', scope: 'effect', path: ['pixel', 'size'], label: 'Pixel size', hint: 'Particles are this much bigger or smaller in pixel art', group: 'pixel', only: 'workbench', control: { kind: 'number', min: 0.05, max: 20, step: 0.05, unit: '×', precision: 2 } },
  { id: 'pixelColors', scope: 'effect', path: ['pixel', 'colors'], label: 'Colors each', hint: 'In pixel art, each part’s colors over life use at most this many colors', group: 'pixel', only: 'workbench', control: { kind: 'number', min: 2, max: 8, step: 1, precision: 0 } },
  {
    id: 'pixelOwnScale',
    scope: 'effect',
    path: ['pixel', 'pixelsPerUnit'],
    label: 'Own pixel scale',
    hint: 'Its pixel art has a scale of its own (off: like the scene, as its sprites)',
    group: 'pixel',
    only: 'workbench',
    control: { kind: 'switch' },
    read: (_e, doc) => doc.pixel.pixelsPerUnit !== undefined,
    write: (value) => [set(null, ['pixel', 'pixelsPerUnit'], value ? 16 : undefined)],
  },
  {
    id: 'pixelsPerUnit',
    scope: 'effect',
    path: ['pixel', 'pixelsPerUnit'],
    label: 'Pixels a meter',
    hint: 'How fine its pixel art is: art pixels per meter',
    group: 'pixel',
    only: 'workbench',
    control: { kind: 'number', min: 1, max: 512, step: 1, precision: 0 },
    when: (_e, doc) => doc.pixel.pixelsPerUnit !== undefined,
    write: (value) => [set(null, ['pixel', 'pixelsPerUnit'], Math.max(1, Math.round(Number(value))))],
  },

  // --- 2D ground
  {
    id: 'ground2d',
    scope: 'effect',
    path: ['ground2d', 'mode'],
    label: 'Lands on',
    hint: 'In 2D games, what its parts that hit the ground land on: automatic is solid tiles and objects seen from the side, and the line they started on seen from above (a pretend height)',
    group: 'plane',
    control: { kind: 'select', options: opt(GROUND_2D_MODES, { auto: 'Automatic', solid: 'Solid tiles and objects', height: 'Where they started (seen from above)', none: 'Nothing: they fall through' }) },
    read: (_e, doc) => doc.ground2d?.mode ?? 'auto',
    write: (value, raw) => {
      const depth = readField(raw, { emitter: null, path: ['ground2d', 'depth'] })
      return [set(null, ['ground2d'], value === 'auto' && depth === undefined ? undefined : { ...(depth !== undefined ? { depth } : {}), mode: value })]
    },
  },
  { id: 'ground2dDepth', scope: 'effect', path: ['ground2d', 'depth'], label: 'Spread out', hint: 'Seen from above: how much its depth spreads particles over the ground (0 one line)', group: 'plane', control: { kind: 'slider', min: 0, max: 2, step: 0.05, precision: 2 }, read: (_e, doc) => doc.ground2d?.depth ?? 0.5, when: (_e, doc) => (doc.ground2d?.mode ?? 'auto') !== 'solid' && (doc.ground2d?.mode ?? 'auto') !== 'none' },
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
        : c.kind === 'sound'
          ? (typeof value === 'string' && value ? (value.split('/').pop() ?? value) : 'none')
          : fmt(value)
  const what = `${field.label.toLowerCase()}${shown ? ` ${shown}` : ''}`
  return `Effect ${field.scope === 'emitter' && emitter ? `${emitter}: ` : ''}${what}`
}

const isSimple = (field: ParticleField, emitter: Emitter, doc: EffectDoc) => (typeof field.simple === 'function' ? field.simple(emitter, doc) : !!field.simple)
/** A part's setting shows for the kinds of part it belongs to (a beam has no spin); the effect's own always. */
const fits = (field: ParticleField, emitter: Emitter) => field.scope === 'effect' || (field.kinds ?? ['particles']).includes(partKind(emitter))
const shows = (field: ParticleField, emitter: Emitter, doc: EffectDoc) => fits(field, emitter) && (!field.when || field.when(emitter, doc))

/** The inspector's settings for this part now: its first view (`more` false) or under More. */
export function visibleFields(doc: EffectDoc, emitter: Emitter, more: boolean): ParticleField[] {
  return PARTICLE_FIELDS.filter((f) => f.only !== 'workbench' && isSimple(f, emitter, doc) !== more && shows(f, emitter, doc))
}

/** The workbench's settings of one group for this part now. */
export function groupFields(doc: EffectDoc, emitter: Emitter, group: FieldGroup): ParticleField[] {
  return PARTICLE_FIELDS.filter((f) => f.group === group && f.only !== 'inspector' && shows(f, emitter, doc))
}
