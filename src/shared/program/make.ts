/**
 * Makes a whole song or sound from its frame: runs the program (or finds the runs it made before),
 * takes in audio files that are parts, and mixes everything as the person set it. Where programs run
 * and files are read is up to `tools`: the editor's song worker and the tests use the same code.
 */
import type { Stereo, TrackAudio } from '../music/engine/types'
import { longHash } from '../music/rendered'
import { cleanPath } from '../music/code/sounds'
import { jobKey, planRuns, PROGRAM_SAMPLE_RATE, samplesOf, type PlannedRun, type ProgramFrame } from './frame'
import type { ProgramJob, RunInfo } from './job'
import { layParts } from './lay'
import { partLevels, type SoundPart } from './format'
import { keepUnder, leveled, mixParts, momentary, settingsOf, type HeardPart, type LoopPlace, type MadePart, type Mixed } from './mix'
import { songTimes, type ProgramSong } from './song'
import { widen } from '../music/engine/types'

export interface MakeTools {
  /** Runs a program; throws with what went wrong. */
  run(job: ProgramJob): Promise<{ key: string; info: RunInfo }>
  part(job: ProgramJob, key: string, index: number): Promise<TrackAudio>
  /** A sound file of the project, at 48 kHz. `id` is "path#hash". */
  file(id: string): Promise<TrackAudio>
  /** Has a mix ready under this id for a run that names it. */
  give(id: string, mix: Stereo): Promise<void>
}

export interface MadeRun {
  take: number
  step: number
  /** Samples of one round, and behind an intro the start that comes again. */
  samples: number
  again: number
  /** Samples of ringing laid over the loop's start. */
  tail: number
  mixed: Mixed
}

export interface Made {
  frame: ProgramFrame
  runs: MadeRun[]
  sampleRate: number
  /** Samples that play once before the part that goes round. */
  intro: number
  /** Every part, in order: the program's, then the files. */
  parts: string[]
  /** What the frame says about parts that are not there. */
  unknown: string[]
  master: boolean
  /** dB everything was turned down by. */
  down: number
  faults: string[]
  notes: string[]
  logs: string[]
  /** What the runs took, in milliseconds. */
  ms: number
}

const same = (runs: readonly { info: RunInfo }[], what: 'faults' | 'notes' | 'logs'): string[] => {
  // The takes of a sound usually say the same.
  const lines = runs.flatMap(({ info }, i) => info[what].map((line) => ({ line, i })))
  return [...new Set(lines.map((l) => l.line))].map((line) => {
    const where = lines.filter((l) => l.line === line)
    return runs.length > 1 && where.length < runs.length ? `Take ${where.map((w) => w.i + 1).slice(0, 6).join(', ')}: ${line}` : line
  })
}

/** The parts that are audio files, laid out like the others. */
async function fileParts(frame: ProgramFrame, tools: MakeTools, samples: number | null, least: number): Promise<{ parts: MadePart[]; samples: number; again: number; tail: number; faults: string[]; notes: string[] } | null> {
  const files = frame.parts.filter((p) => p.file)
  if (!files.length) return null
  const raw = []
  for (const { name, file } of files) {
    const path = cleanPath(file!)
    const hash = frame.supplied.$sounds?.[path]
    if (!hash) throw new Error(`The part "${name}" is ${path}, and there is no such sound file in the project.`)
    const audio = await tools.file(`${path}#${hash}`)
    const { L, R } = widen(audio)
    raw.push({ name, channels: audio.R === audio.L ? [L] : [L, R], endless: false })
  }
  const laid = layParts(raw, { samples, loops: frame.loop, intro: Math.round(frame.intro * PROGRAM_SAMPLE_RATE), sampleRate: PROGRAM_SAMPLE_RATE, least, file: frame.path })
  return { ...laid, parts: laid.parts.map(({ name, channels }) => ({ name, audio: async () => ({ sampleRate: PROGRAM_SAMPLE_RATE, L: channels[0]!, R: channels[1] ?? channels[0]! }) })) }
}

/** A part as long as the others: the loop's start that comes again behind an intro goes on. */
function extend(audio: TrackAudio, length: number, intro: number, samples: number): TrackAudio {
  if (audio.L.length >= length) return audio
  const longer = <T extends Float32Array | Int16Array>(x: T): T => {
    const out = new (x.constructor as new (n: number) => T)(length)
    out.set(x)
    for (let i = x.length; i < length; i++) out[i] = x[intro + i - samples] ?? 0
    return out
  }
  const L = longer(audio.L as Float32Array)
  return { ...audio, L, R: audio.R === audio.L ? L : longer(audio.R as Float32Array) } as TrackAudio
}

export type OnPart = (run: PlannedRun | null, part: HeardPart & { key: string }, info: { samples: number; again: number }) => Promise<void>

export async function makeFrame(frame: ProgramFrame, tools: MakeTools, onPart?: OnPart): Promise<Made> {
  const plan = planRuns(frame)
  const rate = PROGRAM_SAMPLE_RATE
  const intro = Math.round(frame.intro * rate)
  // Side by side: whoever runs them says how many at once.
  const done = await Promise.all(plan.map(async (planned) => ({ planned, ...(await tools.run(planned.job)) })))
  const master = done[0]?.info.master ?? false
  const layers = frame.layers.map((l) => l.name)
  const levels = JSON.stringify([frame.parts.map(partLevels), layers, frame.supplied.$sounds])
  const sections = frame.kind === 'song' ? songTimes(frame.doc as ProgramSong).sections : []
  const faults = same(done, 'faults')
  const notes = same(done, 'notes')
  const names: string[] = []
  const runs: MadeRun[] = []
  for (const run of done.length ? done : [null]) {
    const files = await fileParts(frame, tools, run ? run.info.samples : frame.seconds === null ? null : samplesOf(frame.seconds), master ? 6 * rate : 0)
    const samples = Math.max(run?.info.samples ?? 0, files?.samples ?? 0)
    const again = Math.max(run?.info.again ?? 0, files?.again ?? 0)
    const place: LoopPlace = { loops: frame.loop, intro, again }
    const length = frame.loop ? samples + again : samples
    const levelsOf = (name: string): SoundPart['levels'] => settingsOf(frame.parts, name)?.levels
    // In bars where the song has a tempo.
    const { bar } = frame.kind === 'song' ? songTimes(frame.doc as ProgramSong) : { bar: 0 }
    const sampleAt = (place: number): number => Math.round((bar ? (place - 1) * bar : place) * rate)
    const momentsOf = (name: string): SoundPart['moments'] => settingsOf(frame.parts, name)?.moments
    const whole = async (name: string, audio: Promise<TrackAudio>): Promise<TrackAudio> => {
      const long = frame.loop ? extend(await audio, length, intro, samples) : await audio
      const byName = levelsOf(name)
      const set = byName && sections.length ? leveled(long, sections.map((s) => ({ from: Math.round(s.start * rate), db: byName[s.name] ?? 0 })), place, samples) : long
      const moments = momentsOf(name)
      return moments?.length ? momentary(set, moments.map((m) => ({ from: sampleAt(m.from), to: sampleAt(m.to), db: m.gain })), place, samples) : set
    }
    const own = run?.info.parts.map(({ name }, i): MadePart => ({ name, audio: () => whole(name, tools.part(run.planned.job, run.key, i)) })) ?? []
    const more = files?.parts.map((p): MadePart => ({ name: p.name, audio: () => whole(p.name, p.audio()) })) ?? []
    const parts = [...own.filter((p) => !more.some((m) => m.name === p.name)), ...more]
    for (const p of parts) if (!names.includes(p.name)) names.push(p.name)
    if (!runs.length && files) {
      faults.push(...files.faults)
      notes.push(...files.notes)
    }
    let turn = 0
    const runMaster = run && master ? async (mix: Stereo): Promise<Stereo> => {
      const id = `mix#${longHash(`${jobKey(run.planned.job)} ${levels} ${turn++}`)}`
      await tools.give(id, mix)
      const job: ProgramJob = { ...run.planned.job, kind: 'master', samples: mix.L.length, mix: id }
      const mastered = await tools.run(job)
      if (!runs.length) {
        for (const line of mastered.info.faults) if (!faults.includes(`Master: ${line}`)) faults.push(`Master: ${line}`)
        for (const line of mastered.info.notes) if (!notes.includes(line)) notes.push(line)
      }
      return widen(await tools.part(job, mastered.key, 0))
    } : null
    const mixed = await mixParts(parts, length, rate, frame.parts, layers, place, runMaster, onPart && ((part) => onPart(run?.planned ?? null, { ...part, key: `${run?.key ?? levels} ${part.name}${levelsOf(part.name) ? JSON.stringify(levelsOf(part.name)) : ''}${momentsOf(part.name)?.length ? JSON.stringify([momentsOf(part.name), bar]) : ''}` }, { samples, again })))
    runs.push({ take: run?.planned.take ?? 0, step: run?.planned.step ?? 0, samples: frame.loop ? samples : mixed.mix.L.length, again, tail: Math.max(run?.info.tail ?? 0, files?.tail ?? 0), mixed })
  }
  const mixes = keepUnder(runs.map((r) => r.mixed))
  runs.forEach((r, i) => (r.mixed = mixes[i]!))
  return {
    frame,
    runs,
    sampleRate: rate,
    intro,
    parts: names,
    unknown: frame.parts.filter((p) => !p.file && !names.some((n) => settingsOf([p], n))).map((p) => p.name),
    master,
    down: mixes[0]!.down,
    faults,
    notes,
    logs: same(done, 'logs'),
    ms: done.reduce((most, { info }) => Math.max(most, info.ms), 0),
  }
}
