/**
 * From a frame (a song or sound file with `code`, everything it needs in it) to the runs that make
 * it: one for a song, one per take and step of its live slider for a sound. What the audio depends on
 * is in the runs and in `programAudioKey`; levels and mutes are only in the second, so changing one
 * never runs the program again.
 */
import { SOUND_FILE_SUFFIX, validateSound, type SoundDoc } from '../sound/format'
import { cleanPath } from '../music/code/sounds'
import { hashText, longHash } from '../music/rendered'
import { liveValues, sliderValues, type LiveSlider, type SoundPart, type SoundSlider } from './format'
import { programSounds, type Supplied } from './code'
import type { ProgramJob } from './job'
import { songForProgram, songTimes, validateProgramSong, type ProgramSong } from './song'

/** Goes up when programs are run or mixed differently, so every render is made again. */
export const PROGRAM_RENDER_VERSION = 1
export const PROGRAM_SAMPLE_RATE = 48000

export interface ProgramFrame {
  kind: 'song' | 'sound'
  path: string
  name: string
  doc: ProgramSong | SoundDoc
  code: string | null
  sliders: Record<string, SoundSlider>
  parts: SoundPart[]
  layers: { name: string; on?: boolean }[]
  loop: boolean
  /** Seconds; null when the sound itself says. */
  seconds: number | null
  intro: number
  takes: number
  live: LiveSlider | null
  supplied: Supplied
  warnings: string[]
}

/** The file without what was put into it for a run. */
export function withoutSupplies<T>(doc: T): T {
  if (!doc || typeof doc !== 'object') return doc
  const { $code: _code, $sounds: _sounds, ...rest } = doc as Record<string, unknown>
  return rest as T
}

/** Reads a frame; throws with what is wrong. `doc` as written, with its supplies (./code.ts). */
export function readFrame(path: string, doc: unknown): ProgramFrame {
  const { $code, $sounds } = (doc ?? {}) as Supplied
  const supplied: Supplied = { ...($code ? { $code } : {}), ...($sounds ? { $sounds } : {}) }
  const written = withoutSupplies(doc)
  if (path.toLowerCase().endsWith(SOUND_FILE_SUFFIX)) {
    const parsed = validateSound(written)
    if (!parsed.ok) throw new Error(parsed.error)
    const d = parsed.doc
    return {
      kind: 'sound', path, name: d.name, doc: d, code: d.code ? cleanPath(d.code) : null, sliders: d.sliders ?? {}, parts: d.parts ?? [], layers: [], loop: d.loop,
      seconds: typeof (written as { length?: unknown }).length === 'number' ? d.length : null,
      intro: 0, takes: d.takes ?? 1, live: d.live ?? null, supplied, warnings: parsed.warnings,
    }
  }
  const parsed = validateProgramSong(written)
  if (!parsed.ok) throw new Error(parsed.error)
  const d = parsed.doc
  const { seconds, intro } = songTimes(d)
  return { kind: 'song', path, name: d.name, doc: d, code: d.code ? cleanPath(d.code) : null, sliders: d.sliders ?? {}, parts: d.parts ?? [], layers: d.layers ?? [], loop: d.loop, seconds, intro, takes: 1, live: null, supplied, warnings: parsed.warnings }
}

export interface PlannedRun {
  take: number
  /** Of the live slider, from its lowest value on; 0 without one. */
  step: number
  key: string
  job: ProgramJob
}

export const samplesOf = (seconds: number): number => Math.max(1, Math.round(seconds * PROGRAM_SAMPLE_RATE))
export const jobKey = (job: ProgramJob): string => longHash(`${PROGRAM_RENDER_VERSION}${JSON.stringify(job)}`)

/** The runs a frame needs, takes first, then steps within each. None when it is only audio files. */
export function planRuns(frame: ProgramFrame): PlannedRun[] {
  const { code, supplied, doc, live } = frame
  if (!code) return []
  const files = supplied.$code ?? {}
  if (!Object.hasOwn(files, code)) throw new Error(`${code} was not found. Write the program there: export default function (audio, dsp) { … return sound }`)
  const named = programSounds(files)
  const sounds: Record<string, string> = Object.fromEntries(named.recordings.map((name) => [name, name]))
  for (const file of named.files) {
    const hash = supplied.$sounds?.[file]
    if (!hash) throw new Error(`${code} plays "${file}", and there is no such sound file in the project.`)
    sounds[file] = `${file}#${hash}`
  }
  const music = frame.kind === 'song' ? songForProgram(doc as ProgramSong, PROGRAM_SAMPLE_RATE) : null
  const base = (doc.seed ?? 1) * 7919
  const values = sliderValues(frame.sliders)
  const steps = live ? liveValues(frame.sliders[live.slider]!, live.steps) : [null]
  return Array.from({ length: frame.takes }, (_, take) => steps.map((value, step): PlannedRun => {
    const job: ProgramJob = {
      kind: 'sound',
      file: code,
      files,
      sampleRate: PROGRAM_SAMPLE_RATE,
      samples: frame.seconds === null ? null : samplesOf(frame.seconds),
      loops: frame.loop,
      intro: Math.round(frame.intro * PROGRAM_SAMPLE_RATE),
      sliders: value === null ? values : { ...values, [live!.slider]: value },
      take,
      takes: frame.takes,
      // The steps of a live slider are the same take, so they fit together.
      seed: (base + take * 104729) >>> 0,
      song: music?.song ?? null,
      score: music && Object.keys(music.score).length ? music.score : null,
      ...(Object.keys(sounds).length ? { sounds } : {}),
    }
    return { take, step, key: jobKey(job), job }
  })).flat()
}

/** Fields of a file that change how the game plays its audio, or only what is said about it. */
export const NOT_IN_AUDIO = ['name', 'description', 'volume', 'hand', 'script', 'format', 'version', 'category', 'group', 'radius', 'near', 'variation', 'priority', 'duck', 'maxInstances', 'cooldown']

/** What the audio of a frame depends on. `doc` as written, with its supplies. */
export function programAudioKey(doc: unknown): string {
  const { sliders, layers, live, parts, ...rest } = (doc ?? {}) as Record<string, unknown>
  for (const name of NOT_IN_AUDIO) delete rest[name]
  const list = (sliders && typeof sliders === 'object' ? Object.entries(sliders) : []) as [string, Partial<SoundSlider> | null][]
  const moved = (live as Partial<LiveSlider> | undefined)?.slider
  const values = list.map(([name, s]) => (name === moved ? [name, s?.min ?? 0, s?.max ?? 1] : [name, s?.value]))
  const levels = Array.isArray(parts) ? parts.map((p) => { const { name, gain, levels, mute, layer, file } = (p ?? {}) as Partial<SoundPart>; return [name, gain ?? 0, levels, !!mute, layer, file] }) : []
  const named = Array.isArray(layers) ? layers.map((l) => (l as { name?: unknown } | null)?.name) : []
  return hashText(`p${PROGRAM_RENDER_VERSION}${JSON.stringify([rest, values, live, levels, named])}`)
}

