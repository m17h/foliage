/**
 * Sound assets: what a sound reference becomes before it can play.
 *   builtin:<id>          a recipe of the built-in library, rendered by the synthesizer
 *   <path>.sound.json     a project recipe (rendered) or a list of audio files (decoded)
 *   <path>.wav/.mp3/...   an audio file: decoded when short, streamed when long (music)
 * Renders happen once per sound and sample rate and are kept; a project file
 * that changes (the AI rewrote a recipe) is loaded again and its players
 * pick up the new sound.
 */
import { builtinSound, BUILTIN_SOUND_IDS } from '@shared/sound/library'
import { isAudioPath, isBuiltinSound, isSoundPath, parseSound, SoundDocSchema, type SoundDoc } from '@shared/sound/format'
import { variantSeeds } from '@shared/sound/synth'
import { soundRenderer } from './render-worker'

export interface LoadedSound {
  ref: string
  doc: SoundDoc
  /** Rendered or decoded versions (one is picked per play); empty when streamed. */
  buffers: AudioBuffer[]
  /** A long file played by streaming (music); null otherwise. */
  streamUrl: string | null
  /** Seconds (of the first version). */
  duration: number
  warnings: string[]
}

export interface SoundAssetsOptions {
  url(path: string): string
  context(): BaseAudioContext
  warn(message: string): void
  onChange?(ref: string): void
}

/** Files larger than this stream instead of being decoded whole (music). */
export const STREAM_BYTES = 4 * 1024 * 1024

function baseName(path: string): string {
  const file = path.split('/').pop() ?? path
  return file.replace(/\.[^.]+$/, '')
}

export class SoundAssets {
  private readonly loading = new Map<string, Promise<LoadedSound | null>>()
  private readonly ready = new Map<string, LoadedSound | null>()
  private readonly listeners = new Map<string, Set<(sound: LoadedSound | null) => void>>()
  private generation = 0

  constructor(private readonly options: SoundAssetsOptions) {}

  /** The loaded sound (null: failed), or undefined while not loaded yet. */
  get(ref: string): LoadedSound | null | undefined {
    return this.ready.get(ref)
  }

  load(ref: string): Promise<LoadedSound | null> {
    const pending = this.loading.get(ref)
    if (pending) return pending
    const generation = this.generation
    const promise = this.fetchSound(ref)
      .catch((error: unknown) => {
        this.options.warn(`Sound "${ref}": ${error instanceof Error ? error.message : String(error)}`)
        return null
      })
      .then((sound) => {
        if (generation === this.generation && this.loading.get(ref) === promise) {
          this.ready.set(ref, sound)
          for (const fn of this.listeners.get(ref) ?? []) fn(sound)
        }
        return sound
      })
    this.loading.set(ref, promise)
    return promise
  }

  /** Waits for every one of `refs` (failures included). */
  async whenSettled(refs: Iterable<string>): Promise<void> {
    for (const ref of refs) await this.load(ref)
  }

  /** Calls `fn` whenever `ref` loads again (a file changed). */
  subscribe(ref: string, fn: (sound: LoadedSound | null) => void): () => void {
    let set = this.listeners.get(ref)
    if (!set) this.listeners.set(ref, (set = new Set()))
    set.add(fn)
    return () => set!.delete(fn)
  }

  /** A project file changed: sounds made from it load again. */
  invalidate(path: string): void {
    const clean = path.replace(/\\/g, '/')
    for (const [ref, sound] of [...this.ready]) {
      const uses = ref === clean || (sound?.doc.files ?? []).includes(clean)
      if (!uses) continue
      this.ready.delete(ref)
      this.loading.delete(ref)
      void this.load(ref).then(() => this.options.onChange?.(ref))
    }
  }

  clear(): void {
    this.generation++
    this.loading.clear()
    this.ready.clear()
  }

  private async fetchSound(ref: string): Promise<LoadedSound | null> {
    if (isBuiltinSound(ref)) {
      const id = ref.slice('builtin:'.length)
      const doc = builtinSound(id)
      if (!doc) throw new Error(`there is no built-in sound "${id}". Built-ins: ${BUILTIN_SOUND_IDS.join(', ')}.`)
      return this.render(ref, doc, [])
    }
    if (isSoundPath(ref)) {
      const response = await fetch(this.options.url(ref))
      if (!response.ok) throw new Error(`the file was not found (HTTP ${response.status}). Check the path, relative to the project folder.`)
      const parsed = parseSound(await response.text())
      if (!parsed.ok) throw new Error(`the file is not valid:\n${parsed.error}`)
      if (parsed.doc.layers) return this.render(ref, parsed.doc, parsed.warnings)
      const buffers: AudioBuffer[] = []
      for (const file of parsed.doc.files ?? []) {
        const buffer = await this.decodeFile(file)
        if (buffer) buffers.push(buffer)
      }
      if (!buffers.length) throw new Error('none of its files could be played.')
      return { ref, doc: parsed.doc, buffers, streamUrl: null, duration: buffers[0]!.duration, warnings: parsed.warnings }
    }
    if (isAudioPath(ref)) {
      const doc = SoundDocSchema.parse({ name: baseName(ref), files: [ref], variation: { pitch: 0, volume: 0 } })
      const url = this.options.url(ref)
      const size = await this.fileSize(url)
      if (size !== null && size > STREAM_BYTES) return { ref, doc, buffers: [], streamUrl: url, duration: 0, warnings: [] }
      const buffer = await this.decodeFile(ref)
      if (!buffer) return null
      return { ref, doc, buffers: [buffer], streamUrl: null, duration: buffer.duration, warnings: [] }
    }
    throw new Error('a sound is a built-in ("builtin:coin"), a .sound.json file or an audio file (wav, mp3, ogg, flac, m4a).')
  }

  private async fileSize(url: string): Promise<number | null> {
    try {
      const head = await fetch(url, { method: 'HEAD' })
      if (!head.ok) throw new Error(`the file was not found (HTTP ${head.status}).`)
      const length = Number(head.headers.get('content-length'))
      return Number.isFinite(length) && length > 0 ? length : null
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('the file')) throw error
      return null
    }
  }

  private async decodeFile(path: string): Promise<AudioBuffer | null> {
    const response = await fetch(this.options.url(path))
    if (!response.ok) {
      this.options.warn(`Sound file "${path}" was not found (HTTP ${response.status}).`)
      return null
    }
    const data = await response.arrayBuffer()
    try {
      return await this.options.context().decodeAudioData(data)
    } catch {
      this.options.warn(`Sound file "${path}" could not be decoded: use wav, mp3, ogg, flac or m4a.`)
      return null
    }
  }

  /** Renders every variant of a recipe into buffers, off the main thread (./render-worker). */
  private async render(ref: string, doc: SoundDoc, warnings: string[]): Promise<LoadedSound> {
    const context = this.options.context()
    const sampleRate = context.sampleRate
    const rendered = await Promise.all(variantSeeds(doc, ref).map((seed) => soundRenderer.render(doc, sampleRate, seed)))
    const buffers = rendered.map((r) => {
      const buffer = context.createBuffer(r.channels.length, r.channels[0]!.length, sampleRate)
      r.channels.forEach((channel, i) => buffer.copyToChannel(channel as Float32Array<ArrayBuffer>, i))
      return buffer
    })
    return { ref, doc, buffers, streamUrl: null, duration: buffers[0]?.duration ?? doc.length, warnings }
  }
}
