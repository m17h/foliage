/**
 * Renders a song to audio. Platform-neutral: the editor runs it in workers (`renderSteps`), tests and
 * scripts run it in Node (`renderSong`). Songs with layers give one stem per layer, all mastered with the gain
 * of the full mix, so any combination of them stays in balance and never clips.
 */
import { createRng } from './engine/rng'
import { Leveled, musicSteps, type HeardTrack, type Made } from './engine/music/index'
import { applyMaster } from './engine/render/master'
import { makeStereo, type RenderContext, type Stereo, type TrackAudio } from './engine/types'
import { compileSong, type CompiledSong } from './compile'
import type { SongDoc } from './format'
import { applyTone, toneBands, toneOf } from './tone'
import { ask, doHere, sideBySide, type Steps, type TrackCache } from './work'

export type { Stereo } from './engine/types'

/** Opus works at 48 kHz, so songs are rendered at it. */
export const SONG_SAMPLE_RATE = 48000

export interface SongStem {
  /** The layer's name; '' is everything that always plays. */
  layer: string
  audio: Stereo
}

export interface RenderedSong {
  compiled: CompiledSong
  stems: SongStem[]
  /** All stems together: what plays with every layer up. */
  mix: Stereo
  warnings: string[]
}

/** What the instruments written as code played, by track (./code/jobs.ts asks for it, the sandbox plays it). */
export type PlayedTracks = Pick<ReadonlyMap<string, TrackAudio>, 'get'>

/** Seconds the end of a loop with an intro glides into what the loop holds before its start. */
const GLIDE = 0.03

/** A song with an intro: exactly its bars and the loop's start once more, ready to go round. */
function closeIntro(rendered: RenderedSong): RenderedSong {
  const { intro, seconds } = rendered.compiled
  if (!intro) return rendered
  const { sampleRate } = rendered.mix
  const end = Math.round((seconds + intro.again) * sampleRate)
  const start = end - Math.round((seconds - intro.seconds) * sampleRate)
  const n = Math.min(start, Math.round(GLIDE * sampleRate))
  const close = (x: Float32Array): Float32Array => {
    const out = new Float32Array(end)
    out.set(x.subarray(0, end))
    for (let i = 1; i <= n; i++) out[end - i] = out[end - i]! + (out[start - i]! - out[end - i]!) * (1 - i / (n + 1))
    return out
  }
  const both = (a: Stereo): Stereo => ({ sampleRate, L: close(a.L), R: close(a.R) })
  const mix = both(rendered.mix)
  return { ...rendered, mix, stems: rendered.stems.map((s) => ({ ...s, audio: s.audio === rendered.mix ? mix : both(s.audio) })) }
}

function sum(stems: readonly Stereo[]): Stereo {
  const out = makeStereo(Math.max(1, ...stems.map((s) => s.L.length)), stems[0]?.sampleRate ?? SONG_SAMPLE_RATE)
  for (const stem of stems) {
    for (let i = 0; i < stem.L.length; i++) {
      out.L[i] = (out.L[i] ?? 0) + (stem.L[i] ?? 0)
      out.R[i] = (out.R[i] ?? 0) + (stem.R[i] ?? 0)
    }
  }
  return out
}

/** A song that plays once ends where it is no longer heard, so the music it interrupts comes back in time. */
function endWhenSilent(rendered: RenderedSong): RenderedSong {
  const { L, R, sampleRate } = rendered.mix
  let end = L.length
  while (end > 1 && Math.abs(L[end - 1]!) < 0.0005 && Math.abs(R[end - 1]!) < 0.0005) end--
  end = Math.min(L.length, end + Math.round(0.05 * sampleRate))
  if (end === L.length) return rendered
  const fade = Math.min(end, Math.round(0.05 * sampleRate))
  const cut = (x: Float32Array): Float32Array => {
    const out = x.slice(0, end)
    for (let i = 0; i < fade; i++) out[end - 1 - i]! *= i / fade
    return out
  }
  const trim = (a: Stereo): Stereo => ({ sampleRate, L: cut(a.L), R: cut(a.R) })
  const mix = trim(rendered.mix)
  return { ...rendered, mix, stems: rendered.stems.map((s) => ({ ...s, audio: s.audio === rendered.mix ? mix : trim(s.audio) })) }
}

export interface SongParts {
  rendered: RenderedSong
  /** Every track that is heard. */
  tracks: HeardTrack[]
  /** The tracks `options.sum` picks, added up as they are. */
  sum: Stereo | null
}

/** Renders a song; whoever runs it does the work it asks for (./work.ts). */
export function* renderSteps(doc: SongDoc, options: { sampleRate?: number; played?: PlayedTracks; sum?: (track: string) => boolean } = {}): Steps<SongParts> {
  const compiled = compileSong(doc)
  const { spec } = compiled
  const warnings: string[] = []
  const context = (): RenderContext => ({
    sampleRate: options.sampleRate ?? SONG_SAMPLE_RATE,
    tempo: spec.tempo,
    rng: createRng(spec.seed ?? 1),
    played: (track) => options.played?.get(track),
    warn: (message) => {
      if (!warnings.includes(message)) warnings.push(message)
    },
  })
  const loop = !!spec.loop && !compiled.intro
  const finish = (rendered: RenderedSong): RenderedSong => (loop ? rendered : compiled.intro ? closeIntro(rendered) : endWhenSilent(rendered))
  const layers = ['', ...(doc.layers ?? []).map((l) => l.name).filter((name) => doc.tracks.some((t) => t.layer === name))]
  const music = yield* sideBySide(layers.map((layer) => {
    const tracks = layers.length === 1 ? spec.tracks : spec.tracks.map((track, i) => ((doc.tracks[i]?.layer ?? '') === layer ? track : { ...track, mute: true }))
    return musicSteps({ ...spec, tracks }, context(), { sum: options.sum })
  }))
  const tracks = music.flatMap((m) => m.tracks)
  const sums = music.flatMap((m) => m.sum ?? [])
  const parts = (rendered: RenderedSong): SongParts => ({ rendered: finish(rendered), tracks, sum: sums.length > 1 ? sum(sums) : (sums[0] ?? null) })
  if (spec.master?.tone !== 'as-is' && spec.master?.normalize !== 'none') {
    const tone = toneOf(yield* ask(toneBands(music.map((m) => m.mix))))
    for (const { mix } of music) applyTone(mix, tone, loop)
  }
  if (layers.length === 1) {
    const mix = applyMaster(music[0]!.mix, spec.master, context(), 'music', { loop })
    return parts({ compiled, stems: [{ layer: '', audio: mix }], mix, warnings })
  }
  const raw = music.map(({ mix }) => applyMaster(mix, { ...spec.master, normalize: 'none' }, { ...context(), warn: () => {} }, 'music', { loop }))
  const together = sum(raw)
  const curve = new Float32Array(together.L.length).fill(1)
  const mix = applyMaster(together, { ...spec.master, effects: [], highpass: 0, mono: false }, context(), 'music', { loop, curve })
  const stems = raw.map((stem, i) => {
    const audio = makeStereo(together.L.length, stem.sampleRate)
    for (let k = 0; k < stem.L.length; k++) {
      audio.L[k] = (stem.L[k] ?? 0) * (curve[k] ?? 1)
      audio.R[k] = (stem.R[k] ?? 0) * (curve[k] ?? 1)
    }
    return { layer: layers[i] ?? '', audio }
  })
  return parts({ compiled, stems, mix, warnings })
}

/** Renders a song right here. */
export function renderSong(doc: SongDoc, options: { sampleRate?: number; tracks?: TrackCache; played?: PlayedTracks; onTrack?: (name: string, audio: Stereo) => void } = {}): RenderedSong {
  const { rendered, tracks } = doHere(renderSteps(doc, options), options.tracks)
  if (options.onTrack) for (const t of tracks) options.onTrack(t.name, new Leveled(t.audio, t.gain, t.steps, !!rendered.compiled.spec.loop && !rendered.compiled.intro).whole())
  return rendered
}

const bytesOf = ({ audio }: Made): number => audio.L.byteLength + audio.R.byteLength

/** Keeps the tracks used last, up to a size, so a change renders only what it changed. */
export class RecentTracks implements TrackCache {
  private readonly kept = new Map<string, Made>()
  private bytes = 0

  constructor(private readonly limit = 256 * 2 ** 20) {}

  get(key: string): Made | undefined {
    const found = this.kept.get(key)
    if (found) {
      this.kept.delete(key)
      this.kept.set(key, found)
    }
    return found
  }

  set(key: string, made: Made): void {
    const before = this.kept.get(key)
    if (before) this.bytes -= bytesOf(before)
    this.kept.delete(key)
    this.kept.set(key, made)
    this.bytes += bytesOf(made)
    for (const [oldest, old] of this.kept) {
      if (this.bytes <= this.limit || oldest === key) break
      this.kept.delete(oldest)
      this.bytes -= bytesOf(old)
    }
  }
}
