/**
 * Sound assets: what a sound reference becomes before it can play.
 *   builtin:<id>          a recipe of the built-in library, rendered by the synthesizer
 *   <path>.sound.json     a project recipe (rendered), a list of audio files (decoded), or a sound
 *                         made by a program: its takes, rendered by the editor (shared/program)
 *   <path>.song.json      a song: the audio the editor rendered from it (shared/music/rendered)
 *   <path>.wav/.mp3/...   an audio file: decoded when short, streamed when long (music)
 * Renders happen once per sound and sample rate and are kept; a project file
 * that changes (the AI rewrote a recipe) is loaded again and its players
 * pick up the new sound. A sound the person replaced (the sound book's swaps)
 * loads what it was replaced with, and plays the way the original did.
 */
import { builtinSound, BUILTIN_SOUND_IDS } from '@shared/sound/library'
import { isAudioPath, isBuiltinSound, isSoundPath, parseSound, SoundDocSchema, type SoundDoc } from '@shared/sound/format'
import { EMPTY_SOUND_BOOK, parseSoundBook, SOUND_BOOK_FILE, swapFor, type SoundBook, type SoundSwap } from '@shared/sound/book'
import { isSongRef as isSong, isSongRender, songRenderId } from '@shared/music/rendered'
import { isProgram } from '@shared/program/format'
import { isSoundRender, type SoundRender } from '@shared/program/rendered'
import { variantSeeds } from '@shared/sound/synth'
import { soundRenderer } from './render-worker'
import { liveSteps, type LiveSteps } from './live'
import { smoothSeam, type SongAudio } from './song'

export interface LoadedSound {
  ref: string
  doc: SoundDoc
  /** Rendered or decoded versions (one is picked per play); empty when streamed. */
  buffers: AudioBuffer[]
  /** A long file played by streaming (music); null otherwise. */
  streamUrl: string | null
  /** What the person replaced this sound with, when they did. */
  playsFrom?: string
  /** A song's stems and what they hold (its `buffers` are empty). */
  song?: SongAudio
  /** A slider the game may move while it plays (`buffers` then has one step of each take). */
  live?: LiveSteps
  /** Seconds (of the first version). */
  duration: number
  warnings: string[]
}

export interface SoundAssetsOptions {
  url(path: string): string
  context(): BaseAudioContext
  warn(message: string): void
  onChange?(ref: string): void
  /** URL of a rendered song file (left out: songs cannot play here). */
  songUrl?(file: string): string
  /** The project may have a sound book (the person's swaps); exported games know which files they carry. */
  hasBook?: boolean
}


/** Files larger than this stream instead of being decoded whole (music). */
export const STREAM_BYTES = 4 * 1024 * 1024

function baseName(path: string): string {
  const file = path.split('/').pop() ?? path
  return file.replace(/\.[^.]+$/, '')
}

function fileDoc(path: string): SoundDoc {
  return SoundDocSchema.parse({ name: baseName(path), files: [path], variation: { pitch: 0, volume: 0 } })
}

/** How a song plays, as any other sound says it. */
function songDoc(ref: string, song: Record<string, unknown>): SoundDoc {
  return SoundDocSchema.parse({
    name: typeof song.name === 'string' && song.name ? song.name.slice(0, 80) : baseName(baseName(ref)),
    group: 'music',
    volume: typeof song.volume === 'number' ? Math.min(1, Math.max(0, song.volume)) : 0.8,
    loop: song.loop !== false,
    variation: { pitch: 0, volume: 0 },
    maxInstances: 2,
    priority: 'high',
  })
}

/** A song that is ready to play. `song` is the file as written: it says how loud and which layers start on. */
export function songSound(ref: string, song: Record<string, unknown>, audio: Omit<SongAudio, 'layers'>): LoadedSound {
  const layers = Array.isArray(song.layers) ? (song.layers as { name?: unknown; on?: unknown }[]) : []
  return {
    ref,
    doc: songDoc(ref, song),
    buffers: [],
    streamUrl: null,
    song: { ...audio, layers: Object.fromEntries(layers.filter((l) => typeof l?.name === 'string').map((l) => [l.name as string, l.on === false ? 0 : 1])) },
    duration: audio.render.seconds,
    warnings: [],
  }
}

/** The replacement plays where, how far and as loud as the original did. */
function playsLike(original: SoundDoc | null, replacement: SoundDoc, swap: SoundSwap): SoundDoc {
  if (!original) return replacement
  const { group, loop, radius, near, priority, duck, maxInstances, cooldown, variation } = original
  const volume = Math.min(4, original.volume * 10 ** (swap.gain / 20) * swap.volume)
  return { ...replacement, group, loop, radius, near, priority, duck, maxInstances, cooldown, variation: { ...replacement.variation, pitch: variation.pitch, volume: variation.volume }, volume }
}

/** A decoded sound without what lies before and after its loop. */
export function onlyLoop(context: BaseAudioContext, buffer: AudioBuffer, { loop, lead, seconds }: Pick<SoundRender, 'loop' | 'lead' | 'seconds'>): AudioBuffer {
  if (!loop || lead <= 0) return buffer
  smoothSeam(buffer, { lead, seconds })
  const rate = buffer.sampleRate
  const from = Math.round(lead * rate)
  const length = Math.min(buffer.length - from, Math.round(seconds * rate))
  if (length < 1) return buffer
  const out = context.createBuffer(buffer.numberOfChannels, length, rate)
  for (let c = 0; c < buffer.numberOfChannels; c++) out.copyToChannel(buffer.getChannelData(c).subarray(from, from + length), c)
  return out
}

/** A sound made by a program, ready to play. `buffers`: one per file its render names, in order. */
export function programSound(ref: string, doc: SoundDoc, render: SoundRender, buffers: AudioBuffer[], warnings: string[] = []): LoadedSound {
  let at = 0
  const takes = render.takes.map((steps) => steps.map(() => buffers[at++]!))
  const live = render.live && liveSteps(render.live, takes, doc.sliders?.[render.live.slider]?.value)
  return { ref, doc, buffers: takes.map((steps) => steps[steps.length >> 1]!), streamUrl: null, duration: takes[0]![0]!.duration, warnings, ...(live ? { live } : {}) }
}

export class SoundAssets {
  /** Sounds the editor has not rendered yet. */
  private readonly waiting = new Set<string>()
  private readonly loading = new Map<string, Promise<LoadedSound | null>>()
  private readonly ready = new Map<string, LoadedSound | null>()
  private readonly listeners = new Map<string, Set<(sound: LoadedSound | null) => void>>()
  private generation = 0
  private book: Promise<SoundBook> | null = null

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

  /** It could not be loaded because the editor still makes its audio; it loads by itself when that is there. */
  preparing(ref: string): boolean {
    return this.waiting.has(ref)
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
    if (clean === SOUND_BOOK_FILE) {
      void this.bookChanged()
      return
    }
    for (const [ref, sound] of [...this.ready]) {
      const uses = ref === clean || sound?.playsFrom === clean || (sound?.doc.files ?? []).includes(clean)
      if (!uses) continue
      this.ready.delete(ref)
      this.loading.delete(ref)
      void this.load(ref).then(() => this.options.onChange?.(ref))
    }
  }

  /** The person replaced a sound or put one back: only what changed loads again. */
  private async bookChanged(): Promise<void> {
    const before = await this.loadBook()
    this.book = null
    const after = await this.loadBook()
    const refs = new Set([...Object.keys(before.swaps), ...Object.keys(after.swaps)])
    for (const ref of refs) {
      if (!this.loading.has(ref) || JSON.stringify(before.swaps[ref]) === JSON.stringify(after.swaps[ref])) continue
      this.ready.delete(ref)
      this.loading.delete(ref)
      void this.load(ref).then(() => this.options.onChange?.(ref))
    }
  }

  private loadBook(): Promise<SoundBook> {
    return (this.book ??= this.options.hasBook === false ? Promise.resolve(EMPTY_SOUND_BOOK) : this.fetchBook())
  }

  private async fetchBook(): Promise<SoundBook> {
    try {
      const response = await fetch(this.options.url(SOUND_BOOK_FILE), { cache: 'no-store' })
      if (!response.ok) {
        await response.body?.cancel()
        return EMPTY_SOUND_BOOK
      }
      const parsed = parseSoundBook(await response.text())
      if (parsed.ok) return parsed.book
      this.options.warn(`${SOUND_BOOK_FILE} is not valid, so replaced sounds play as they were:\n${parsed.error}`)
    } catch {
      // No file: nothing was replaced.
    }
    return EMPTY_SOUND_BOOK
  }

  clear(): void {
    this.generation++
    this.book = null
    this.loading.clear()
    this.ready.clear()
    this.waiting.clear()
  }

  private async fetchSound(ref: string): Promise<LoadedSound | null> {
    const swap = swapFor(await this.loadBook(), ref)
    if (!swap) return this.fetchOriginal(ref)
    const replacement = await this.fetchOriginal(swap.to).catch((error: unknown) => {
      this.options.warn(`"${swap.to}", which replaces "${ref}", could not be loaded (${error instanceof Error ? error.message : String(error)}), so the original plays.`)
      return null
    })
    if (!replacement) return this.fetchOriginal(ref)
    return { ...replacement, ref, playsFrom: swap.to, doc: playsLike(await this.fetchDoc(ref), replacement.doc, swap) }
  }

  /** How a sound plays (volume, group, reach, looping), without its audio. */
  private async fetchDoc(ref: string): Promise<SoundDoc | null> {
    if (isBuiltinSound(ref)) return builtinSound(ref.slice('builtin:'.length)) ?? null
    if (isAudioPath(ref)) return fileDoc(ref)
    try {
      const response = await fetch(this.options.url(ref))
      const text = response.ok ? await response.text() : ''
      if (isSong(ref)) return songDoc(ref, JSON.parse(text))
      const parsed = parseSound(text)
      return parsed.ok ? parsed.doc : null
    } catch {
      return null
    }
  }

  private async fetchOriginal(ref: string): Promise<LoadedSound | null> {
    if (isBuiltinSound(ref)) {
      const id = ref.slice('builtin:'.length)
      const doc = builtinSound(id)
      if (!doc) throw new Error(`there is no built-in sound "${id}". Built-ins: ${BUILTIN_SOUND_IDS.join(', ')}.`)
      return this.render(ref, doc, [])
    }
    if (isSoundPath(ref)) {
      const response = await fetch(this.options.url(ref))
      if (!response.ok) throw new Error(`the file was not found (HTTP ${response.status}). Check the path, relative to the project folder.`)
      return this.fromText(ref, await response.text())
    }
    if (isSong(ref)) return this.fetchSong(ref)
    if (isAudioPath(ref)) {
      const doc = fileDoc(ref)
      const url = this.options.url(ref)
      const size = await this.fileSize(url)
      if (size !== null && size > STREAM_BYTES) return { ref, doc, buffers: [], streamUrl: url, duration: 0, warnings: [] }
      const buffer = await this.decodeFile(ref)
      if (!buffer) return null
      return { ref, doc, buffers: [buffer], streamUrl: null, duration: buffer.duration, warnings: [] }
    }
    throw new Error('a sound is a built-in ("builtin:coin"), a .sound.json file, a .song.json song or an audio file (wav, mp3, ogg, flac, m4a).')
  }

  /** What a sound file says, ready to play: also a version of it that is not on disk. */
  async fromText(ref: string, text: string): Promise<LoadedSound | null> {
    const parsed = parseSound(text)
    if (!parsed.ok) throw new Error(`the file is not valid:\n${parsed.error}`)
    if (isProgram(parsed.doc)) return this.fetchProgram(ref, parsed.doc, parsed.warnings)
    if (parsed.doc.layers) return this.render(ref, parsed.doc, parsed.warnings)
    const buffers: AudioBuffer[] = []
    for (const file of parsed.doc.files ?? []) {
      const buffer = await this.decodeFile(file)
      if (buffer) buffers.push(buffer)
    }
    if (!buffers.length) throw new Error('none of its files could be played.')
    return { ref, doc: parsed.doc, buffers, streamUrl: null, duration: buffers[0]!.duration, warnings: parsed.warnings }
  }

  private async fetchSong(ref: string): Promise<LoadedSound | null> {
    const { songUrl } = this.options
    if (!songUrl) throw new Error('songs cannot play here.')
    const [file, description] = await Promise.all([fetch(this.options.url(ref), { cache: 'no-store' }), fetch(songUrl(`${songRenderId(ref)}.json`), { cache: 'no-store' })])
    if (!file.ok) throw new Error(`the file was not found (HTTP ${file.status}). Check the path, relative to the project folder.`)
    const written = JSON.parse(await file.text()) as Record<string, unknown>
    const render: unknown = description.ok ? await description.json() : null
    this.waiting.add(ref)
    if (!isSongRender(render)) throw new Error('the song is still being prepared; it starts as soon as it is ready.')
    this.waiting.delete(ref)
    const buffers = await this.fetchRendered(render.stems.map((stem) => stem.file))
    if (render.loop) for (const buffer of buffers) smoothSeam(buffer, render)
    return songSound(ref, written, { render, buffers })
  }

  private fetchRendered(files: readonly string[]): Promise<AudioBuffer[]> {
    return Promise.all(
      files.map(async (file) => {
        const response = await fetch(this.options.songUrl!(file))
        if (!response.ok) throw new Error(`its audio was not found (HTTP ${response.status}).`)
        return this.options.context().decodeAudioData(await response.arrayBuffer()).catch(() => {
          throw new Error('its audio could not be decoded: this browser cannot play Ogg Opus.')
        })
      }),
    )
  }

  private async fetchProgram(ref: string, doc: SoundDoc, warnings: string[]): Promise<LoadedSound> {
    const { songUrl } = this.options
    if (!songUrl) throw new Error('sounds made by a program cannot play here.')
    const description = await fetch(songUrl(`${songRenderId(ref)}.json`), { cache: 'no-store' })
    const render: unknown = description.ok ? await description.json() : null
    this.waiting.add(ref)
    if (!isSoundRender(render)) throw new Error('the sound is still being prepared; it can be heard as soon as it is ready.')
    this.waiting.delete(ref)
    const buffers = await this.fetchRendered(render.takes.flat())
    return programSound(ref, doc, render, buffers.map((b) => onlyLoop(this.options.context(), b, render)), warnings)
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
