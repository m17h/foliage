/**
 * Plays one sound of the Sounds page from start to end (loops until stopped), with its place in it
 * for a moving line, and any place to go to. A song that is being changed is rendered again and
 * takes over from the same bar, so a change is heard while the music goes on.
 */
import { create } from 'zustand'
import { songAudioKey, isSongRef } from '@shared/music/rendered'
import { swapFor } from '@shared/sound/book'
import { songSound } from '@runtime/sound/assets'
import type { Voice } from '@runtime/sound/engine'
import { songWorker } from '@/music/worker-client'
import { useSongs } from '@/music/service'
import { loadSongCode, songWithCode } from '@/music/song-code'
import { playVoice, previewPlayer, stopPreview, usePreview } from '@/sound/preview'
import { soundBook, soundDocument, soundFilesStore } from './store'

interface PlayerState {
  /** What plays now, as asked for (null: nothing). */
  ref: string | null
  /** The sound as it was before it was replaced. */
  original: boolean
  loading: boolean
  /** A changed song is being made again; the old version goes on until it is ready. */
  updating: boolean
  error: string | null
}
const SILENT: PlayerState = { ref: null, original: false, loading: false, updating: false, error: null }
export const usePlayer = create<PlayerState>(() => SILENT)

let voice: Voice | null = null
let token = 0
let watcher: ReturnType<typeof setInterval> | undefined
/** The song file heard, and the version of it. */
let song: { path: string; key: string } | null = null
let rendering = false

function silence(fade: number): void {
  token++
  clearInterval(watcher)
  voice?.stop(fade)
  voice = null
  song = null
}

export function stopPlayer(fade = 0.08): void {
  silence(fade)
  usePlayer.setState(SILENT)
}

/** Seconds into the sound (null: nothing plays yet). */
export const playerPosition = (): number | null => voice?.position ?? null

export function seekPlayer(position: number): void {
  voice?.seek(position)
}

/** Renders a song as it is on the page now. */
async function songNow(path: string): Promise<{ sound: ReturnType<typeof songSound>; key: string }> {
  const written = soundDocument(path)
  const player = previewPlayer()
  if (!written || !player) throw new Error('There is no song to play.')
  const doc = await loadSongCode(written)
  const key = songAudioKey(doc)
  const { render, stems, sampleRate } = await songWorker.run({ kind: 'listen', path, song: doc })
  const buffers = stems.map((stem) => {
    const buffer = player.engine.context.createBuffer(2, stem.left.length, sampleRate)
    buffer.copyToChannel(stem.left, 0)
    buffer.copyToChannel(stem.right, 1)
    return buffer
  })
  return { sound: songSound(path, doc, { render, buffers }), key }
}

export async function playSound(ref: string, options: { from?: number; original?: boolean } = {}): Promise<void> {
  const player = previewPlayer()
  if (!player) return
  stopPreview()
  silence(0.05)
  const mine = token
  const original = !!options.original
  usePlayer.setState({ ...SILENT, ref, original, loading: true })
  void player.engine.context.resume().catch(() => {})
  try {
    const path = original ? ref : (swapFor(soundBook(), ref)?.to ?? ref)
    const written = isSongRef(path) ? soundDocument(path) : null
    const doc = written && (await loadSongCode(written))
    // The game's own audio of a song, unless it has changed since or was never made.
    const fresh = doc && useSongs.getState().songs[path]?.render?.key !== songAudioKey(doc)
    const sound = fresh && path === ref ? (await songNow(path)).sound : await (original ? player.originals : player.assets).load(ref)
    if (mine !== token) return
    if (!sound) throw new Error('This sound cannot be played.')
    song = doc ? { path, key: songAudioKey(doc) } : null
    voice = playVoice(player.engine, sound, { fadeIn: 0 })
    if (options.from) voice?.seek(options.from)
    usePlayer.setState({ loading: false })
    const started = voice
    watcher = setInterval(() => {
      if (mine === token && !started?.playing) stopPlayer(0)
    }, 60)
  } catch (error) {
    if (mine !== token) return
    silence(0)
    usePlayer.setState({ ...SILENT, error: error instanceof Error ? error.message : String(error) })
  }
}

export function togglePlayer(ref: string, options: { original?: boolean } = {}): void {
  const now = usePlayer.getState()
  if (now.ref === ref && now.original === !!options.original) stopPlayer()
  else void playSound(ref, options)
}

/** The playing song changed: what only sets its volume and layers is heard at once, the rest is rendered. */
async function songChanged(): Promise<void> {
  const { files, gesture } = soundFilesStore.getState()
  if (!song || !voice || rendering || gesture === song.path) return
  const written = files[song.path]?.doc
  if (!written) return
  const doc = songWithCode(written)
  if (voice.sound.song) {
    const level = typeof doc.volume === 'number' ? doc.volume : 0.8
    if (usePlayer.getState().ref === song.path) voice.volume = Math.min(2, level / Math.max(0.01, voice.sound.doc.volume))
    for (const layer of Array.isArray(doc.layers) ? (doc.layers as { name?: string; on?: boolean }[]) : []) if (layer?.name) voice.setSongLayer(layer.name, layer.on === false ? 0 : 1, 0.3)
  }
  if (songAudioKey(doc) === song.key) return
  rendering = true
  const mine = token
  const { path } = song
  usePlayer.setState({ updating: true })
  try {
    const next = await songNow(path)
    if (mine === token && voice && song) {
      // Loudness and looping stay as the voice was started with.
      voice.replaceSong({ ...next.sound, ref: voice.sound.ref, doc: voice.sound.doc })
      song.key = next.key
      usePlayer.setState({ error: null })
    }
  } catch (error) {
    if (mine === token && song) {
      song.key = songAudioKey(doc)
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
