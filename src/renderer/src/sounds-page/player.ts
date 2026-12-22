/**
 * Plays one sound of the Sounds page from start to end (loops until stopped), with its place in it
 * for a moving line, and any place to go to. A song that is being changed is rendered again and
 * takes over from the same bar, so a change is heard while the music goes on. A marked moment
 * (moments.ts) goes round, and parts can be heard alone. Versions to compare (Compare.tsx) take over
 * from each other in the same place.
 */
import { create } from 'zustand'
import { isSongRef } from '@shared/music/rendered'
import { anyAudioKey, isRendered } from '@shared/program/any'
import { isProgram } from '@shared/program/format'
import { loudest } from '@shared/program/loudness'
import type { Moment } from '@shared/program/moment'
import type { AnyRender } from '@shared/program/rendered'
import { soloed } from '@shared/program/solo'
import { isSoundPath, validateSound } from '@shared/sound/format'
import { swapFor } from '@shared/sound/book'
import { onlyLoop, programSound, songSound } from '@runtime/sound/assets'
import type { LoadedSound } from '@runtime/sound/assets'
import type { Voice } from '@runtime/sound/engine'
import { songWorker } from '@/music/worker-client'
import { useSongs } from '@/music/service'
import { loadSongCode, songWithCode } from '@/music/song-code'
import { playVoice, previewPlayer, stopPreview, usePreview } from '@/sound/preview'
import { loopOf, setLoop, soloOf, useMoments } from './moments'
import { soundBook, soundDocument, soundFilesStore } from './store'
import { stretchOf } from './stretch'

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
/** All of what plays, and the stretch of it that goes round (null: it plays through). */
let whole: LoadedSound | null = null
let cut: Moment | null = null
let rendering = false

function silence(fade: number): void {
  token++
  clearInterval(watcher)
  voice?.stop(fade)
  voice = null
  song = null
  whole = null
  cut = null
}

/** `versionsOf`: only when it is playing versions of this sound to compare. */
export function stopPlayer(fade = 0.08, versionsOf?: string): void {
  const now = usePlayer.getState()
  if (versionsOf !== undefined && (now.ref !== versionsOf || now.side === null)) return
  silence(fade)
  usePlayer.setState(SILENT)
}

/** Seconds into the sound (null: nothing plays yet). */
export const playerPosition = (): number | null => {
  const at = voice?.position ?? null
  return at === null ? null : at + (cut?.from ?? 0)
}

/** Goes on from there. A place outside the stretch that goes round ends the round. */
export function seekPlayer(position: number): void {
  const { ref } = usePlayer.getState()
  const round = ref && loopOf(ref)
  if (round && (position < round.from || position >= round.to)) setLoop(ref, false)
  voice?.seek(position - (cut?.from ?? 0))
}

/** Plays `sound` from a place in it: through, or round the marked moment. */
function begin(ref: string, sound: LoadedSound, from: number): void {
  const player = previewPlayer()
  if (!player) return
  const round = loopOf(ref)
  const stretch = round && stretchOf(player.engine.context, sound, round)
  voice?.stop(0.03)
  whole = sound
  cut = stretch ? round : null
  const at = round && (from < round.from || from >= round.to) ? round.from : from
  voice = playVoice(player.engine, stretch ?? sound, { fadeIn: at ? 0.02 : 0 })
  if (at - (cut?.from ?? 0) > 0) voice?.seek(at - (cut?.from ?? 0))
}

export interface HeardSound {
  sound: LoadedSound
  key: string
  loudness: number
  /** What it was rendered to, when the editor renders it. */
  render: AnyRender | null
}

/** The names of everything a song or sound is made of. */
export function partNames(path: string): string[] {
  const doc = soundDocument(path)
  const render = useSongs.getState().songs[path]?.render
  const made = render?.parts ?? []
  const listed = [doc?.tracks, doc?.parts].flatMap((list) => (Array.isArray(list) ? (list as { name?: unknown }[]).flatMap((p) => (typeof p?.name === 'string' ? [p.name] : [])) : []))
  return [...made.filter(Boolean), ...listed.filter((n) => !made.some((m) => m.toLowerCase() === n.toLowerCase()))]
}
/** The parts heard alone that it still has. */
const aloneIn = (path: string): string[] => {
  const all = partNames(path)
  return soloOf(path).filter((n) => all.includes(n))
}
const heardKey = (path: string, doc: Record<string, unknown>): string => `${anyAudioKey(path, doc)} ${aloneIn(path).join('/')}`

/** Renders a song or sound as it is on the page now, or a version of it with the code it had. `alone`: only these parts. */
export async function renderSound(path: string, version: { song: Record<string, unknown>; code: Record<string, string> } | null = null, alone: readonly string[] = []): Promise<HeardSound> {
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
  const only = alone.length ? soloed(doc, alone, partNames(path)) : null
  const made = await songWorker.run({ kind: 'listen', path, song: only?.doc ?? doc })
  const { render, sampleRate } = made
  const stems = only?.layer ? made.stems.filter((s) => s.layer === only.layer) : made.stems
  if (only?.layer && 'song' in render) render.stems = render.stems.filter((s) => s.layer === only.layer)
  const buffers = stems.map((stem) => {
    const mono = stem.left === stem.right
    const buffer = player.engine.context.createBuffer(mono ? 1 : 2, stem.left.length, sampleRate)
    buffer.copyToChannel(stem.left, 0)
    if (!mono) buffer.copyToChannel(stem.right, 1)
    return buffer
  })
  const { loudness } = render
  if ('song' in render) return { sound: songSound(path, only?.doc ?? doc, { render, buffers }), key, loudness, render }
  const parsed = validateSound(written)
  if (!parsed.ok) throw new Error(parsed.error)
  return { sound: programSound(path, parsed.doc, render, buffers.map((b) => onlyLoop(player.engine.context, b, render))), key, loudness, render }
}

/** Says so when the sound has come to its end. */
function watchEnd(): void {
  const mine = token
  watcher = setInterval(() => {
    if (mine !== token) return
    if (!voice?.playing) return stopPlayer(0)
    // A streamed file has no samples to cut a stretch from: it is sent back.
    const round = !cut && whole && loopOf(whole.ref)
    if (round && (voice.position ?? 0) >= round.to) voice.seek(round.from)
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
  const at = usePlayer.getState().ref === ref ? playerPosition() : null
  const heard = whole ?? voice?.sound
  const from = at && heard ? samePlace(heard, at, sound) : 0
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
    const alone = doc && path === ref ? aloneIn(path) : []
    const key = doc && heardKey(path, doc)
    const all = (fresh || alone.length) && path === ref ? (await renderSound(path, null, alone)).sound : await player.assets.load(ref)
    const only = options.take === undefined ? undefined : all?.buffers[options.take]
    const sound = all && only ? { ...all, buffers: [only] } : all
    if (mine !== token) return
    if (!sound) throw new Error('This sound cannot be played.')
    song = doc ? { path, key: key! } : null
    begin(ref, sound, options.from ?? 0)
    usePlayer.setState({ loading: false })
    watchEnd()
    // Parts chosen while it was made.
    void songChanged()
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

/** Another version of what plays goes on in the same place. */
function takeOver(sound: LoadedSound): void {
  const player = previewPlayer()
  if (!voice || !player) return
  whole = sound
  voice.replaceSong((cut && stretchOf(player.engine.context, sound, cut)) ?? sound)
}

/** Another stretch goes round, or none: heard at once, from the same place where that is in it. */
function stretchChanged(): void {
  const { ref, side, loading } = usePlayer.getState()
  if (!ref || side !== null || loading || !voice || !whole) return
  const round = loopOf(ref)
  if (round?.from === cut?.from && round?.to === cut?.to) return
  const at = playerPosition() ?? 0
  if (whole.streamUrl) {
    // A streamed file plays on, and is only sent back into the stretch (watchEnd).
    if (round && (at < round.from || at >= round.to)) voice.seek(round.from)
    return
  }
  begin(ref, whole, at)
}
useMoments.subscribe(() => {
  stretchChanged()
  void songChanged()
})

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
    const layers = aloneIn(song.path).length ? [] : Array.isArray(doc.layers) ? (doc.layers as { name?: string; on?: boolean }[]) : []
    const levels = Object.fromEntries(layers.flatMap((l) => (l?.name ? [[l.name, l.on === false ? 0 : 1]] : [])))
    for (const [name, on] of Object.entries(levels)) voice.setSongLayer(name, on, 0.3)
    if (cut && whole?.song && Object.entries(levels).some(([name, on]) => whole!.song!.layers[name] !== undefined && whole!.song!.layers[name] !== on)) {
      whole = { ...whole, song: { ...whole.song, layers: { ...whole.song.layers, ...levels } } }
      takeOver(whole)
    }
  }
  if (heardKey(song.path, doc) === song.key) return
  rendering = true
  const mine = token
  const { path } = song
  const key = heardKey(path, doc)
  usePlayer.setState({ updating: true })
  try {
    const next = await renderSound(path, null, aloneIn(path))
    if (mine === token && voice && whole && song) {
      // Loudness and looping stay as the voice was started with.
      takeOver({ ...next.sound, ref: whole.ref, doc: whole.doc })
      song.key = key
      usePlayer.setState({ error: null })
    }
  } catch (error) {
    if (mine === token && song) {
      song.key = key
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
