/**
 * Plays one sound of the Sounds page from start to end (loops until stopped), with its place in it
 * for a moving line, and any place to go to. A song that is being changed is rendered again and
 * takes over from the same bar, so a change is heard while the music goes on. Versions to compare
 * (Compare.tsx) take over from each other in the same place.
 */
import { create } from 'zustand'
import { isSongRef } from '@shared/music/rendered'
import { anyAudioKey, isRendered } from '@shared/program/any'
import { loudest } from '@shared/program/loudness'
import type { AnyRender } from '@shared/program/rendered'
import { isSoundPath, validateSound } from '@shared/sound/format'
import { swapFor } from '@shared/sound/book'
import { onlyLoop, programSound, songSound } from '@runtime/sound/assets'
import type { LoadedSound } from '@runtime/sound/assets'
import type { Voice } from '@runtime/sound/engine'
import { songWorker } from '@/music/worker-client'
import { useSongs } from '@/music/service'
import { loadSongCode, songWithCode } from '@/music/song-code'
import { playVoice, previewPlayer, stopPreview, usePreview } from '@/sound/preview'
import { soundBook, soundDocument, soundFilesStore } from './store'

interface PlayerState {
  /** What plays now, as asked for (null: nothing). */
  ref: string | null
  /** The version of it that plays while versions are compared. */
  side: string | null
  /** That version as it was rendered, to draw it instead of the one there is now (null: do not). */
  shape: AnyRender | null
  loading: boolean
  /** A changed song is being made again; the old version goes on until it is ready. */
  updating: boolean
  error: string | null
}
const SILENT: PlayerState = { ref: null, side: null, shape: null, loading: false, updating: false, error: null }
export const usePlayer = create<PlayerState>(() => SILENT)

let voice: Voice | null = null
let token = 0
let watcher: ReturnType<typeof setInterval> | undefined
/** The song (or sound file) heard, and the version of it. */
let song: { path: string; key: string } | null = null
let rendering = false

function silence(fade: number): void {
  token++
  clearInterval(watcher)
  voice?.stop(fade)
  voice = null
  song = null
}

/** `versionsOf`: only when it is playing versions of this sound to compare. */
export function stopPlayer(fade = 0.08, versionsOf?: string): void {
  const now = usePlayer.getState()
  if (versionsOf !== undefined && (now.ref !== versionsOf || now.side === null)) return
  silence(fade)
  usePlayer.setState(SILENT)
}

/** Seconds into the sound (null: nothing plays yet). */
export const playerPosition = (): number | null => voice?.position ?? null

export function seekPlayer(position: number): void {
  voice?.seek(position)
}

export interface HeardSound {
  sound: LoadedSound
  key: string
  loudness: number
  /** What it was rendered to, when the editor renders it. */
  render: AnyRender | null
}

/** Renders a song or sound as it is on the page now, or a version of it with the code it had. */
export async function renderSound(path: string, version: { song: Record<string, unknown>; code: Record<string, string> } | null = null): Promise<HeardSound> {
  const written = version?.song ?? soundDocument(path)
  const player = previewPlayer()
  if (!written || !player) throw new Error('There is no sound to play.')
  const doc = await loadSongCode(written, version?.code)
  const key = anyAudioKey(path, doc)
  if (!isRendered(path, doc)) {
    const sound = await player.originals.fromText(path, JSON.stringify(doc))
    if (!sound) throw new Error('This sound cannot be played.')
    const [first] = sound.buffers
    const sides = first ? [first.getChannelData(0), first.getChannelData(first.numberOfChannels - 1)] as const : null
    return { sound, key, render: null, loudness: sides ? loudest({ sampleRate: first!.sampleRate, L: sides[0], R: sides[1] }, sound.doc.loop ? 3 : 0.1) : -70 }
  }
  const { render, stems, sampleRate } = await songWorker.run({ kind: 'listen', path, song: doc })
  const buffers = stems.map((stem) => {
    const mono = stem.left === stem.right
    const buffer = player.engine.context.createBuffer(mono ? 1 : 2, stem.left.length, sampleRate)
    buffer.copyToChannel(stem.left, 0)
    if (!mono) buffer.copyToChannel(stem.right, 1)
    return buffer
  })
  const { loudness } = render
  if ('song' in render) return { sound: songSound(path, doc, { render, buffers }), key, loudness, render }
  const parsed = validateSound(written)
  if (!parsed.ok) throw new Error(parsed.error)
  return { sound: programSound(path, parsed.doc, render, buffers.map((b) => onlyLoop(player.engine.context, b, render))), key, loudness, render }
}

/** Says so when the sound has come to its end. */
function watchEnd(): void {
  const mine = token
  const started = voice
  watcher = setInterval(() => {
    if (mine === token && !started?.playing) stopPlayer(0)
  }, 60)
}

/** The same place in another version: the same bar of a song, else the same second. */
function samePlace(from: LoadedSound, at: number, to: LoadedSound): number {
  const place = from.song && to.song ? (at / Math.max(0.001, from.song.render.barSeconds)) * to.song.render.barSeconds : at
  if (!to.duration || place < to.duration) return place
  return to.doc.loop ? place % to.duration : 0
}

/** Plays one of the versions being compared, going on from the place the sound is at. */
export function playSide(ref: string, side: string, sound: LoadedSound, volume: number, shape: AnyRender | null = null): void {
  const player = previewPlayer()
  if (!player) return
  const at = usePlayer.getState().ref === ref ? voice?.position : null
  const from = at && voice ? samePlace(voice.sound, at, sound) : 0
  stopPreview()
  silence(0.06)
  void player.engine.context.resume().catch(() => {})
  voice = playVoice(player.engine, sound, { volume, fadeIn: from ? 0.06 : 0 })
  if (from) voice?.seek(from)
  usePlayer.setState({ ...SILENT, ref, side, shape })
  watchEnd()
}

/** `take`: this version of a sound that has several, not any of them. */
export async function playSound(ref: string, options: { from?: number; take?: number } = {}): Promise<void> {
  const player = previewPlayer()
  if (!player) return
  stopPreview()
  silence(0.05)
  const mine = token
  usePlayer.setState({ ...SILENT, ref, loading: true })
  void player.engine.context.resume().catch(() => {})
  try {
    const path = swapFor(soundBook(), ref)?.to ?? ref
    const written = isSongRef(path) || isSoundPath(path) ? soundDocument(path) : null
    const doc = written && isRendered(path, written) ? await loadSongCode(written) : null
    // The game's own audio of it, unless it has changed since or was never made.
    const fresh = doc && useSongs.getState().songs[path]?.render?.key !== anyAudioKey(path, doc)
    const whole = fresh && path === ref ? (await renderSound(path)).sound : await player.assets.load(ref)
    const only = options.take === undefined ? undefined : whole?.buffers[options.take]
    const sound = whole && only ? { ...whole, buffers: [only] } : whole
    if (mine !== token) return
    if (!sound) throw new Error('This sound cannot be played.')
    song = doc ? { path, key: anyAudioKey(path, doc) } : null
    voice = playVoice(player.engine, sound, { fadeIn: 0 })
    if (options.from) voice?.seek(options.from)
    usePlayer.setState({ loading: false })
    watchEnd()
  } catch (error) {
    if (mine !== token) return
    silence(0)
    usePlayer.setState({ ...SILENT, error: error instanceof Error ? error.message : String(error) })
  }
}

export function togglePlayer(ref: string): void {
  if (usePlayer.getState().ref === ref) stopPlayer()
  else void playSound(ref)
}

/** The playing song changed: what only sets its volume and layers is heard at once, the rest is rendered. */
async function songChanged(): Promise<void> {
  const { files, gesture } = soundFilesStore.getState()
  const live = song && voice?.sound.live
  if (live) {
    // Heard while it is dragged, as the game would move it.
    const { value } = (files[song!.path]?.doc?.sliders as Record<string, { value?: number }> | undefined)?.[live.slider] ?? {}
    if (typeof value === 'number') voice!.setSlider(live.slider, value)
  }
  if (!song || !voice || rendering || gesture === song.path) return
  const written = files[song.path]?.doc
  if (!written) return
  const doc = songWithCode(written)
  if (isRendered(song.path, doc)) {
    const level = typeof doc.volume === 'number' ? doc.volume : 0.8
    if (usePlayer.getState().ref === song.path) voice.volume = Math.min(2, level / Math.max(0.01, voice.sound.doc.volume))
    for (const layer of Array.isArray(doc.layers) ? (doc.layers as { name?: string; on?: boolean }[]) : []) if (layer?.name) voice.setSongLayer(layer.name, layer.on === false ? 0 : 1, 0.3)
  }
  if (anyAudioKey(song.path, doc) === song.key) return
  rendering = true
  const mine = token
  const { path } = song
  usePlayer.setState({ updating: true })
  try {
    const next = await renderSound(path)
    if (mine === token && voice && song) {
      // Loudness and looping stay as the voice was started with.
      voice.replaceSong({ ...next.sound, ref: voice.sound.ref, doc: voice.sound.doc })
      song.key = next.key
      usePlayer.setState({ error: null })
    }
  } catch (error) {
    if (mine === token && song) {
      song.key = anyAudioKey(path, doc)
      usePlayer.setState({ error: error instanceof Error ? error.message : String(error) })
    }
  } finally {
    rendering = false
    usePlayer.setState({ updating: false })
  }
  // Changed again meanwhile: only the newest version counts.
  if (mine === token) void songChanged()
}
// Its instruments' code changed: the new audio of the file is ready when the service says so.
useSongs.subscribe((state, before) => {
  if (song && state.songs[song.path]?.render !== before.songs[song.path]?.render) void songChanged()
})
soundFilesStore.subscribe((state, before) => {
  if (song && (state.files[song.path] !== before.files[song.path] || state.gesture !== before.gesture)) void songChanged()
})
// A short preview somewhere else takes over.
usePreview.subscribe((state) => {
  if (state.playing && usePlayer.getState().ref) stopPlayer()
})
