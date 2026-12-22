/// <reference lib="webworker" />
/**
 * Renders and checks songs off the editor's main thread (./worker-client starts it). It plans a song
 * and mixes it; the tracks are made by helpers (./helpers.ts) or were made before (./workshop.ts).
 */
import { codeJobs } from '@shared/music/code/jobs'
import { checkSteps, describeSong, planSong } from '@shared/music/check'
import { measureLoudness } from '@shared/music/engine/analysis/loudness'
import { validateSong, type SongDoc } from '@shared/music/format'
import { fromKept, toKeep } from '@shared/music/kept'
import { renderSteps, SONG_SAMPLE_RATE, type RenderedSong, type Stereo } from '@shared/music/render'
import { longHash, SONG_RENDER_VERSION, songAudioKey, songRenderId, type SongRender } from '@shared/music/rendered'
import { Leveled } from '@shared/music/engine/music'
import { isProgram } from '@shared/program/format'
import { levelStep, levelsOver, type Levels } from '@shared/program/moment'
import { encodeOpus } from './encode'
import { beHelper, HELPER_NAME, helperCount, Helpers } from './helpers'
import { decodeRecording } from './recordings'
import { describeMade, madeAudio, Programs } from './program-work'
import type { FromSongWorker, SongAsk, SongAsks, SongJob, SongResult, StemSamples, ToSongWorker } from './protocol'
import { Workshop } from './workshop'

declare const self: DedicatedWorkerGlobalScope

/** Seconds of the loop repeated on either side, so a decoder never starts or ends at the seam. */
const LEAD = 0.25
const PEAKS = 240

const send = (message: FromSongWorker, transfer: Transferable[] = []): void => self.postMessage(message, transfer)

const asked = new Map<number, { resolve(answer: never): void; reject(error: Error): void }>()
let asks = 0
/** Asks the editor for something this worker cannot do itself. */
function ask<K extends keyof SongAsks>(what: K, about: SongAsks[K]['with'], transfer: Transferable[] = []): Promise<SongAsks[K]['answer']> {
  return new Promise((resolve, reject) => {
    const id = ++asks
    asked.set(id, { resolve, reject })
    send({ type: 'ask', id, ...({ what, with: about } as SongAsk) }, transfer)
  })
}

/** Tracks on disk belong to this very script: another build may make them differently. While the app is being worked on none are kept. */
const MADE_BY = import.meta.env.DEV ? null : (self.location.pathname.split('/').pop() ?? '')
const placeOf = (key: string): string => longHash(`${MADE_BY} ${key}`)

function openWorkshop(): Workshop {
  const { hardwareConcurrency, deviceMemory = 8 } = navigator as WorkerNavigator & { deviceMemory?: number }
  const helpers = new Helpers(helperCount(hardwareConcurrency, deviceMemory))
  // One at a time, so keeping tracks never fills the memory with copies.
  let keeping: Promise<unknown> = Promise.resolve()
  return new Workshop(
    {
      do: (work, urgent) => helpers.do(work, urgent),
      play: async (job) => {
        const { scale, L, R, warnings } = await ask('play', job)
        return { audio: { key: job.key, sampleRate: job.sampleRate, scale, L, R }, warnings }
      },
      read: async (key) => {
        const kept = MADE_BY === null ? null : await ask('read', placeOf(key))
        return kept && fromKept(key, kept)
      },
      keep: (key, made) => {
        if (MADE_BY === null) return
        const write = (): Promise<null> => {
          const track = toKeep(made)
          return ask('keep', { key: placeOf(key), track }, [track.data.buffer])
        }
        keeping = keeping.then(write).catch((error: unknown) => console.warn(error))
      },
    },
    (deviceMemory < 8 ? 192 : 384) * 2 ** 20,
  )
}
let workshop: Workshop | null = null
let programs: Programs | null = null

/** A song or sound made by a program. */
async function runProgram(job: SongJob): Promise<{ result: SongResult; transfer: ArrayBuffer[] }> {
  const shop = (workshop ??= openWorkshop())
  programs ??= new Programs(ask, (steps, urgent) => shop.run(steps, urgent), 256 * 2 ** 20)
  if (job.kind === 'levels') return { result: { kind: 'levels', levels: await programs.levels(job.path, job.song) }, transfer: [] }
  const urgent = job.kind !== 'files'
  const started = performance.now()
  const file = await programs.make(job.path, job.song, urgent, job.kind === 'report')
  if (job.kind === 'report') {
    const { lines, drawing, loudness, faults } = await programs.report(file, urgent)
    return { result: { kind: 'report', summary: lines.join('\n'), drawing, loudness, faults }, transfer: [] }
  }
  const { made } = file
  const rate = made.sampleRate
  const lead = made.frame.loop ? Math.round(LEAD * rate) : 0
  const start = made.intro ? made.intro + made.runs[0]!.again : 0
  const render = describeMade(job.path, job.song, made, lead)
  const ms = Math.round(performance.now() - started)
  const audio = madeAudio(made)
  if (job.kind === 'listen') {
    const names = 'song' in render ? render.stems.map((s) => s.layer) : audio.map(() => '')
    const stems = audio.map(({ audio: { L, R }, mono }, i): StemSamples => {
      const left = around(L, lead, start)
      return { layer: names[i]!, left, right: mono ? left : around(R, lead, start) }
    })
    return { result: { kind: 'listen', render, stems, sampleRate: rate, ms: { render: ms } }, transfer: [...new Set(stems.flatMap((s) => [s.left.buffer, s.right.buffer]))] }
  }
  const names = 'song' in render ? render.stems.map((s) => s.file) : render.takes.flat()
  const encoding = performance.now()
  const files: { name: string; data: Uint8Array<ArrayBuffer> }[] = []
  for (const [i, { audio: { L, R }, mono }] of audio.entries()) files.push({ name: names[i]!, data: await encodeOpus(around(L, lead, start), mono ? null : around(R, lead, start)) })
  return { result: { kind: 'files', render, files, ms: { render: ms, encode: Math.round(performance.now() - encoding) } }, transfer: files.map((f) => f.data.buffer) }
}

function read(song: unknown): SongDoc {
  const parsed = validateSong(song)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}

function describe(path: string, song: unknown, doc: SongDoc, rendered: RenderedSong, lead: number): SongRender {
  const { compiled, mix } = rendered
  const barSeconds = compiled.seconds / compiled.bars
  const { intro } = compiled
  const length = intro ? Math.round(compiled.seconds * mix.sampleRate) : mix.L.length
  const key = songAudioKey(song)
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
  return {
    version: SONG_RENDER_VERSION,
    song: path,
    key,
    seconds: length / mix.sampleRate,
    ...(intro ? { intro: intro.seconds, again: intro.again } : {}),
    lead,
    loop: doc.loop,
    barSeconds,
    sections: compiled.sections.map((s) => ({ name: s.name, start: s.startBar * barSeconds, end: (s.startBar + s.bars) * barSeconds })),
    stems: rendered.stems.map((s, i) => ({ layer: s.layer, file: `${songRenderId(path)}.${key}-${i}.ogg` })),
    peaks,
    loudness: Math.round(measureLoudness(mix).integrated * 10) / 10,
  }
}

/** The loop with its own end before it and its own start after it. One with an intro (`start`: samples to where it goes round) begins in silence. */
function around(audio: Float32Array, lead: number, start = 0): Float32Array<ArrayBuffer> {
  // Always samples of its own: they are given away, and the song may be asked for again.
  if (!lead) return audio.slice() as Float32Array<ArrayBuffer>
  const n = audio.length
  const out = new Float32Array(n + lead * 2)
  for (let i = 0; i < lead; i++) {
    if (!start) out[i] = audio[(((i - lead) % n) + n) % n]!
    out[lead + n + i] = audio[start + (i % (n - start))]!
  }
  out.set(audio, lead)
  return out
}

const samples = (layer: string, audio: Stereo, lead: number, start: number): StemSamples => ({ layer, left: around(audio.L, lead, start), right: around(audio.R, lead, start) })

/** The song made last: what was just checked is what the game and a listener want next. */
let last: { key: string; rendered: RenderedSong } | null = null

async function run(job: SongJob): Promise<{ result: SongResult; transfer: ArrayBuffer[] }> {
  if (job.kind === 'report' || isProgram(job.song)) return runProgram(job)
  const doc = read(job.song)
  const key = songAudioKey(job.song)
  const urgent = job.kind !== 'files'
  const shop = (workshop ??= openWorkshop())
  const started = performance.now()
  if (job.kind === 'levels') {
    const { played } = await shop.play(codeJobs(doc, SONG_SAMPLE_RATE))
    const { value: { rendered: { compiled, mix }, tracks } } = await shop.run(renderSteps(doc, { played }), true)
    const seconds = compiled.intro ? compiled.seconds : mix.L.length / mix.sampleRate
    const levels: Levels = { seconds, step: levelStep(seconds), parts: tracks.map((t) => ({ name: t.name, db: levelsOver(new Leveled(t.audio, t.gain, t.steps, doc.loop && !compiled.intro).whole(), 1, seconds) })) }
    return { result: { kind: 'levels', levels }, transfer: [] }
  }
  if (job.kind === 'check') {
    const { played, warnings } = await shop.play(codeJobs(doc, SONG_SAMPLE_RATE))
    const { value: { report, rendered }, sure } = await shop.run(checkSteps(doc, { played }), urgent)
    last = sure ? { key, rendered } : null
    const plan = planSong(doc)
    const lanes = { tracks: plan.tracks.filter((t) => !t.track.mute).map((t) => ({ name: t.name, notes: t.notes.map((n) => ({ time: n.time, seconds: n.dur, midi: Number.isFinite(n.midi) ? n.midi : -1, velocity: n.velocity })) })) }
    return { result: { kind: 'check', summary: [describeSong(doc, rendered, report, job.path), ...warnings].join('\n'), report, lanes }, transfer: [] }
  }
  let rendered = last?.key === key ? last.rendered : null
  if (!rendered) {
    const { played } = await shop.play(codeJobs(doc, SONG_SAMPLE_RATE))
    const { value, sure } = await shop.run(renderSteps(doc, { played }), urgent)
    rendered = value.rendered
    // A song made in the background does not take the place of the one someone works on.
    if (sure && urgent) last = { key, rendered }
  }
  const ms = Math.round(performance.now() - started)
  const rate = rendered.mix.sampleRate
  const lead = doc.loop ? Math.round(LEAD * rate) : 0
  const { intro } = rendered.compiled
  const start = intro ? Math.round((intro.seconds + intro.again) * rate) : 0
  const render = describe(job.path, job.song, doc, rendered, lead / rate)
  if (job.kind === 'listen') {
    // A single stem is the mix itself.
    const stems = rendered.stems.map((s) => samples(s.layer, s.audio, lead, start))
    return { result: { kind: 'listen', render, stems, sampleRate: rate, ms: { render: ms } }, transfer: stems.flatMap((s) => [s.left.buffer, s.right.buffer]) }
  }
  const encoding = performance.now()
  const files: { name: string; data: Uint8Array<ArrayBuffer> }[] = []
  for (const [i, stem] of rendered.stems.entries()) files.push({ name: render.stems[i]!.file, data: await encodeOpus(around(stem.audio.L, lead, start), around(stem.audio.R, lead, start)) })
  return { result: { kind: 'files', render, files, ms: { render: ms, encode: Math.round(performance.now() - encoding) } }, transfer: files.map((f) => f.data.buffer) }
}

function onMessage({ data }: MessageEvent<ToSongWorker>): void {
  const { id } = data
  if (data.type === 'job') {
    void run(data.job).then(
      ({ result, transfer }) => send({ type: 'done', id, result }, transfer),
      (error: unknown) => send({ type: 'failed', id, error: error instanceof Error ? error.message : String(error) }),
    )
  } else if (data.type === 'decode') {
    void decodeRecording(data.name).then(
      (sound) => send({ type: 'sound', id, sound }, sound.right ? [sound.left.buffer, sound.right.buffer] : [sound.left.buffer]),
      () => send({ type: 'sound', id, sound: null }),
    )
  } else {
    const question = asked.get(id)
    asked.delete(id)
    if (data.type === 'answer') question?.resolve(data.answer as never)
    else question?.reject(new Error(data.error))
  }
}

if (self.name === HELPER_NAME) beHelper(self)
else self.onmessage = onMessage
