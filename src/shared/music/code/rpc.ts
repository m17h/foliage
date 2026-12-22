/** Playing instruments written as code: what the editor asks the sandbox for, and its answer. */
import type { CodeJob } from './play'
import type { HandedSound } from './sounds'

export type { CodeJob, HandedSound }

/** What an instrument played, in 16 bits (times `scale`): a long song has many, and they cross three processes. */
export interface PlayedAudio {
  scale: number
  L: Int16Array<ArrayBuffer>
  R: Int16Array<ArrayBuffer>
}

export type PlayedInstrument =
  | ({ ok: true; warnings: string[] } & PlayedAudio)
  /** `wants`: sounds to hand over first (`song:handSound`), by id. */
  | { ok: false; error: string; wants?: string[] }

/** Longest sound the sandbox takes, in samples: 16 minutes. */
export const MOST_SAMPLES = 48_000 * 60 * 16

export function inSixteenBits(L: Float32Array, R: Float32Array): PlayedAudio {
  // Nothing sounds like this: it is a filter that ran away.
  for (const x of [L, R]) for (let i = 0; i < x.length; i++) if (!(x[i]! > -1000 && x[i]! < 1000)) x[i] = 0
  let peak = 0
  for (const x of [L, R]) for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]!))
  const scale = (peak || 1) / 32767
  const to = (x: Float32Array): Int16Array<ArrayBuffer> => {
    const out = new Int16Array(x.length)
    for (let i = 0; i < x.length; i++) out[i] = Math.round(x[i]! / scale)
    return out
  }
  return { scale, L: to(L), R: to(R) }
}
