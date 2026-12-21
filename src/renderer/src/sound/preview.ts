/**
 * Sound in the editor: nothing plays in the world while editing; sounds are
 * heard only when someone asks (a play button in the inspector, the picker,
 * Assets). One small player does that, on the runtime's own engine and
 * assets so a preview sounds exactly like the game.
 *
 * The editor's mute (the speaker in the status bar, remembered across runs)
 * silences these previews and Play alike; Play also gets the volume.
 */
import { create } from 'zustand'
import { Vector3 } from 'three'
import { soundRef } from '@shared/sound/format'
import { SoundAssets, type LoadedSound } from '@runtime/sound/assets'
import { AudioEngine, type Ears, type Voice } from '@runtime/sound/engine'
import { randomizePlay } from '@runtime/sound/mixer'
import { projectFileUrl } from '@/lib/project-files'
import { bridge } from '@/lib/bridge'
import { projectStore } from '@/store/project'
import { isAudioPath, isSoundPath } from '@shared/sound/format'
import { SOUND_BOOK_FILE } from '@shared/sound/book'
import { songAudioUrl, whenSongReady } from '@/music/service'

const STORAGE_KEY = 'foliage.sound.muted'

interface SoundSettings {
  muted: boolean
  setMuted(muted: boolean): void
  toggle(): void
}

function storedMuted(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

/** The editor's mute: previews and Play. */
export const useSoundSettings = create<SoundSettings>((set, get) => ({
  muted: storedMuted(),
  setMuted: (muted) => {
    try {
      localStorage.setItem(STORAGE_KEY, muted ? '1' : '0')
    } catch {
      // Not remembered; still applies now.
    }
    set({ muted })
    if (muted) stopPreview()
    engine?.setHost(muted)
  },
  toggle: () => get().setMuted(!get().muted),
}))

let engine: AudioEngine | null = null
let assets: SoundAssets | null = null
const EARS: Ears = { mode: '3d', position: new Vector3(), forward: new Vector3(0, 0, -1), up: new Vector3(0, 1, 0), cameraX: 0, cameraY: 0, halfWidth: 10, halfHeight: 6 }

function ensure(): { engine: AudioEngine; assets: SoundAssets } | null {
  if (engine && assets) return { engine, assets }
  try {
    const e = new AudioEngine({})
    engine = e
    e.setHost(useSoundSettings.getState().muted)
    e.update(EARS, 0)
    const made = new SoundAssets({ url: projectFileUrl, context: () => e.context, warn: (m) => console.warn(m), songUrl: songAudioUrl })
    assets = made
    // A sound file changed (the AI rewrote a recipe) or another project opened: previews use the new sound.
    if (typeof window !== 'undefined' && window.bridge) {
      bridge.on('project:fileChanged', (event) => {
        const path = event.path.replaceAll('\\', '/')
        if (event.isDirectory || !(isSoundPath(path) || isAudioPath(path) || path === SOUND_BOOK_FILE)) return
        made.invalidate(path)
        for (const fn of fileListeners) fn(path)
      })
      whenSongReady((path) => {
        made.invalidate(path)
        for (const fn of fileListeners) fn(path)
      })
    }
    projectStore.subscribe((state, prev) => {
      if (state.project?.path !== prev.project?.path) made.clear()
    })
    return { engine: e, assets }
  } catch {
    return null
  }
}

/** The preview player's assets (waveforms read rendered sounds from here). */
export function previewAssets(): SoundAssets | null {
  return ensure()?.assets ?? null
}

interface PreviewState {
  /** The sound playing now (as asked: a ref), or null. */
  playing: string | null
}

export const usePreview = create<PreviewState>(() => ({ playing: null }))

let current: Voice | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let token = 0

/** Plays a sound once (loops: a few seconds), stopping whatever previewed before. */
export async function previewSound(name: string, options: { volume?: number; pitch?: number; seconds?: number } = {}): Promise<void> {
  const ready = ensure()
  if (!ready) return
  const ref = soundRef(name)
  stopPreview()
  const mine = ++token
  usePreview.setState({ playing: name })
  void ready.engine.context.resume().catch(() => {})
  const sound = await ready.assets.load(ref)
  if (mine !== token) return
  if (!sound) {
    usePreview.setState({ playing: null })
    return
  }
  play(ready.engine, sound, name, options)
}

function play(e: AudioEngine, sound: LoadedSound, name: string, options: { volume?: number; pitch?: number; seconds?: number }): void {
  const doc = sound.doc
  const random = randomizePlay(doc.variation, Math.random)
  current = e.play(sound, {
    volume: doc.volume * (options.volume ?? 1),
    rate: (options.pitch ?? 1) * random.rate,
    variationRate: random.rate,
    loop: doc.loop,
    group: doc.group,
    radius: doc.radius,
    spatial: false,
    follow: null,
    position: null,
    fadeIn: doc.loop ? 0.15 : 0,
    delay: 0,
    muffle: false,
    priority: 'high',
    duck: false,
    owner: null,
    variationGain: 1,
    offset: 0,
  })
  const seconds = doc.loop ? (options.seconds ?? 6) : Math.min(30, (sound.duration || 8) / Math.max(0.1, options.pitch ?? 1)) + 0.1
  clearTimeout(timer)
  timer = setTimeout(() => {
    if (usePreview.getState().playing === name) stopPreview(doc.loop ? 0.8 : 0)
  }, seconds * 1000)
}

export function stopPreview(fade = 0.08): void {
  token++
  clearTimeout(timer)
  current?.stop(fade)
  current = null
  if (usePreview.getState().playing !== null) usePreview.setState({ playing: null })
}

/** Plays it, or stops it when it is the one playing (a play button's click). */
export function togglePreview(name: string, options?: { volume?: number; pitch?: number }): void {
  if (usePreview.getState().playing === name) stopPreview()
  else void previewSound(name, options)
}

/** The rendered or decoded samples of a sound (first version), for waveforms. Null: not playable. */
export async function soundSamples(name: string): Promise<{ channels: Float32Array[]; sampleRate: number; loop: boolean; seconds: number } | null> {
  const ready = ensure()
  if (!ready) return null
  const sound = await ready.assets.load(soundRef(name))
  const buffer = sound?.buffers[0]
  if (!sound || !buffer) return null
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
  return { channels, sampleRate: buffer.sampleRate, loop: sound.doc.loop, seconds: buffer.duration }
}

const fileListeners = new Set<(path: string) => void>()

/** Calls `fn` when a sound file of the project changes (waveforms draw again). */
export function whenSoundFileChanges(fn: (path: string) => void): void {
  fileListeners.add(fn)
}
