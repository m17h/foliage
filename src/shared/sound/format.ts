/**
 * Sound files (`*.sound.json`, format `foliage.sound`) and the `sound`
 * component. A sound is either made by a program (`code`: ../program), or a
 * recipe the engine's synthesizer renders (`layers`: noise, tones, struck
 * resonators, crackles, bubbles, bird calls, each shaped by an envelope and
 * filters), or a list of audio files played as variations (`files`). Either way it says how it plays: volume, mix group,
 * looping, how far it is heard and how much repeats vary. The built-in
 * library (`./library`) is written in exactly this format, so any built-in
 * can be copied into a project and tuned.
 *
 *   {
 *     "format": "foliage.sound", "version": 1,
 *     "name": "Coin", "category": "pickups", "length": 0.45,
 *     "variation": { "pitch": 0.4, "variants": 3 },
 *     "layers": [
 *       { "source": { "type": "tone", "wave": "square", "pitch": 988 },
 *         "envelope": { "attack": 0.002, "hold": 0.07, "decay": 0.05 }, "gain": 0.5 },
 *       { "start": 0.07, "source": { "type": "tone", "wave": "square", "pitch": 1319 },
 *         "envelope": { "attack": 0.002, "decay": 0.35 }, "gain": 0.5,
 *         "filter": { "type": "lowpass", "cutoff": 6000 } }
 *     ]
 *   }
 *
 * Numbers that vary take a value or a `[min, max]` range: picked once per
 * variant (a sound renders `variation.variants` versions and plays one at
 * random), except in `crackle`, `bubbles` and `birds`, which pick per pop,
 * bubble or call. Units: seconds, hertz, meters, decibels where named.
 */
import { z } from 'zod'
import { formatField } from '../naming'
import { isProgram, PROGRAM_LIMITS, programProblems, soundProgramFields } from '../program/format'

export const SOUND_FORMAT = 'foliage.sound'
export const SOUND_VERSION = 1
export const SOUND_FILE_SUFFIX = '.sound.json'
/** Built-in sounds are named `builtin:<id>` (see ./library). */
export const BUILTIN_SOUND_PREFIX = 'builtin:'
/** Audio files the engine plays (where the platform decodes them). */
export const AUDIO_EXTENSIONS = ['wav', 'mp3', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus', 'weba'] as const

/** Mix groups: each has its own volume (a settings menu sets them); Master scales them all. */
export const SOUND_GROUPS = ['effects', 'ambience', 'music', 'voices', 'interface'] as const
export type SoundGroup = (typeof SOUND_GROUPS)[number]
export const GROUP_LABELS: Record<SoundGroup | 'master', string> = {
  master: 'Master',
  effects: 'Sound effects',
  ambience: 'Ambience',
  music: 'Music',
  voices: 'Voices',
  interface: 'Interface',
}

export const SOUND_CATEGORIES = ['footsteps', 'movement', 'impacts', 'pickups', 'world', 'fire', 'weather', 'water', 'nature', 'magic', 'interface', 'character', 'other'] as const
export type SoundCategory = (typeof SOUND_CATEGORIES)[number]

const finite = z.number()
/** A value, or a [min, max] range picked per variant (per pop/bubble/call in crackle, bubbles and birds). */
export const SoundRangeSchema = z.union([finite, z.tuple([finite, finite])])
export type SoundRange = z.infer<typeof SoundRangeSchema>

export const WAVES = ['sine', 'triangle', 'square', 'saw'] as const
export const NOISE_COLORS = ['white', 'pink', 'brown', 'blue'] as const
/** Struck materials: the resonances of a modal source. */
export const MODAL_MATERIALS = ['wood', 'hollow-wood', 'metal', 'stone', 'glass', 'plastic', 'bell', 'earth'] as const
export type ModalMaterial = (typeof MODAL_MATERIALS)[number]
export const FILTER_TYPES = ['lowpass', 'highpass', 'bandpass', 'peak', 'notch', 'lowshelf', 'highshelf', 'formant'] as const
/** Vowel-like resonances of a voice (formant filter): a ah, e eh, i ee, o oh, u oo. */
export const VOWELS = ['a', 'e', 'i', 'o', 'u'] as const
export type FilterType = (typeof FILTER_TYPES)[number]

/** Hiss, rumble, wind, rain bed: random noise of a color (pink is natural, brown deep, blue bright). */
const NoiseSource = z.strictObject({ type: z.literal('noise'), color: z.enum(NOISE_COLORS).default('white') })

/** A pitched oscillator: blips, chimes, sweeps, drones; FM makes bells and metallic tones. */
const ToneSource = z.strictObject({
  type: z.literal('tone'),
  wave: z.enum(WAVES).default('sine'),
  /** Start pitch, Hz. */
  pitch: SoundRangeSchema.default(440),
  /** End pitch, Hz (omitted: steady). */
  to: SoundRangeSchema.optional(),
  /** Seconds to reach `to` (omitted: the whole layer). */
  glide: SoundRangeSchema.optional(),
  /** `exp` glides evenly in musical steps; `linear` in Hz. */
  curve: z.enum(['exp', 'linear']).default('exp'),
  /** Wobble of the pitch: rate Hz, depth in semitones. */
  vibrato: z.strictObject({ rate: z.number().min(0).max(80).default(5), depth: z.number().min(0).max(24).default(0.3) }).optional(),
  /** Frequency modulation: a second oscillator at pitch × ratio bends this one by `index` (0 none, 1..10 metallic). */
  fm: z.strictObject({ ratio: z.number().min(0.01).max(32).default(2), index: SoundRangeSchema.default(2), to: SoundRangeSchema.optional() }).optional(),
  /** Extra harmonics (amplitudes of the 2nd, 3rd... over a sine): organs, flutes, soft pads. */
  harmonics: z.array(z.number().min(0).max(1)).max(16).optional(),
  /** Spread of three detuned copies in cents (0 one clean voice; 8..20 a chorus). */
  detune: z.number().min(0).max(100).default(0),
})

/** Struck resonator: a short strike rings at a material's resonances (footsteps, knocks, coins, doors, bells). */
const ModalSource = z.strictObject({
  type: z.literal('modal'),
  material: z.enum(MODAL_MATERIALS).default('wood'),
  /** Lowest resonance, Hz. */
  pitch: SoundRangeSchema.default(220),
  /** Your own resonances instead of the material's: [ratio to pitch, ring seconds, gain]. */
  modes: z.array(z.tuple([z.number().min(0.05).max(64), z.number().min(0.001).max(20), z.number().min(0).max(1)])).min(1).max(24).optional(),
  /** Multiplies every ring time (0.3 damped, 2 rings longer). */
  ring: SoundRangeSchema.default(1),
  /** 0 a soft thump (only low resonances), 1 a hard click (bright). */
  hardness: SoundRangeSchema.default(0.5),
  /** Seconds of noise that strikes (0.001 a tap, 0.03 a scrape-like hit). */
  strike: SoundRangeSchema.default(0.002),
  /** Random detuning of the resonances between variants (0..0.2). */
  spread: z.number().min(0).max(0.3).default(0.03),
})

/** Random pops: fire crackle, gravel, rain drops on leaves, electric sparks. Ranges are picked per pop. */
const CrackleSource = z.strictObject({
  type: z.literal('crackle'),
  /** Pops per second (on average). */
  rate: SoundRangeSchema.default(12),
  /** Center of each pop's sound, Hz. */
  pitch: SoundRangeSchema.default([800, 4000]),
  /** How long each pop rings, seconds. */
  decay: SoundRangeSchema.default([0.002, 0.012]),
  /** Loudness of each pop (0..1); a wide range sounds natural. */
  size: SoundRangeSchema.default([0.2, 1]),
  /** Pops come in little clusters (0 evenly random, 1 bunched). */
  cluster: z.number().min(0).max(1).default(0.3),
})

/** Water: many small bubbles whose pitch rises as they ring (streams, splashes, drips). Ranges per bubble. */
const BubblesSource = z.strictObject({
  type: z.literal('bubbles'),
  rate: SoundRangeSchema.default(40),
  /** Bubble pitch, Hz (small bubbles are high). */
  pitch: SoundRangeSchema.default([600, 2400]),
  /** How much the pitch rises over a bubble (1 not at all, 1.6 a clear "plip"). */
  rise: SoundRangeSchema.default([1.1, 1.5]),
  decay: SoundRangeSchema.default([0.01, 0.04]),
  size: SoundRangeSchema.default([0.2, 1]),
})

/** Bird song: phrases of quick chirps and trills. Ranges are picked per call. */
const BirdsSource = z.strictObject({
  type: z.literal('birds'),
  /** Calls per second. */
  rate: SoundRangeSchema.default(0.6),
  pitch: SoundRangeSchema.default([2200, 5200]),
  /** Chirps in a call. */
  notes: SoundRangeSchema.default([2, 7]),
  /** Seconds per chirp. */
  note: SoundRangeSchema.default([0.04, 0.12]),
  size: SoundRangeSchema.default([0.3, 1]),
  /** Exactly this many calls, spread over the layer, instead of a random rate (one-shot calls). */
  calls: z.number().int().min(1).max(32).optional(),
  /** Chirp shapes to pick from: down, up, chevron (up then down), warble, trill. Omitted: all. */
  shapes: z.array(z.enum(['down', 'up', 'chevron', 'warble', 'trill'])).min(1).max(5).optional(),
})

/** Crunch: many tiny bursts of noise (snow, sand, gravel, paper, leaves underfoot). Ranges are picked per grain. */
const GrainsSource = z.strictObject({
  type: z.literal('grains'),
  /** Grains per second. */
  rate: SoundRangeSchema.default(800),
  /** Seconds per grain (0.0005 a fine hiss, 0.006 a coarse crunch). */
  length: SoundRangeSchema.default([0.001, 0.004]),
  size: SoundRangeSchema.default([0.1, 1]),
  /** Grains come in bursts (0 evenly random, 1 bunched). */
  cluster: z.number().min(0).max(1).default(0.4),
})

/** Stick-slip: a surface catching and slipping, many times a second, ringing a material (creaks, squeaks, scrapes). */
const FrictionSource = z.strictObject({
  type: z.literal('friction'),
  material: z.enum(MODAL_MATERIALS).default('wood'),
  /** Lowest resonance of the material, Hz. */
  pitch: SoundRangeSchema.default(400),
  /** Slips per second at the start... */
  rate: SoundRangeSchema.default([40, 70]),
  /** ...and at the end (omitted: the same). */
  to: SoundRangeSchema.optional(),
  /** Irregularity of the slips (0 a steady buzz, 1 ragged). */
  jitter: z.number().min(0).max(1).default(0.35),
  /** Multiplies the material's ring times. */
  ring: SoundRangeSchema.default(0.6),
})

export const SoundSourceSchema = z.discriminatedUnion('type', [NoiseSource, ToneSource, ModalSource, CrackleSource, BubblesSource, BirdsSource, GrainsSource, FrictionSource])
export type SoundSource = z.infer<typeof SoundSourceSchema>
export const SOURCE_TYPES = ['noise', 'tone', 'modal', 'crackle', 'bubbles', 'birds', 'grains', 'friction'] as const

/** How loud a layer is over its life: attack, hold, decay to sustain, release at the end; or [time, level] points. */
export const EnvelopeSchema = z.union([
  z.strictObject({
    /** Seconds to rise to full. */
    attack: SoundRangeSchema.default(0.003),
    /** Seconds at full before falling. */
    hold: SoundRangeSchema.default(0),
    /** Seconds to fall to `sustain` (about -60 dB of the way); omitted: stays at full. */
    decay: SoundRangeSchema.optional(),
    /** Level it falls to (0..1). */
    sustain: z.number().min(0).max(1).default(0),
    /** Seconds of fade out at the end of the layer. */
    release: SoundRangeSchema.default(0.01),
  }),
  z.array(z.tuple([z.number().min(0), z.number().min(0).max(4)])).min(2).max(32),
])
export type SoundEnvelope = z.infer<typeof EnvelopeSchema>

export const SoundFilterSchema = z.strictObject({
  type: z.enum(FILTER_TYPES).default('lowpass'),
  /** Hz. */
  cutoff: SoundRangeSchema.default(2000),
  /** Cutoff it moves to (omitted: steady). */
  to: SoundRangeSchema.optional(),
  /** Seconds to reach `to` (omitted: the whole layer). */
  glide: SoundRangeSchema.optional(),
  /** Resonance (0.5 gentle, 0.707 flat, 5+ ringing). */
  q: z.number().min(0.1).max(40).default(0.707),
  /** peak and shelves: boost or cut, dB. */
  gain: z.number().min(-40).max(40).default(0),
  /** formant: the vowel it shapes into; `cutoff` sizes the voice (1000 an adult, 2000 a child or a bird, 600 a giant). */
  vowel: z.enum(VOWELS).optional(),
  /** formant: the vowel it moves to over the glide. */
  toVowel: z.enum(VOWELS).optional(),
  /** Slow random movement of the cutoff: rate Hz, depth in octaves (wind, water). */
  wander: z.strictObject({ rate: z.number().min(0.01).max(20).default(0.3), depth: z.number().min(0).max(4).default(1) }).optional(),
})
export type SoundFilter = z.infer<typeof SoundFilterSchema>

export const SoundLayerSchema = z.strictObject({
  source: SoundSourceSchema,
  /** Seconds into the sound when it starts. */
  start: SoundRangeSchema.default(0),
  /** Seconds it lasts (omitted: to the end of the sound). */
  length: SoundRangeSchema.optional(),
  gain: SoundRangeSchema.default(1),
  envelope: EnvelopeSchema.optional(),
  filter: z.union([SoundFilterSchema, z.array(SoundFilterSchema).max(4)]).optional(),
  /** Warmth to grit: soft saturation (0 clean, 1 heavy). */
  drive: z.number().min(0).max(1).default(0),
  /** Stereo sounds: -1 left, 1 right. */
  pan: z.number().min(-1).max(1).default(0),
  /** Regular pulsing of the level: rate Hz, depth 0..1 (crickets, engines). */
  tremolo: z.strictObject({ rate: z.number().min(0.01).max(200).default(6), depth: z.number().min(0).max(1).default(0.5), shape: z.enum(['sine', 'square']).default('sine') }).optional(),
  /** Slow random swells of the level: rate Hz, depth 0..1 (gusts, waves). */
  wander: z.strictObject({ rate: z.number().min(0.01).max(20).default(0.2), depth: z.number().min(0).max(1).default(0.5) }).optional(),
  /** Plays the layer again: count times, `every` seconds apart, each `gain`× the last, pitch × `pitch`. */
  repeat: z.strictObject({ count: z.number().int().min(1).max(64).default(2), every: SoundRangeSchema.default(0.1), gain: z.number().min(0).max(2).default(1), pitch: z.number().min(0.25).max(4).default(1) }).optional(),
})
export type SoundLayer = z.infer<typeof SoundLayerSchema>
export type SoundLayerInput = z.input<typeof SoundLayerSchema>

export const ReverbSchema = z.strictObject({
  /** 0 a small room, 1 a cathedral or cave. */
  size: z.number().min(0).max(1).default(0.5),
  /** How much of the reverb is heard (0..1). */
  mix: z.number().min(0).max(1).default(0.25),
  /** 0 bright echoes, 1 dull. */
  damp: z.number().min(0).max(1).default(0.5),
})

export const VariationSchema = z.strictObject({
  /** Random pitch per play, ± semitones. */
  pitch: z.number().min(0).max(12).default(0.5),
  /** Random volume per play, ± dB. */
  volume: z.number().min(0).max(12).default(1.5),
  /** Versions a recipe renders (ranges picked anew in each); a play never repeats the last one. */
  variants: z.number().int().min(1).max(8).default(1),
})

export const PRIORITIES = ['low', 'normal', 'high'] as const

export const SoundFieldsSchema = z.strictObject({
  name: z.string().min(1).max(80).default('Sound'),
  description: z.string().max(400).default(''),
  category: z.enum(SOUND_CATEGORIES).default('other'),
  /** Mix group whose volume it follows. */
  group: z.enum(SOUND_GROUPS).default('effects'),
  /** How loud it plays (0..1 of the group). */
  volume: z.number().min(0).max(1).default(0.8),
  /** Plays again and again (fire, wind, music) or once. */
  loop: z.boolean().default(false),
  /** In 3D: heard up to this many meters away (fades out before it). */
  radius: z.number().min(0.5).max(5000).default(25),
  variation: VariationSchema.default(VariationSchema.parse({})),
  /** Which sounds keep playing when too many play at once. */
  priority: z.enum(PRIORITIES).default('normal'),
  /** Music and ambience dip under it (explosions, fanfares, voices). */
  duck: z.boolean().default(false),
  /** At most this many copies at once (the oldest stops). */
  maxInstances: z.number().int().min(1).max(32).default(6),
  /** Seconds before it can play again (0: any time). */
  cooldown: z.number().min(0).max(10).default(0),
  // --- a recipe -------------------------------------------------------------
  /** Seconds the recipe renders (loops: one seamless cycle). A sound made by a program may be longer, or leave it out and be as long as it is. */
  length: z.number().min(0.01).max(PROGRAM_LIMITS.seconds).default(1),
  layers: z.array(SoundLayerSchema).max(16).optional(),
  reverb: ReverbSchema.optional(),
  /** Renders in stereo (wide ambiences); one-shots are mono and placed in the world. */
  stereo: z.boolean().default(false),
  /** Stereo width, 0 mono .. 1 wide. */
  width: z.number().min(0).max(1).default(0.7),
  // --- or files -------------------------------------------------------------
  /** Audio files in the project (wav, mp3, ogg, flac, m4a); one is picked at random each play. */
  files: z.array(z.string().min(1).max(500)).min(1).max(16).optional(),
  // --- or a program (../program) --------------------------------------------
  ...soundProgramFields,
  /** In 3D: at full volume within this many meters (left out: a few, by `radius`). A big sound carries. */
  near: z.number().min(0).max(5000).optional(),
})
export type SoundFields = z.infer<typeof SoundFieldsSchema>

export const SoundDocSchema = SoundFieldsSchema.extend({
  format: formatField(SOUND_FORMAT),
  version: z.literal(SOUND_VERSION).default(SOUND_VERSION),
})
export type SoundDoc = z.infer<typeof SoundDocSchema>
export type SoundDocInput = z.input<typeof SoundDocSchema>

// --- the sound component ----------------------------------------------------------

/**
 * The `sound` component: plays a sound at an object (a campfire's crackle, a
 * waterfall, a radio) or everywhere (music in a room). Only `sound` is needed.
 */
export const SoundComponentSchema = z.object({
  /** `builtin:<id>`, a project `*.sound.json` or an audio file path. */
  sound: z.string().min(1).max(500).default('builtin:fire'),
  /** Multiplies the sound's own volume (0..2). */
  volume: z.number().min(0).max(2).default(1),
  /** Overrides the sound's own looping (omitted: as the sound says). */
  loop: z.boolean().optional(),
  /** Starts when the scene starts. */
  autoplay: z.boolean().default(true),
  /** `true`: comes from this object and fades with distance; `false`: heard everywhere at the same level. */
  spatial: z.boolean().default(true),
  /** Heard up to this many meters away (omitted: the sound's own radius). */
  radius: z.number().min(0.5).max(5000).optional(),
  /** Playback speed and pitch (0.5 an octave down, 2 an octave up). */
  pitch: z.number().min(0.1).max(4).default(1),
  /** Mix group (omitted: the sound's own). */
  group: z.enum(SOUND_GROUPS).optional(),
  /** Seconds it takes to fade in when it starts. */
  fadeIn: z.number().min(0).max(30).default(0),
  /** Sounds dull and quieter behind walls and hills. */
  muffle: z.boolean().default(true),
  /** Also plays whenever game code emits this event (`game.events.emit(name)`). */
  on: z.string().min(1).max(80).optional(),
})
export type SoundComponent = z.infer<typeof SoundComponentSchema>

// --- refs and parsing -------------------------------------------------------------

export type SoundParseResult = { ok: true; doc: SoundDoc; warnings: string[] } | { ok: false; error: string }

function issues(error: z.ZodError): string {
  return error.issues
    .slice(0, 6)
    .map((issue) => {
      const path = issue.path.length ? issue.path.join('.') : '(root)'
      let message = issue.message
      if (issue.code === 'unrecognized_keys') message = `unknown field${issue.keys.length > 1 ? 's' : ''} ${issue.keys.join(', ')}`
      if (issue.code === 'invalid_union' && path.endsWith('source')) message = `needs a "type": one of ${SOURCE_TYPES.join(', ')}, with that type's fields`
      return `${path}: ${message}`
    })
    .join('\n')
}

function rangeMax(range: SoundRange): number {
  return typeof range === 'number' ? range : Math.max(range[0], range[1])
}

/** What the schema cannot check: a recipe or files, layers inside the length. */
function integrity(doc: SoundDoc): { error: string | null; warnings: string[] } {
  const warnings: string[] = []
  if (doc.layers && doc.files) return { error: 'A sound has either "layers" (a recipe) or "files" (audio files), not both.', warnings }
  const program = isProgram(doc)
  if (program && (doc.layers || doc.files)) return { error: `A sound made by a program ("code") has no "${doc.layers ? 'layers' : 'files'}": what it is made of is in the program.`, warnings }
  if (!doc.layers && !doc.files && !program) return { error: 'A sound needs "code" (a program that makes it), "layers" (a recipe the engine renders) or "files" (audio files in the project). See engine_reference("sound-as-code").', warnings }
  if (!program) {
    const only = (['sliders', 'parts', 'takes', 'live'] as const).find((field) => doc[field] !== undefined)
    if (only) return { error: `${only}: only a sound made by a program ("code") has this.`, warnings }
    if (doc.length > 30) return { error: 'length: a recipe can last 30 seconds. A sound made by a program ("code") can last longer.', warnings }
  } else {
    const wrong = programProblems(doc)
    if (doc.parts?.some((p) => p.layer)) wrong.push('parts: "layer" is for songs.')
    if (doc.parts?.some((p) => p.levels)) wrong.push('parts: "levels" is for songs with sections. Use "gain".')
    if (wrong.length) return { error: wrong.slice(0, 6).join('\n'), warnings }
    if (doc.reverb) warnings.push('"reverb" is for recipes and does nothing here: make the place in the program (dsp.space).')
    if (doc.loop && doc.takes) warnings.push('A loop that has takes starts with one of them at random and stays with it.')
  }
  if (doc.layers) {
    if (doc.layers.length === 0) return { error: 'layers: a recipe needs at least one layer.', warnings }
    doc.layers.forEach((layer, i) => {
      if (rangeMax(layer.start) >= doc.length) warnings.push(`layers.${i} starts at or after the end of the sound (length ${doc.length} s), so it is never heard.`)
      if (layer.source.type === 'tone' && rangeMax(layer.source.pitch) > 20000) warnings.push(`layers.${i}: a pitch above 20000 Hz cannot be heard.`)
    })
    if (doc.loop && doc.length < 0.2) warnings.push('A looping recipe shorter than 0.2 s repeats audibly; 2..8 s loops sound natural.')
  }
  if (doc.files) {
    for (const file of doc.files) {
      const ext = file.split('.').pop()?.toLowerCase() ?? ''
      if (!(AUDIO_EXTENSIONS as readonly string[]).includes(ext)) return { error: `files: "${file}" is not an audio file (${AUDIO_EXTENSIONS.join(', ')}).`, warnings }
    }
  }
  return { error: null, warnings }
}

/** Validates an already parsed value as a sound. Errors name the field and what is allowed. */
export function validateSound(value: unknown): SoundParseResult {
  const parsed = SoundDocSchema.safeParse(value)
  if (!parsed.success) return { ok: false, error: issues(parsed.error) }
  const { error, warnings } = integrity(parsed.data)
  if (error) return { ok: false, error }
  return { ok: true, doc: parsed.data, warnings }
}

/** Parses sound file text. Never throws. */
export function parseSound(text: string): SoundParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${(err as Error).message}` }
  }
  return validateSound(raw)
}

export function isSoundPath(path: string): boolean {
  return path.toLowerCase().endsWith(SOUND_FILE_SUFFIX)
}

export function isAudioPath(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  return (AUDIO_EXTENSIONS as readonly string[]).includes(ext)
}

export function isBuiltinSound(ref: string): boolean {
  return ref.startsWith(BUILTIN_SOUND_PREFIX)
}

/** "coin" -> "builtin:coin"; paths stay as they are. */
export function soundRef(name: string): string {
  if (typeof name !== 'string' || !name) throw new TypeError('A sound name is needed: a built-in like "coin", a project file like "sounds/zap.sound.json" or an audio file like "assets/sfx/jump.wav".')
  if (name.startsWith(BUILTIN_SOUND_PREFIX) || name.includes('/') || name.includes('.')) return name
  return `${BUILTIN_SOUND_PREFIX}${name}`
}
