/**
 * Songs and sounds made by a program, in the song worker: their runs come from the instrument
 * sandbox (through the editor, which hands it the sounds it wants), are mixed here as the person set
 * them, and become the same Ogg Opus files as every song. A run is kept on disk by the main process,
 * so another level or mute only mixes again.
 */
import { inSixteenBits } from '@shared/music/code/rpc'
import type { TrackAudio } from '@shared/music/engine/types'
import { RecentTracks } from '@shared/music/render'
import { longHash, songRenderId, SONG_RENDER_VERSION } from '@shared/music/rendered'
import type { Steps, SongWork } from '@shared/music/work'
import { PROGRAM_RENDER_VERSION, programAudioKey, readFrame } from '@shared/program/frame'
import { liveValues } from '@shared/program/format'
import type { ProgramJob, RunInfo } from '@shared/program/job'
import { makeFrame, type Made, type MakeTools } from '@shared/program/make'
import { levelStep, levelsOver, type Levels } from '@shared/program/moment'
import { isMono } from '@shared/program/mix'
import type { AnyRender, SoundRender } from '@shared/program/rendered'
import { loudest } from '@shared/program/loudness'
import { linesOf, partLevels, sectionsOf, songReport, soundReport, type PartMeasure, type ProgramDrawing, type ProgramReport } from '@shared/program/report'
import { songTimes, type ProgramSong } from '@shared/program/song'
import { measureLoudness } from '@shared/music/engine/analysis/loudness'
import type { SongAsks } from './protocol'

type Ask = <K extends keyof SongAsks>(what: K, about: SongAsks[K]['with'], transfer?: Transferable[]) => Promise<SongAsks[K]['answer']>
type Study = <T>(steps: Steps<T>, urgent: boolean) => Promise<{ value: T }>

/** Parts being measured at the same time: each is a copy. */
const AT_ONCE = 4

export interface MadeFile {
  key: string
  made: Made
  measures: PartMeasure[]
  levels: ProgramDrawing['parts']
}

export class Programs {
  private readonly parts: RecentTracks
  private readonly mixes = new Map<string, ReturnType<typeof inSixteenBits>>()
  /** What was made last: what was just checked is what the game and a listener want next. */
  private last: MadeFile | null = null

  constructor(private readonly ask: Ask, private readonly study: Study, memory: number) {
    this.parts = new RecentTracks(memory)
  }

  private readonly tools: MakeTools = {
    run: (job) => this.run(job, false),
    part: (job, key, index) => this.part(job, key, index),
    file: async (id) => {
      const { left, right, scale } = await this.ask('file', id)
      const L = left as Int16Array<ArrayBuffer>
      return { sampleRate: 48000, scale, L, R: right ? (right as Int16Array<ArrayBuffer>) : L }
    },
    give: async (id, mix) => {
      this.mixes.clear()
      this.mixes.set(id, inSixteenBits(mix.L, mix.R))
    },
  }

  private async run(job: ProgramJob, fresh: boolean): Promise<{ key: string; info: RunInfo }> {
    const mix = job.mix ? this.mixes.get(job.mix) : undefined
    const { key, ...info } = await this.ask('program', { job, fresh, ...(mix ? { mix: { left: mix.L, right: mix.R, scale: mix.scale } } : {}) })
    return { key, info }
  }

  private async part(job: ProgramJob, key: string, index: number): Promise<TrackAudio> {
    const name = `${key} ${index}`
    const known = this.parts.get(name)
    if (known) return known.audio
    let played = await this.ask('part', { key, index })
    if (!played) {
      // Gone from the disk since (the cache is swept): made once more.
      await this.run(job, true)
      played = await this.ask('part', { key, index })
    }
    if (!played) throw new Error(`${job.file}: what it made could not be kept. Is the disk full?`)
    const audio: TrackAudio = { sampleRate: job.sampleRate, ...played }
    if (job.kind === 'sound') this.parts.set(name, { audio: { ...audio, key: name } as never, warnings: [] })
    return audio
  }

  /** The finished sound; `measured`: with what a report needs to know about its parts. */
  async make(path: string, doc: unknown, urgent: boolean, measured: boolean): Promise<MadeFile> {
    const key = `${path} ${programAudioKey(doc)}`
    if (this.last?.key === key && (!measured || this.last.measures.length)) return { ...this.last, made: { ...this.last.made, frame: readFrame(path, doc) } }
    const frame = readFrame(path, doc)
    this.last = null
    const measures: Promise<PartMeasure>[] = []
    const listen = measured && frame.kind === 'song' ? linesOf(frame.doc as ProgramSong) : null
    const levels: ProgramDrawing['parts'] = []
    const made = await makeFrame(frame, this.tools, measured ? async (planned, part, { samples, again }) => {
      // The first take stands for the others.
      if (planned && (planned.take || planned.step)) return
      const { name, gain, audio } = part
      const sections = sectionsOf({ frame }, samples / audio.sampleRate)
      const work: SongWork = { kind: 'measure', key: longHash(JSON.stringify([part.key, samples, again, sections, ...(listen ? [listen] : [])])), audio, loop: false, sections, ...(listen ? { listen: { name, ...listen } } : {}) }
      levels.push({ name, levels: partLevels(audio, samples, gain) })
      measures.push(this.study((function* (): Steps<PartMeasure> {
        const [measure] = yield [work]
        return { name, gain, measure: measure as PartMeasure['measure'] }
      })(), urgent).then((r) => r.value))
      if (measures.length >= AT_ONCE) await measures[measures.length - AT_ONCE]
    } : undefined)
    this.mixes.clear()
    const file: MadeFile = { key, made, measures: await Promise.all(measures), levels }
    // A song made in the background does not take the place of the one someone works on.
    if (urgent) this.last = file
    return file
  }

  /** How loud each part that is heard is over time, of a sound's first take. */
  async levels(path: string, doc: unknown): Promise<Levels> {
    const parts: Levels['parts'] = []
    let seconds = 0
    await makeFrame(readFrame(path, doc), this.tools, async (planned, { name, gain, audio }, { samples }) => {
      if (planned && (planned.take || planned.step)) return
      seconds = Math.min(samples, audio.L.length) / audio.sampleRate
      parts.push({ name, db: levelsOver(audio, gain, seconds) })
    })
    this.mixes.clear()
    return { seconds, step: levelStep(seconds), parts }
  }

  async report({ made, measures, levels }: MadeFile, urgent: boolean): Promise<ProgramReport> {
    if (made.frame.kind === 'sound') return soundReport(made, measures, levels)
    return (await this.study(songReport(made, measures, levels), urgent)).value
  }
}

const PEAKS = 240

/** Whether sounds next to each other are nearly the same wave. */
function alike(steps: readonly Float32Array[]): boolean {
  return steps.slice(1).every((b, k) => {
    const a = steps[k]!
    let [aa, ab, bb] = [0, 0, 0]
    for (let i = 0; i < Math.min(a.length, b.length); i += 3) {
      aa += a[i]! * a[i]!
      ab += a[i]! * b[i]!
      bb += b[i]! * b[i]!
    }
    return ab > 0.6 * Math.sqrt(aa * bb)
  })
}

/** How the game finds and plays it. `lead`: samples of the loop before and after itself. */
export function describeMade(path: string, doc: unknown, made: Made, lead: number): AnyRender {
  const { frame, runs, sampleRate: rate } = made
  const key = programAudioKey(doc)
  const { mix, stems } = runs[0]!.mixed
  const length = runs[0]!.samples
  const peaks: number[] = []
  for (let i = 0; i < PEAKS; i++) {
    let low = 0
    let high = 0
    for (let k = Math.floor((i * length) / PEAKS); k < Math.floor(((i + 1) * length) / PEAKS); k++) {
      const v = (mix.L[k]! + mix.R[k]!) / 2
      if (v < low) low = v
      else if (v > high) high = v
    }
    peaks.push(Math.round(low * 1000) / 1000, Math.round(high * 1000) / 1000)
  }
  const file = (i: number): string => `${songRenderId(path)}.${key}-${i}.ogg`
  if (frame.kind === 'sound') {
    const steps = frame.live?.steps ?? 1
    const render: SoundRender = {
      version: PROGRAM_RENDER_VERSION, sound: path, key, loop: frame.loop, seconds: length / rate, lead: lead / rate,
      takes: Array.from({ length: frame.takes }, (_, t) => Array.from({ length: steps }, (__, s) => file(t * steps + s))),
      ...(frame.live ? { live: { slider: frame.live.slider, min: liveValues(frame.sliders[frame.live.slider]!, steps)[0]!, max: liveValues(frame.sliders[frame.live.slider]!, steps).at(-1)!, ...(frame.live.pitch ? { pitch: frame.live.pitch } : {}), alike: alike(runs.slice(0, steps).map((r) => r.mixed.mix.L)) } } : {}),
      parts: made.parts,
      peaks,
      loudness: loudest(mix, frame.loop ? Math.min(3, length / rate) : 0.1),
    }
    return render
  }
  const times = songTimes(frame.doc as ProgramSong)
  const { again } = runs[0]!
  return {
    version: SONG_RENDER_VERSION, song: path, key, seconds: length / rate,
    ...(made.intro ? { intro: made.intro / rate, again: again / rate } : {}),
    lead: lead / rate,
    loop: frame.loop,
    // Without a tempo the music moves on at the next second.
    barSeconds: times.bar || 1,
    sections: times.sections.map(({ name, start, end }) => ({ name, start, end })),
    stems: stems.map((s, i) => ({ layer: s.layer, file: file(i) })),
    parts: made.parts,
    peaks,
    loudness: Math.round(measureLoudness(mix).integrated * 10) / 10,
  }
}

/** The audio of every file its description names, in the same order. */
export const madeAudio = (made: Made): { audio: { L: Float32Array; R: Float32Array }; mono: boolean }[] =>
  (made.frame.kind === 'sound' ? made.runs.map((r) => r.mixed.mix) : made.runs[0]!.mixed.stems.map((s) => s.audio)).map((audio) => ({ audio, mono: isMono(audio) }))
