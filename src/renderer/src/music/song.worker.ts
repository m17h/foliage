/// <reference lib="webworker" />
/** Renders songs off the editor's main thread (./worker-client starts it, one job at a time). */
import { checkSong, describeSong, planSong } from '@shared/music/check'
import { measureLoudness } from '@shared/music/engine/analysis/loudness'
import { songRecordings, validateSong, type SongDoc } from '@shared/music/format'
import { RecentTracks, renderSong, type RenderedSong, type Stereo } from '@shared/music/render'
import { SONG_RENDER_VERSION, songAudioKey, songRenderId, type SongRender } from '@shared/music/rendered'
import { encodeOpus } from './encode'
import { loadRecordings } from './recordings'
import type { SongAnswer, SongJob, SongResult, StemSamples } from './protocol'

declare const self: DedicatedWorkerGlobalScope

/** Seconds of the loop repeated on either side, so a decoder never starts or ends at the seam. */
const LEAD = 0.25
const PEAKS = 240

const tracks = new RecentTracks()

function read(song: unknown): SongDoc {
  const parsed = validateSong(song)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.doc
}

function describe(path: string, song: unknown, doc: SongDoc, rendered: RenderedSong, lead: number): SongRender {
  const { compiled, mix } = rendered
  const barSeconds = compiled.seconds / compiled.bars
  const key = songAudioKey(song)
  const peaks: number[] = []
  for (let i = 0; i < PEAKS; i++) {
    let low = 0
    let high = 0
    for (let k = Math.floor((i * mix.L.length) / PEAKS); k < Math.floor(((i + 1) * mix.L.length) / PEAKS); k++) {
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
    seconds: mix.L.length / mix.sampleRate,
    lead,
    loop: doc.loop,
    barSeconds,
    sections: compiled.sections.map((s) => ({ name: s.name, start: s.startBar * barSeconds, end: (s.startBar + s.bars) * barSeconds })),
    stems: rendered.stems.map((s, i) => ({ layer: s.layer, file: `${songRenderId(path)}.${key}-${i}.ogg` })),
    peaks,
    loudness: Math.round(measureLoudness(mix).integrated * 10) / 10,
  }
}

/** The loop with its own end before it and its own start after it. */
function around(audio: Float32Array, lead: number): Float32Array<ArrayBuffer> {
  if (!lead) return audio as Float32Array<ArrayBuffer>
  const n = audio.length
  const out = new Float32Array(n + lead * 2)
  for (let i = 0; i < lead; i++) {
    out[i] = audio[(((i - lead) % n) + n) % n]!
    out[lead + n + i] = audio[i % n]!
  }
  out.set(audio, lead)
  return out
}

const samples = (layer: string, audio: Stereo, lead: number): StemSamples => ({ layer, left: around(audio.L, lead), right: around(audio.R, lead) })

async function run(job: SongJob): Promise<{ result: SongResult; transfer: ArrayBuffer[] }> {
  const doc = read(job.song)
  await loadRecordings(songRecordings(doc))
  const started = performance.now()
  if (job.kind === 'check') {
    const { report, rendered } = checkSong(doc, { tracks })
    const plan = planSong(doc)
    const lanes = { tracks: plan.tracks.filter((t) => !t.track.mute).map((t) => ({ name: t.name, notes: t.notes.map((n) => ({ time: n.time, seconds: n.dur, midi: Number.isFinite(n.midi) ? n.midi : -1, velocity: n.velocity })) })) }
    return { result: { kind: 'check', summary: describeSong(doc, rendered, report, job.path), report, lanes }, transfer: [] }
  }
  const rendered = renderSong(doc, job.kind === 'listen' ? { tracks } : {})
  const ms = Math.round(performance.now() - started)
  const rate = rendered.mix.sampleRate
  const lead = doc.loop ? Math.round(LEAD * rate) : 0
  const render = describe(job.path, job.song, doc, rendered, lead / rate)
  if (job.kind === 'listen') {
    // A single stem is the mix itself.
    const stems = rendered.stems.map((s) => samples(s.layer, s.audio, lead))
    return { result: { kind: 'listen', render, stems, sampleRate: rate, ms: { render: ms } }, transfer: stems.flatMap((s) => [s.left.buffer, s.right.buffer]) }
  }
  const encoding = performance.now()
  const files: { name: string; data: Uint8Array<ArrayBuffer> }[] = []
  for (const [i, stem] of rendered.stems.entries()) files.push({ name: render.stems[i]!.file, data: await encodeOpus(around(stem.audio.L, lead), around(stem.audio.R, lead)) })
  return { result: { kind: 'files', render, files, ms: { render: ms, encode: Math.round(performance.now() - encoding) } }, transfer: files.map((f) => f.data.buffer) }
}

self.onmessage = (event: MessageEvent<{ id: number; job: SongJob }>) => {
  const { id, job } = event.data
  void run(job).then(
    ({ result, transfer }) => self.postMessage({ id, ok: true, result } satisfies SongAnswer, transfer),
    (error: unknown) => self.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) } satisfies SongAnswer),
  )
}
