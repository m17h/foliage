/** A stretch of a sound that goes round and round without a click, cut from what is loaded already. */
import type { Moment } from '@shared/program/moment'
import type { LoadedSound } from '@runtime/sound/assets'

const FADE = 0.012

/** Samples `from` to `to`, the end gliding into what comes before the start, so it goes round smoothly. `wraps`: the sound itself is a loop. */
export function goingRound(x: Float32Array, from: number, to: number, fade: number, wraps = false): Float32Array<ArrayBuffer> {
  const out = x.slice(from, to)
  const n = Math.min(fade, out.length >> 1)
  for (let i = 0; i < n; i++) {
    const t = (i + 1) / (n + 1)
    const k = from - n + i
    const before = x[k < 0 && wraps ? x.length + k : k] ?? 0
    out[out.length - n + i] = out[out.length - n + i]! * (1 - t) + before * t
  }
  return out
}

/** Null when its samples are not in memory (a long file that is streamed). */
export function stretchOf(context: BaseAudioContext, sound: LoadedSound, { from, to }: Moment): LoadedSound | null {
  const { song, live: _live, ...rest } = sound
  const stems = song ? song.render.stems.map((s, i) => ({ buffer: song.buffers[i], gain: s.layer ? (song.layers[s.layer] ?? 1) : 1 })) : [{ buffer: sound.buffers[0], gain: 1 }]
  const first = stems[0]?.buffer
  if (!first) return null
  const rate = first.sampleRate
  const lead = song?.render.lead ?? 0
  const start = Math.round((lead + from) * rate)
  const end = Math.min(first.length, Math.max(start + Math.round(0.05 * rate), Math.round((lead + to) * rate)))
  if (end - start < 64) return null
  const out = context.createBuffer(Math.max(...stems.map((s) => s.buffer?.numberOfChannels ?? 1)), end - start, rate)
  for (let c = 0; c < out.numberOfChannels; c++) {
    const sum = out.getChannelData(c)
    for (const { buffer, gain } of stems) {
      if (!buffer || !gain) continue
      const part = goingRound(buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)), start, end, Math.round(FADE * rate), !song && sound.doc.loop)
      for (let i = 0; i < sum.length; i++) sum[i]! += (part[i] ?? 0) * gain
    }
  }
  return { ...rest, doc: { ...sound.doc, loop: true }, buffers: [out], duration: out.duration }
}
