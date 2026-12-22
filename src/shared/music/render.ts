/**
 * Renders a song to audio. Platform-neutral and synchronous: the editor runs it in a worker, tests
 * and scripts run it in Node. Songs with layers give one stem per layer, all mastered with the gain
 * of the full mix, so any combination of them stays in balance and never clips.
 */
import { createRng } from './engine/rng'
import { renderMusic } from './engine/music/index'
import { applyMaster } from './engine/render/master'
import { makeStereo, type RenderContext, type Stereo, type TrackCache } from './engine/types'
import { compileSong, type CompiledSong } from './compile'
import type { SongDoc } from './format'
import { applyTone, findTone } from './tone'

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
export type PlayedTracks = Pick<ReadonlyMap<string, Stereo>, 'get'>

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

export function renderSong(doc: SongDoc, options: { sampleRate?: number; tracks?: TrackCache; played?: PlayedTracks; onTrack?: (name: string, audio: Stereo) => void } = {}): RenderedSong {
  const compiled = compileSong(doc)
  const { spec } = compiled
  const warnings: string[] = []
  const context = (): RenderContext => ({
    sampleRate: options.sampleRate ?? SONG_SAMPLE_RATE,
    tempo: spec.tempo,
    rng: createRng(spec.seed ?? 1),
    tracks: options.tracks,
    onTrack: options.onTrack,
    played: (track) => options.played?.get(track),
    warn: (message) => {
      if (!warnings.includes(message)) warnings.push(message)
    },
  })
  const loop = !!spec.loop && !compiled.intro
  const finish = (rendered: RenderedSong): RenderedSong => (loop ? rendered : compiled.intro ? closeIntro(rendered) : endWhenSilent(rendered))
  const tone = (mixes: Stereo[]): void => {
    if (spec.master?.tone === 'as-is' || spec.master?.normalize === 'none') return
    const found = findTone(mixes)
    for (const mix of mixes) applyTone(mix, found, loop)
  }
  const layers = ['', ...(doc.layers ?? []).map((l) => l.name).filter((name) => doc.tracks.some((t) => t.layer === name))]
  if (layers.length === 1) {
    const ctx = context()
    const music = renderMusic(spec, ctx)
    tone([music])
    const mix = applyMaster(music, spec.master, ctx, 'music', { loop })
    return finish({ compiled, stems: [{ layer: '', audio: mix }], mix, warnings })
  }
  const music = layers.map((layer) => {
    const tracks = spec.tracks.map((track, i) => ((doc.tracks[i]?.layer ?? '') === layer ? track : { ...track, mute: true }))
    return renderMusic({ ...spec, tracks }, context())
  })
  tone(music)
  const raw = music.map((stem) => applyMaster(stem, { ...spec.master, normalize: 'none' }, { ...context(), warn: () => {} }, 'music', { loop }))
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
  return finish({ compiled, stems, mix, warnings })
}

/** Keeps the tracks rendered last, up to a size, so a hand edit renders only what it changed. */
export class RecentTracks implements TrackCache {
  private readonly kept = new Map<string, Stereo>()
  private samples = 0

  constructor(private readonly limit = 48000 * 60 * 10) {}

  get(key: string): Stereo | undefined {
    const found = this.kept.get(key)
    if (found) {
      this.kept.delete(key)
      this.kept.set(key, found)
    }
    return found
  }

  set(key: string, audio: Stereo): void {
    this.kept.set(key, audio)
    this.samples += audio.L.length
    for (const [oldest, buffer] of this.kept) {
      if (this.samples <= this.limit || oldest === key) break
      this.kept.delete(oldest)
      this.samples -= buffer.L.length
    }
  }
}
