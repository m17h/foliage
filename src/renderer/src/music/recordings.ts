/**
 * Loads recorded instruments (`recorded/*.ogg`, made by scripts/music-samples) in the song worker:
 * only the ones its work plays, once per worker. If one cannot be loaded its synthesized stand-in
 * plays, and the song says so.
 */
import type { HandedSound } from '@shared/music/code/rpc'
import { provideRecording, recordedSamples, recording } from '@shared/music/recorded'
import { readOggOpus } from '@shared/music/ogg'

const FILES = import.meta.glob<string>('./recorded/*.ogg', { query: '?url', import: 'default', eager: true })
/** Single sounds for programs (@shared/program/recordings, made by scripts/sound-recordings). */
const EFFECTS = import.meta.glob<string>('./recorded-effects/*.ogg', { query: '?url', import: 'default', eager: true })

/** The samples of an Ogg Opus file; the second channel is null when it has one. */
export async function decodeOpus(file: Uint8Array): Promise<{ left: Float32Array; right: Float32Array | null }> {
  const { head, channels, packets, preSkip, samples } = readOggOpus(file)
  const left = new Float32Array(samples)
  const right = channels > 1 ? new Float32Array(samples) : null
  let at = -preSkip
  let failed: Error | null = null
  const decoder = new AudioDecoder({
    output: (data) => {
      const n = data.numberOfFrames
      const plane = new Float32Array(n)
      for (const [i, out] of [left, right].entries()) {
        if (!out) continue
        data.copyTo(plane, { planeIndex: i, format: 'f32-planar' })
        const from = Math.max(0, -at)
        const to = Math.min(n, samples - at)
        if (to > from) out.set(plane.subarray(from, to), at + from)
      }
      at += n
      data.close()
    },
    error: (error) => {
      failed = error
    },
  })
  decoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: channels, description: head })
  for (const [i, data] of packets.entries()) decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: i * 20_000, data }))
  await decoder.flush()
  decoder.close()
  if (failed) throw failed as Error
  return { left, right }
}

const loading = new Map<string, Promise<void>>()

async function fetchRecording(name: string): Promise<{ left: Float32Array; right: Float32Array | null }> {
  const url = FILES[`./recorded/${name}.ogg`] ?? EFFECTS[`./recorded-effects/${name}.ogg`]
  if (!url) throw new Error(`The recording "${name}" is missing.`)
  const response = await fetch(new URL(url, self.location.href))
  if (!response.ok) throw new Error(`The recording "${name}" could not be read.`)
  return decodeOpus(new Uint8Array(await response.arrayBuffer()))
}

async function load(name: string): Promise<void> {
  const { left, right } = await fetchRecording(name)
  provideRecording(name, left, right)
}

/** A recording for the instrument sandbox, the same samples an instrument here would play; nothing of it stays. */
export async function decodeRecording(name: string): Promise<HandedSound> {
  const { left, right } = await fetchRecording(name)
  return { left: recordedSamples(left), right: right && recordedSamples(right), scale: 1 / 32768 }
}

/** Resolves when the recordings are loaded, or cannot be. */
export async function loadRecordings(names: readonly string[]): Promise<void> {
  await Promise.all(
    names.filter((name) => !recording(name)).map((name) => {
      let job = loading.get(name)
      if (!job) {
        job = load(name).catch((error: unknown) => {
          loading.delete(name)
          console.warn(error)
        })
        loading.set(name, job)
      }
      return job
    }),
  )
}
