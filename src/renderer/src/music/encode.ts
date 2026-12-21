/** Samples to an Ogg Opus file with the browser's own encoder (WebCodecs, in a worker). */
import { oggOpus, opusHead, type OpusPacket } from '@shared/music/ogg'

/** High enough that the difference to the uncompressed render cannot be heard. */
const BITRATE = 160_000

/** One channel (`right` null) or two, at 48 kHz. */
export async function encodeOpus(left: Float32Array, right: Float32Array | null, bitrate = BITRATE): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof AudioEncoder === 'undefined') throw new Error('This system has no Opus encoder.')
  const channels = right ? 2 : 1
  const packets: OpusPacket[] = []
  let head: Uint8Array | null = null
  let failed: Error | null = null
  const encoder = new AudioEncoder({
    output: (chunk, metadata) => {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      packets.push({ data, samples: Math.round(((chunk.duration ?? 20_000) * 48) / 1000) })
      const description = metadata?.decoderConfig?.description
      if (description && !head) head = description instanceof ArrayBuffer ? new Uint8Array(description) : new Uint8Array((description as ArrayBufferView).buffer, (description as ArrayBufferView).byteOffset, (description as ArrayBufferView).byteLength).slice()
    },
    error: (error) => {
      failed = error
    },
  })
  encoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: channels, bitrate })
  const step = 48000
  for (let at = 0; at < left.length; at += step) {
    const n = Math.min(step, left.length - at)
    const planes = new Float32Array(n * channels)
    planes.set(left.subarray(at, at + n), 0)
    if (right) planes.set(right.subarray(at, at + n), n)
    const data = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: channels, timestamp: Math.round((at / 48000) * 1e6), data: planes })
    encoder.encode(data)
    data.close()
  }
  await encoder.flush()
  encoder.close()
  if (failed) throw failed as Error
  if (!packets.length) throw new Error('The Opus encoder gave no audio.')
  return oggOpus(packets, head ?? opusHead(channels, 312), left.length) as Uint8Array<ArrayBuffer>
}
