/** A finished track on its way to and from the disk (src/main/music/track-store.ts). */
import type { Made } from './engine/music/index'
import { isNarrow } from './engine/types'

export interface KeptTrack {
  sampleRate: number
  /** Of samples kept in 16 bits; null: they are 32-bit floats, exactly as they were made. */
  scale: number | null
  warnings: string[]
  /** The left side, then the right. */
  data: Uint8Array<ArrayBuffer>
}

export function toKeep({ audio, warnings }: Made): KeptTrack {
  const { L, R } = audio
  const data = new Uint8Array(L.byteLength + R.byteLength)
  data.set(new Uint8Array(L.buffer, L.byteOffset, L.byteLength))
  data.set(new Uint8Array(R.buffer, R.byteOffset, R.byteLength), L.byteLength)
  return { sampleRate: audio.sampleRate, scale: isNarrow(audio) ? audio.scale : null, warnings, data }
}

/** The track again, to the last bit; null when that is no track. */
export function fromKept(key: string, { sampleRate, scale, warnings, data }: KeptTrack): Made | null {
  const width = scale === null ? 4 : 2
  if (!(sampleRate > 0) || !data.byteLength || data.byteLength % (width * 2) || !Array.isArray(warnings)) return null
  // What comes from the main process may sit anywhere in a larger piece of memory.
  const bytes = data.byteOffset % width ? data.slice() : data
  const n = bytes.byteLength / width / 2
  const side = <T>(Kind: new (buffer: ArrayBuffer, at: number, length: number) => T, i: number): T => new Kind(bytes.buffer, bytes.byteOffset + i * n * width, n)
  const audio = scale === null ? { sampleRate, key, L: side(Float32Array, 0), R: side(Float32Array, 1) } : { sampleRate, key, scale, L: side(Int16Array, 0), R: side(Int16Array, 1) }
  return { audio, warnings }
}
