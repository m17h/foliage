/**
 * Scripted checks (scripts/shot.mjs, `npm run dev`): `window.__foliageSound`
 * previews sounds and reads what reaches the speakers, reads the running
 * game's audio stats (voices, output level), measures the cost of many
 * voices, and opens the sound picker. Left out of normal production builds.
 */
import { Vector3 } from 'three'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { BUILTIN_SOUND_IDS } from '@shared/sound/library'
import { soundRef } from '@shared/sound/format'
import { AudioEngine, type Ears } from '@runtime/sound/engine'
import { SoundAssets } from '@runtime/sound/assets'
import { projectFileUrl } from '@/lib/project-files'
import { playStore } from '@/store/play'
import { previewPlayer, previewSound, stopPreview, useSoundSettings } from './preview'
import { openSoundPicker } from './SoundPicker'
import { addSoundObject, attachSound, makeOwnSound, turnSceneSoundOn } from './actions'
import { soundHandlers } from './sound-handlers'
import { songsSettled, useSongs } from '@/music/service'

/** Renders `voices` placed, filtered, panned loops for `seconds` offline: how long the audio thread would work. */
async function offlineCost(voices: number, seconds: number, sound: string): Promise<{ voices: number; seconds: number; renderMs: number; realtimeShare: number }> {
  const rate = 48000
  const ctx = new OfflineAudioContext(2, rate * seconds, rate)
  const assets = new SoundAssets({ url: projectFileUrl, context: () => ctx, warn: () => {} })
  const loaded = await assets.load(soundRef(sound))
  if (!loaded) throw new Error(`no ${sound}`)
  const limiter = ctx.createDynamicsCompressor()
  limiter.connect(ctx.destination)
  for (let i = 0; i < voices; i++) {
    const src = ctx.createBufferSource()
    src.buffer = loaded.buffers[i % loaded.buffers.length]!
    src.loop = true
    const gain = ctx.createGain()
    gain.gain.value = 0.05
    const filter = ctx.createBiquadFilter()
    filter.frequency.value = 3000 + i * 300
    const panner = ctx.createPanner()
    panner.panningModel = 'equalpower'
    panner.positionX.value = Math.sin(i) * 10
    panner.positionZ.value = Math.cos(i) * 10
    // Moving every frame, as in a game.
    for (let t = 0; t < seconds; t += 1 / 60) panner.positionX.setTargetAtTime(Math.sin(i + t) * 10, t, 0.015)
    src.connect(gain).connect(filter).connect(panner).connect(limiter)
    src.start(0, Math.random())
  }
  const t0 = performance.now()
  await ctx.startRendering()
  const renderMs = performance.now() - t0
  return { voices, seconds, renderMs: Math.round(renderMs), realtimeShare: Math.round((renderMs / (seconds * 1000)) * 1000) / 1000 }
}

/** Main-thread cost of placing `voices` spatial voices each frame (ms per frame). */
async function updateCost(voices: number, frames: number): Promise<{ voices: number; msPerFrame: number; real: number }> {
  const engine = new AudioEngine({ occluded: () => false })
  engine.setHost(true)
  engine.maxVoices = 64
  const assets = new SoundAssets({ url: projectFileUrl, context: () => engine.context, warn: () => {} })
  const fire = await assets.load('builtin:fire')
  if (!fire) throw new Error('no fire')
  // Every copy plays (the fire sound itself allows only a few at once).
  const loaded = { ...fire, doc: { ...fire.doc, maxInstances: 64 } }
  const ears: Ears = { mode: '3d', position: new Vector3(), forward: new Vector3(0, 0, -1), up: new Vector3(0, 1, 0), cameraX: 0, cameraY: 0, halfWidth: 10, halfHeight: 6 }
  engine.update(ears, 0)
  for (let i = 0; i < voices; i++) {
    engine.play(loaded, { volume: 0.5, rate: 1, variationRate: 1, loop: true, group: 'effects', radius: 40, spatial: true, follow: null, position: new Vector3(Math.sin(i) * 8, 0, Math.cos(i) * 8), fadeIn: 0, delay: 0, muffle: true, priority: 'normal', duck: false, owner: null, variationGain: 1, offset: i * 0.1 })
  }
  const t0 = performance.now()
  for (let f = 0; f < frames; f++) {
    ears.position.set(Math.sin(f / 30) * 3, 1, Math.cos(f / 30) * 3)
    engine.update(ears, 1 / 60)
  }
  const ms = (performance.now() - t0) / frames
  const real = engine.realCount
  engine.dispose()
  return { voices, msPerFrame: Math.round(ms * 1000) / 1000, real }
}

export function installSoundDevHooks(): void {
  if (!DEV_HOOKS || typeof window === 'undefined') return
  ;(window as unknown as { __foliageSound?: unknown }).__foliageSound = {
    ids: () => [...BUILTIN_SOUND_IDS],
    preview: previewSound,
    stop: stopPreview,
    settings: useSoundSettings,
    /** Every song's render: what Play uses, how long it took, why it failed. */
    songs: useSongs,
    songsSettled,
    /** What the editor plays now, newest last. */
    heard: () => [...(previewPlayer()?.engine.voices ?? [])].at(-1) ?? null,
    /** The running game's audio (voices, rms/peak dBFS at the output, state, music, ambience). */
    playAudio: () => playStore.getState().stats?.audio ?? null,
    describe: (sound: string) => soundHandlers['sound.describe']({ sound }),
    add: addSoundObject,
    attach: attachSound,
    makeOwn: makeOwnSound,
    sceneOn: turnSceneSoundOn,
    openPicker: () => openSoundPicker(),
    offlineCost,
    updateCost,
  }
}
