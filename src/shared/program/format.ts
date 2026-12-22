/**
 * Sounds and songs made by a program: the file (`*.sound.json`, `*.song.json`) is a frame with what
 * the person controls (name, sliders, the level of each part, takes, notes), and `code` names the
 * JavaScript file that makes the audio (see ./README.md). Parts can also be audio files made
 * elsewhere, with the `script` that made them kept beside them.
 */
import { z } from 'zod'

/** What a program may use. Said in the guide and in every message about a limit. */
export const PROGRAM_LIMITS = {
  /** One run (one take, one step of a live slider). */
  minutes: 5,
  /** The longest sound or song, in seconds. */
  seconds: 360,
  /** Of the process it runs in. */
  memoryMb: 4096,
  /** All parts of one run together, in minutes of stereo sound. */
  partMinutes: 90,
  parts: 200,
  takes: 16,
  steps: 8,
  codeLength: 1_000_000,
} as const

export const LIMITS_TEXT = `one run may take ${PROGRAM_LIMITS.minutes} minutes and ${PROGRAM_LIMITS.memoryMb / 1024} GB of memory, a sound or song may last ${PROGRAM_LIMITS.seconds / 60} minutes, and all parts together ${PROGRAM_LIMITS.partMinutes} minutes`

const label = z.string().trim().min(1).max(60)
const projectFile = (what: string, pattern: RegExp) => z.string().max(300).regex(pattern, what).refine((p) => !/^[/\\]|^[a-z][a-z0-9+.-]*:|(?:^|[/\\])\.\.(?:[/\\]|$)/i.test(p), 'must be a path inside the project')

export const CodeFileSchema = projectFile('a JavaScript file of the project, like "music/night-train.js"', /\.(?:js|mjs|ts)$/i)
const AudioFileSchema = projectFile('an audio file of the project, like "music/drums.wav"', /\.(?:wav|mp3|ogg|oga|opus|flac|m4a|aac|webm)$/i)
export const ScriptFileSchema = projectFile('the file that made the audio, like "music/train.py"', /\.[a-z0-9]{1,12}$/i)

const SLIDER_NAME = /^[A-Za-z_$][\w$]*$/

export const SoundSliderSchema = z.strictObject({
  /** What the person reads (left out: the name). */
  label: z.string().trim().min(1).max(40).optional(),
  /** What turning it up does, in a few words. */
  about: z.string().max(160).optional(),
  value: z.number(),
  min: z.number().default(0),
  max: z.number().default(1),
  step: z.number().positive().optional(),
  unit: z.string().max(8).optional(),
})
export type SoundSlider = z.infer<typeof SoundSliderSchema>
export const SoundSlidersSchema = z.record(z.string().regex(SLIDER_NAME, 'a name the code can read, like "drive"'), SoundSliderSchema)

export const SoundPartSchema = z.strictObject({
  /** The name the program gives it. */
  name: label,
  /** dB on top of what the program made. */
  gain: z.number().min(-60).max(24).optional(),
  /** Songs: dB louder or softer in a section, by its name. */
  levels: z.record(label, z.number().min(-60).max(24)).optional(),
  /** dB louder or softer for a moment only. `from` and `to` in bars counted from 1 (12.5: halfway through bar 12) where the song has a tempo, in seconds everywhere else. */
  moments: z.array(z.strictObject({ from: z.number().min(0), to: z.number().min(0), gain: z.number().min(-60).max(24) })).max(200).optional(),
  mute: z.boolean().optional(),
  /** Songs: heard only while the game has that layer up. */
  layer: label.optional(),
  /** The part is this audio file instead of something the program returns. */
  file: AudioFileSchema.optional(),
})
export type SoundPart = z.infer<typeof SoundPartSchema>

/** A slider the game moves while the sound plays. The program runs at `steps` values of it, and the game glides between them. */
export const LiveSchema = z.strictObject({
  slider: z.string().min(1).max(40),
  steps: z.number().int().min(2).max(PROGRAM_LIMITS.steps).default(5),
  /** The pitch heard at the slider's lowest and highest value (any unit): what lies between two steps glides there instead of fading. */
  pitch: z.strictObject({ from: z.number().positive(), to: z.number().positive() }).optional(),
})
export type LiveSlider = z.infer<typeof LiveSchema>

/**
 * How recordings are tuned. 2: every note of a recorded instrument by what an ear hears of it, and
 * muted strings do not go flat. Left out: as before, so older songs sound the same. New files get 2.
 */
export const TUNING = 2
export const TuningSchema = z.number().int().min(1).max(TUNING)

/** What a part sounds like is set in these fields; everything else about it is not in the audio. */
export const partLevels = (part: Partial<SoundPart>): unknown[] => {
  const { name, gain, levels, mute, layer, file, moments } = part
  return [name, gain ?? 0, levels, !!mute, layer, file, ...(moments?.length ? [moments] : [])]
}

/** Where the person's own settings are ("sliders/drive/value"): the agent's tools leave them as they are. */
export const HandSchema = z.array(z.string().max(200)).max(200)

/** What a program adds to a sound file (../sound/format puts it with the fields every sound has). */
export const soundProgramFields = {
  code: CodeFileSchema.optional(),
  script: ScriptFileSchema.optional(),
  sliders: SoundSlidersSchema.optional(),
  parts: z.array(SoundPartSchema).max(PROGRAM_LIMITS.parts).optional(),
  /** Versions of a one-shot, each made by its own run; the game never plays the same one twice in a row. */
  takes: z.number().int().min(1).max(PROGRAM_LIMITS.takes).optional(),
  live: LiveSchema.optional(),
  seed: z.number().int().optional(),
  tuning: TuningSchema.optional(),
  hand: HandSchema.optional(),
}

/** What is wrong with sliders, parts and the live slider, in words. */
export function programProblems(doc: { sliders?: Record<string, SoundSlider>; parts?: SoundPart[]; live?: LiveSlider }): string[] {
  const out: string[] = []
  for (const [name, s] of Object.entries(doc.sliders ?? {})) {
    if (!(s.max > s.min)) out.push(`sliders.${name}: max must be more than min.`)
    else if (s.value < s.min || s.value > s.max) out.push(`sliders.${name}: value ${s.value} is not between min ${s.min} and max ${s.max} (0 and 1 when they are left out).`)
  }
  const names = (doc.parts ?? []).map((p) => p.name)
  for (const p of doc.parts ?? []) for (const m of p.moments ?? []) if (m.to <= m.from) out.push(`parts, "${p.name}": a moment goes from ${m.from} to ${m.to}: "to" must be later.`)
  for (const name of new Set(names.filter((n, i) => names.indexOf(n) !== i))) out.push(`Two parts are called "${name}": each needs its own name.`)
  if (doc.live && !Object.hasOwn(doc.sliders ?? {}, doc.live.slider)) out.push(`live.slider: there is no slider "${doc.live.slider}" (sliders: ${Object.keys(doc.sliders ?? {}).join(', ') || 'none'}).`)
  return out
}

/** The values the program reads. */
export const sliderValues = (sliders: Record<string, SoundSlider> | undefined): Record<string, number> => Object.fromEntries(Object.entries(sliders ?? {}).map(([name, s]) => [name, s.value]))

/** The values of a live slider that are rendered, lowest first. */
export function liveValues(slider: SoundSlider, steps: number): number[] {
  return Array.from({ length: steps }, (_, i) => slider.min + ((slider.max - slider.min) * i) / (steps - 1))
}

/** Whether a song or sound as written is made by a program or put together from audio files (no recipe, no tracks). */
export function isProgram(doc: unknown): boolean {
  const d = doc as { code?: unknown; parts?: unknown; tracks?: unknown; layers?: unknown; files?: unknown } | null
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false
  if (typeof d.code === 'string') return true
  return d.tracks === undefined && d.files === undefined && Array.isArray(d.parts) && d.parts.some((p) => typeof (p as { file?: unknown } | null)?.file === 'string')
}

