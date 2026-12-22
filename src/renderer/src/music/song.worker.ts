/// <reference lib="webworker" />
/** Renders songs off the editor's main thread (./worker-client starts it, one job at a time). */
import { codeJobs, loadedSound, type TrackJob } from '@shared/music/code/jobs'
import { checkSong, describeSong, planSong } from '@shared/music/check'
import { measureLoudness } from '@shared/music/engine/analysis/loudness'
import { songRecordings, validateSong, type SongDoc } from '@shared/music/format'
import { RecentTracks, renderSong, SONG_SAMPLE_RATE, type PlayedTracks, type RenderedSong, type Stereo } from '@shared/music/render'
import { SONG_RENDER_VERSION, songAudioKey, songRenderId, type SongRender } from '@shared/music/rendered'
import { encodeOpus } from './encode'
import { loadRecordings } from './recordings'
import type { PlayedTrack, SongAnswer, SongDecoded, SongNeeds, SongOrder, SongResult, SongJob, StemSamples } from './protocol'

declare const self: DedicatedWorkerGlobalScope

/** Seconds of the loop repeated on either side, so a decoder never starts or ends at the seam. */
const LEAD = 0.25
const PEAKS = 240

/** Room for every instrument of a long song: 16 minutes of tracks. */
const tracks = new RecentTracks(48000 * 60 * 16)

function read(song: unknown): SongDoc {
  const parsed = validateSong(song)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}

const asked = new Map<number, { resolve(answer: { played: PlayedTrack[]; warnings: string[] }): void; reject(error: Error): void }>()

/** What the instruments written as code play. */
async function playedBy(id: number, doc: SongDoc): Promise<{ played: PlayedTracks; warnings: string[] }> {
  const needs: TrackJob[] = codeJobs(doc, SONG_SAMPLE_RATE)
  if (!needs.length) return { played: new Map(), warnings: [] }
  const { played, warnings } = await new Promise<{ played: PlayedTrack[]; warnings: string[] }>((resolve, reject) => {
    asked.set(id, { resolve, reject })
    self.postMessage({ id, needs } satisfies SongNeeds)
  })
  return { played: new Widening(played), warnings }
}

/** The tracks in the 16 bits they came in, each made wide only while it is mixed: together they would fill hundreds of megabytes. */
class Widening implements PlayedTracks {
  constructor(private readonly tracks: readonly PlayedTrack[]) {}

  get(name: string): Stereo | undefined {
    const track = this.tracks.find((t) => t.track === name)
    if (!track) return undefined
    const { sampleRate, scale } = track
    const wide = (x: Int16Array): Float32Array => {
      const out = new Float32Array(x.length)
      for (let i = 0; i < x.length; i++) out[i] = x[i]! * scale
      return out
    }
    return { sampleRate, L: wide(track.L), R: wide(track.R) }
  }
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
  if (!lead) return audio as Float32Array<ArrayBuffer>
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

async function run(id: number, job: SongJob): Promise<{ result: SongResult; transfer: ArrayBuffer[] }> {
  const doc = read(job.song)
  await loadRecordings(songRecordings(doc))
  const started = performance.now()
  const { played, warnings } = await playedBy(id, doc)
  if (job.kind === 'check') {
    const { report, rendered } = checkSong(doc, { tracks, played })
    const plan = planSong(doc)
    const lanes = { tracks: plan.tracks.filter((t) => !t.track.mute).map((t) => ({ name: t.name, notes: t.notes.map((n) => ({ time: n.time, seconds: n.dur, midi: Number.isFinite(n.midi) ? n.midi : -1, velocity: n.velocity })) })) }
    return { result: { kind: 'check', summary: [describeSong(doc, rendered, report, job.path), ...warnings].join('\n'), report, lanes }, transfer: [] }
  }
  const rendered = renderSong(doc, job.kind === 'listen' ? { tracks, played } : { played })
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

self.onmessage = (event: MessageEvent<SongOrder>) => {
  const order = event.data
  const { id } = order
  if ('decode' in order) {
    void loadRecordings([order.decode]).then(() => self.postMessage({ id, sound: loadedSound(order.decode) } satisfies SongDecoded))
    return
  }
  if (!('job' in order)) {
    const question = asked.get(id)
    asked.delete(id)
    if ('failed' in order) question?.reject(new Error(order.failed))
    else question?.resolve(order)
    return
  }
  void run(id, order.job).then(
    ({ result, transfer }) => self.postMessage({ id, ok: true, result } satisfies SongAnswer, transfer),
    (error: unknown) => self.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) } satisfies SongAnswer),
  )
}
