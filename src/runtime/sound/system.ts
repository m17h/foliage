/**
 * The sound of a running game: the audio engine and everything that plays
 * by itself, plus `game.sound`, `game.music` and `entity.sound`.
 *
 * Each frame (right before drawing, when the camera is final):
 *   1. the ears: the player character when there is one near the camera
 *      (distances feel right in third person), turned like the camera (left
 *      and right match the screen); else the camera. 2D: the camera's view.
 *   2. scenes with sound settings: the ambience (beds that loop, spots now
 *      and then around the ears) and, when sound is automatic, the weather's
 *      rain and wind, water lapping near terrain shores, and the sounds
 *      effects carry (a campfire crackles, an explosion booms);
 *   3. the `sound` components (autoplay, loops, events, live volume);
 *   4. the engine places every voice.
 * Scenes without sound settings play only what components and code ask for.
 */
import { MathUtils, OrthographicCamera, Vector3, type Camera, type Object3D } from 'three'
import type { Environment, SceneMode } from '@shared/scene'
import { isBuiltinEffect } from '@shared/effects/format'
import { SoundComponentSchema, soundRef, type SoundComponent, type SoundGroup } from '@shared/sound/format'
import { AMBIENCES, AMBIENCE_CHOICES, sceneAmbience, sceneSound, weatherSounds, type AmbienceChoice, type AmbienceId, type AmbienceSpot } from '@shared/sound/scene'
import { BUILTIN_SOUND_IDS, EFFECT_SOUNDS, footstepSound, surfaceFromName, SURFACES, type Surface } from '@shared/sound/library'
import { SoundAssets, type LoadedSound } from './assets'
import { AudioEngine, type Ears, type Voice, type VoiceSettings } from './engine'
import { randomizePlay, VOICES_BY_QUALITY, type Priority } from './mixer'
import { isSongRef as isSong } from '@shared/music/rendered'
import { SoundHandle } from './instance'
import { soundRenderer } from './render-worker'
import type { FootstepOptions, Music, MusicOptions, PlaySoundOptions, SoundInstance, SoundPlace, SoundPlayer, Sounds, StingOptions } from './api'

const _v = new Vector3()
const _f = new Vector3()
const _u = new Vector3()
const _cam = new Vector3()
const DOWN = new Vector3(0, -1, 0)

/** Seconds within which a behavior's own sound and the same sound of the effect it spawned are one sound. */
const SAME_SOUND_WINDOW = 0.1

/** What the sound system needs to know about an object. */
export interface SoundEntity {
  readonly id: string
  readonly name: string
  readonly object3D: Object3D
  readonly active: boolean
  readonly destroyed: boolean
  readonly components: Record<string, unknown>
  readonly tags: readonly string[]
}

/** An object playing an effect (the effect may carry a sound). */
export interface EffectCarrier extends SoundEntity {
  readonly effect: { readonly playing: boolean; readonly name: string } | null
}

export interface SoundSystemHost {
  url(path: string): string
  /** URL of a rendered song file. */
  songUrl?(file: string): string
  /** False when the project is known to have no sound book (an exported game without one). */
  hasSoundBook?: boolean
  warn(message: string): void
  camera(): Camera
  mode(): SceneMode
  environment(): Environment | null
  quality(): 'low' | 'medium' | 'high'
  /** The player character (the first with an engine character behavior, else tagged "player"). */
  player(): SoundEntity | null
  /** 2D tilemaps: the footstep surface at a world point ('' where the map has none). */
  tileSurface?(x: number, y: number): string
  terrain(): { heightAt(x: number, z: number): number; layerAt(x: number, z: number): string; contains(x: number, z: number): boolean; readonly waterLevel: number | null; isUnderwater(p: Vector3): boolean; objectsNear(x: number, z: number, r: number): { type: string }[] } | null
  /** A ray through the physics world; `ignore` objects are skipped. */
  raycast(origin: Vector3, direction: Vector3, max: number, ignore: readonly Object3D[]): { distance: number; entity: SoundEntity | null } | null
  effectCarriers(): Iterable<EffectCarrier>
  /** The `sound` field of a project effect file (built-ins have theirs in the library). */
  effectSound(ref: string): string | null | undefined
  on(event: string, fn: (payload: unknown) => void): () => void
  /** Lightning: brightens the picture by this much for a moment (0 none). */
  flash?(level: number): void
}

function placeOf(place: SoundPlace | undefined): { follow: Object3D | null; position: Vector3 | null } {
  if (!place) return { follow: null, position: null }
  if (place instanceof Vector3) return { follow: null, position: place.clone() }
  if (Array.isArray(place)) return { follow: null, position: new Vector3(place[0], place[1], place[2]) }
  const object = (place as { object3D?: Object3D }).object3D
  if (object) return { follow: object, position: null }
  throw new TypeError('A sound\'s place ("at") is an entity, a THREE.Vector3 or [x, y, z].')
}

/** The `sound` component and every sound an object plays: `entity.sound`. */
export class EntitySound implements SoundPlayer {
  /** The component's looping or autoplayed voice. */
  voice: SoundHandle | null = null
  private readonly owned = new Set<SoundHandle>()
  /** Where the live sliders of its sounds are. */
  private readonly sliders: Record<string, number> = {}
  private started = false
  private wasActive = false
  private offEvent: (() => void) | null = null
  private eventName: string | undefined
  private disposed = false

  constructor(readonly system: SoundSystem, readonly entity: SoundEntity) {}

  /** The component as it is now (sliders and code change it in place). */
  component(): SoundComponent | null {
    const raw = this.entity.components.sound
    if (raw === undefined || raw === null) return null
    const parsed = SoundComponentSchema.safeParse(raw)
    return parsed.success ? parsed.data : null
  }

  get sound(): string | null {
    return this.component()?.sound ?? null
  }

  get volume(): number {
    return this.component()?.volume ?? 1
  }
  set volume(v: number) {
    const value = Number(v)
    if (!Number.isFinite(value) || value < 0) throw new RangeError('entity.sound.volume must be 0 or more.')
    const raw = this.entity.components.sound as Record<string, unknown> | undefined
    if (raw && typeof raw === 'object') raw.volume = Math.min(2, value)
  }

  get playing(): boolean {
    if (this.voice?.playing) return true
    for (const h of this.owned) if (h.playing) return true
    return false
  }

  set(slider: string, value: number): void {
    const v = Number(value)
    if (!Number.isFinite(v)) throw new TypeError(`entity.sound.set("${slider}", value): the value must be a number.`)
    this.sliders[slider] = v
    for (const h of [this.voice, ...this.owned]) if (h?.playing) h.move(slider, v)
  }

  play(name?: string, options: PlaySoundOptions = {}): SoundInstance | null {
    const c = this.component()
    const sound = name ?? c?.sound
    if (!sound) throw new Error(`entity.sound.play(name): "${this.entity.name}" has no sound component, so say which sound ("coin", "assets/sfx/jump.wav"...).`)
    const own = !name ? c : null
    const handle = this.system.play(sound, {
      at: this.entity,
      ...(own ? { volume: own.volume, pitch: own.pitch, radius: own.radius, group: own.group, muffle: own.muffle, loop: own.loop } : {}),
      ...(own && !own.spatial ? { at: undefined } : {}),
      ...options,
      sliders: { ...this.sliders, ...options.sliders },
    }, this.entity)
    if (handle instanceof SoundHandle) {
      this.owned.add(handle)
      if (this.owned.size > 24) for (const h of this.owned) if (!h.playing) this.owned.delete(h)
    }
    return handle
  }

  stop(fade = 0.1): void {
    this.voice?.stop(fade)
    this.voice = null
    for (const h of this.owned) h.stop(fade)
    this.owned.clear()
  }

  /** Each frame: autoplay, enable/disable, live settings, the event it listens for. */
  update(): void {
    if (this.disposed) return
    const c = this.component()
    if (!c) {
      if (this.voice) this.stop(0.2)
      this.listen(undefined)
      return
    }
    this.listen(c.on)
    const active = this.entity.active
    if (!active) {
      if (this.wasActive && this.voice) {
        this.voice.stop(0.15)
        this.voice = null
      }
      this.wasActive = false
      return
    }
    const becameActive = !this.wasActive
    this.wasActive = true
    if (becameActive && c.autoplay && (!this.started || this.isLoop(c))) {
      this.started = true
      this.voice?.stop(0.05)
      this.voice = this.system.play(c.sound, this.settingsOf(c), this.entity) as SoundHandle | null
    }
    const v = this.voice?.voice
    if (v) {
      if (Math.abs(v.volume - c.volume) > 1e-4) v.volume = c.volume
      if (Math.abs(v.pitch - c.pitch * v.settings.variationRate) > 1e-4) v.pitch = c.pitch * v.settings.variationRate
      const radius = c.radius ?? v.sound.doc.radius
      v.settings.radius = radius
      v.settings.muffle = c.muffle
    }
  }

  private isLoop(c: SoundComponent): boolean {
    const doc = this.system.assets.get(soundRef(c.sound))?.doc
    return c.loop ?? doc?.loop ?? false
  }

  private settingsOf(c: SoundComponent): PlaySoundOptions {
    return { at: c.spatial ? this.entity : undefined, volume: c.volume, pitch: c.pitch, radius: c.radius, group: c.group, fadeIn: c.fadeIn, muffle: c.muffle, sliders: { ...this.sliders }, ...(c.loop !== undefined ? { loop: c.loop } : {}) }
  }

  private listen(name: string | undefined): void {
    if (name === this.eventName) return
    this.offEvent?.()
    this.offEvent = null
    this.eventName = name
    if (name) {
      this.offEvent = this.system.host.on(name, () => {
        const c = this.component()
        if (c && this.entity.active) this.play(undefined, { loop: false })
      })
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stop(0.1)
    this.offEvent?.()
    this.offEvent = null
  }
}

/** One playing ambience bed or carried loop, with its wanted volume. */
interface Bed {
  handle: SoundHandle
  volume: number
}

export class SoundSystem implements Sounds {
  readonly engine: AudioEngine | null
  readonly assets: SoundAssets
  readonly music: MusicPlayer
  private readonly entities = new Set<EntitySound>()
  private readonly beds = new Map<string, Bed>()
  private spots: { spot: AmbienceSpot; next: number }[] = []
  private spotsFor: AmbienceId | null | undefined = undefined
  private readonly carried = new Map<EffectCarrier, { handle: SoundHandle | null; wasPlaying: boolean; ref: string | null }>()
  private readonly spawned = new Set<{ anchor: Object3D; handle: SoundHandle; alive: () => boolean }>()
  /** Spawned effects' sounds waiting for the frame's end (a behavior's own play of the same sound wins). */
  private readonly effectSounds: { ref: string; anchor: Object3D; alive: () => boolean; at: number }[] = []
  /** When each sound was last played by game code or a behavior (`play`), by ref. */
  private readonly lastPlayed = new Map<string, number>()
  private readonly warned = new Set<string>()
  private water: { handle: SoundHandle; at: Vector3; volume: number } | null = null
  private waterCheck = 0
  private time = 0
  private ears: Ears = { mode: '3d', position: new Vector3(), forward: new Vector3(0, 0, -1), up: new Vector3(0, 1, 0), cameraX: 0, cameraY: 0, halfWidth: 10, halfHeight: 6 }
  private player: SoundEntity | null = null
  private playerCheck = -1
  private trees = false
  private ambienceOverride: AmbienceChoice | null = null
  private sceneStartedAt = 0
  listener: Sounds['listener'] = 'auto'
  readonly builtins = BUILTIN_SOUND_IDS.map((id) => `builtin:${id}`)
  /** Where recipes render (a worker when the page allows one). */
  readonly renderer = soundRenderer

  constructor(readonly host: SoundSystemHost) {
    let engine: AudioEngine | null = null
    try {
      if (typeof globalThis.AudioContext === 'function' || typeof (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext === 'function') {
        engine = new AudioEngine({ occluded: (from, to, ignore) => this.occluded(from, to, ignore), warn: (m) => host.warn(m) })
      }
    } catch (error) {
      host.warn(`Sound is off: ${error instanceof Error ? error.message : String(error)}`)
    }
    this.engine = engine
    this.assets = new SoundAssets({
      url: (path) => host.url(path),
      context: () => {
        if (!engine) throw new Error('there is no audio here.')
        return engine.context
      },
      warn: (m) => host.warn(m),
      songUrl: host.songUrl ? (file) => host.songUrl!(file) : undefined,
      hasBook: host.hasSoundBook,
      // A song that changed while it plays goes on from where it is, in its new version.
      onChange: (ref) => {
        const sound = this.assets.get(ref)
        if (sound) for (const voice of engine?.voices ?? []) if (voice.ref === ref && voice.playing) voice.replaceSong(sound)
      },
    })
    this.music = new MusicPlayer(this)
  }

  // --- the scene -------------------------------------------------------------------

  /** A scene started: what played for the last one stops (music goes on when this scene keeps it). */
  sceneStarted(environment: Environment, mode: SceneMode, hasCharacter: boolean): void {
    for (const bed of this.beds.values()) bed.handle.stop(0.6)
    this.beds.clear()
    for (const c of this.carried.values()) c.handle?.stop(0.3)
    this.carried.clear()
    for (const s of this.spawned) s.handle.stop(0.2)
    this.spawned.clear()
    this.effectSounds.length = 0
    this.lastPlayed.clear()
    this.water?.handle.stop(0.5)
    this.water = null
    this.spots = []
    this.spotsFor = undefined
    this.ambienceOverride = null
    this.flashes.length = 0
    this.host.flash?.(0)
    this.player = null
    this.playerCheck = -1
    this.sceneStartedAt = this.time
    if (this.engine) {
      this.engine.mode = mode
      this.engine.maxVoices = VOICES_BY_QUALITY[this.host.quality()]
    }
    const settings = sceneSound(environment)
    const terrain = this.host.terrain()
    this.trees = !!terrain && terrain.objectsNear(0, 0, 400).some((o) => /tree|pine|oak|birch|palm|bush/i.test(o.type))
    if (settings?.music) this.music.playFromScene(settings.music, settings.musicVolume)
    else this.music.sceneHasNoMusic()
    // Warm the sounds this scene will use, so their first play has no delay.
    const warm = new Set<string>()
    const ambience = sceneAmbience(environment, { mode, terrain: !!terrain, trees: this.trees })
    if (ambience) for (const b of AMBIENCES[ambience].beds) warm.add(b.sound)
    if (settings?.automatic) {
      for (const b of weatherSounds(environment)) warm.add(b.sound)
      if (hasCharacter) for (const s of [...SURFACES.map(footstepSound), 'builtin:jump', 'builtin:land']) warm.add(s)
    }
    void this.preload([...warm])
  }

  /** The scene's sound settings now (sliders change them live). */
  private settings() {
    return sceneSound(this.host.environment())
  }

  get automatic(): boolean {
    return !!this.settings()?.automatic
  }

  get ambience(): AmbienceChoice {
    return this.ambienceOverride ?? this.settings()?.ambience ?? 'none'
  }
  set ambience(value: AmbienceChoice) {
    if (!(AMBIENCE_CHOICES as readonly string[]).includes(value)) throw new TypeError(`game.sound.ambience is one of ${AMBIENCE_CHOICES.join(', ')}.`)
    this.ambienceOverride = value
  }

  private currentAmbience(environment: Environment): AmbienceId | null {
    const context = { mode: this.host.mode(), terrain: !!this.host.terrain(), trees: this.trees }
    if (this.ambienceOverride) {
      if (this.ambienceOverride === 'none') return null
      if (this.ambienceOverride === 'auto') return sceneAmbience({ ...environment, sound: { ...(environment as { sound?: object }).sound, ambience: 'auto' } } as Environment, context) ?? null
      return this.ambienceOverride
    }
    return sceneAmbience(environment, context)
  }

  // --- each frame ------------------------------------------------------------------

  update(dt: number): void {
    const engine = this.engine
    this.time += dt
    if (!engine) return
    this.placeEars()
    this.startEffectSounds()
    const environment = this.host.environment()
    const settings = sceneSound(environment)
    const sceneVolume = settings?.volume ?? 1
    // Ambience and weather beds.
    const want = new Map<string, number>()
    let ambience: AmbienceId | null = null
    if (environment && (settings || this.ambienceOverride)) {
      ambience = this.currentAmbience(environment)
      const level = (settings?.ambienceVolume ?? 0.6) * sceneVolume
      if (ambience) for (const b of AMBIENCES[ambience].beds) want.set(b.sound, Math.max(want.get(b.sound) ?? 0, b.volume * level))
      if (settings?.automatic) for (const b of weatherSounds(environment)) want.set(b.sound, Math.max(want.get(b.sound) ?? 0, b.volume * sceneVolume))
    }
    this.updateBeds(want)
    this.updateSpots(ambience, (settings?.ambienceVolume ?? 0.6) * sceneVolume)
    this.music.update(settings, dt)
    if (settings?.automatic) {
      this.updateCarried(sceneVolume)
      this.updateWater(dt, sceneVolume)
    } else if (this.carried.size || this.water) {
      for (const c of this.carried.values()) c.handle?.stop(0.4)
      this.carried.clear()
      this.water?.handle.stop(0.5)
      this.water = null
    }
    for (const s of this.spawned) {
      if (!s.alive() || !s.handle.playing) {
        if (s.handle.playing && !s.alive()) s.handle.stop(0.3)
        this.spawned.delete(s)
      }
    }
    for (const e of this.entities) e.update()
    this.updateFlash()
    engine.update(this.ears, dt)
  }

  private placeEars(): void {
    const camera = this.host.camera()
    camera.updateMatrixWorld()
    const mode = this.host.mode()
    const ears = this.ears
    ears.mode = mode
    camera.getWorldPosition(_cam)
    if (mode === '2d') {
      ears.position.copy(_cam)
      ears.cameraX = _cam.x
      ears.cameraY = _cam.y
      if (camera instanceof OrthographicCamera) {
        ears.halfWidth = Math.abs(camera.right - camera.left) / 2 / Math.max(1e-6, camera.zoom)
        ears.halfHeight = Math.abs(camera.top - camera.bottom) / 2 / Math.max(1e-6, camera.zoom)
      }
      return
    }
    _f.set(0, 0, -1).transformDirection(camera.matrixWorld)
    _u.set(0, 1, 0).transformDirection(camera.matrixWorld)
    ears.forward.copy(_f)
    ears.up.copy(_u)
    let at: Vector3 = _cam
    const listener = this.listener
    if (listener !== 'camera') {
      let target: Object3D | null = null
      if (listener !== 'auto') target = listener.object3D
      else {
        if (this.time - this.playerCheck > 1 || (this.player && (this.player.destroyed || !this.player.active))) {
          this.playerCheck = this.time
          this.player = this.host.player()
        }
        target = this.player?.active ? this.player.object3D : null
      }
      if (target) {
        target.getWorldPosition(_v)
        _v.y += listener === 'auto' ? 1.2 : 0
        // Too far from the camera (a cinematic shot), hear from the camera.
        if (listener !== 'auto' || _v.distanceTo(_cam) < 30) at = _v
      }
    }
    ears.position.copy(at)
  }

  private updateBeds(want: Map<string, number>): void {
    for (const [ref, bed] of this.beds) {
      if (!want.has(ref)) {
        bed.handle.stop(2.5)
        this.beds.delete(ref)
      }
    }
    for (const [ref, volume] of want) {
      const bed = this.beds.get(ref)
      if (bed) {
        if (Math.abs(bed.volume - volume) > 0.005) {
          bed.volume = volume
          bed.handle.fadeTo(volume, 1.5)
        }
        continue
      }
      // Ambience fades in, more slowly as the scene begins.
      const fadeIn = this.time - this.sceneStartedAt < 1 ? 2 : 3
      const handle = this.play(ref, { volume, group: 'ambience', loop: true, fadeIn }, null, { offsetRandom: true }) as SoundHandle | null
      if (handle) this.beds.set(ref, { handle, volume })
    }
  }

  private updateSpots(ambience: AmbienceId | null, level: number): void {
    if (ambience !== this.spotsFor) {
      this.spotsFor = ambience
      this.spots = ambience ? AMBIENCES[ambience].spots.map((spot) => ({ spot, next: this.time + MathUtils.randFloat(spot.every[0] * 0.3, spot.every[1]) })) : []
    }
    if (!(level > 0)) return
    for (const s of this.spots) {
      if (this.time < s.next) continue
      s.next = this.time + MathUtils.randFloat(s.spot.every[0], s.spot.every[1])
      const spot = s.spot
      if (spot.sound === 'builtin:thunder') {
        this.lightning(spot, level)
        continue
      }
      if (this.ears.mode === '3d') {
        const angle = Math.random() * Math.PI * 2
        const d = MathUtils.randFloat(spot.distance[0], spot.distance[1])
        const h = spot.height ? MathUtils.randFloat(spot.height[0], spot.height[1]) : 0
        const at = this.ears.position.clone().add(new Vector3(Math.sin(angle) * d, h, Math.cos(angle) * d))
        this.play(spot.sound, { at, volume: spot.volume * level, group: 'ambience', radius: Math.max(d * 1.6, spot.distance[1] * 1.3), muffle: false })
      } else this.play(spot.sound, { volume: spot.volume * level * 0.6, group: 'ambience' })
    }
  }

  /** Lightning strikes now (a flash, in 3D); its thunder arrives later by its distance (sound travels 343 m/s). */
  private lightning(spot: AmbienceSpot, level: number): void {
    const d = MathUtils.randFloat(spot.distance[0], spot.distance[1])
    const near = 1 - Math.min(1, (d - spot.distance[0]) / Math.max(1, spot.distance[1] - spot.distance[0]))
    if (this.ears.mode === '3d') this.flashes.push({ at: this.time, strength: 0.6 + near * 1.2 })
    // Thunder rolls from everywhere at once; nearer strikes are louder.
    this.play(spot.sound, { volume: spot.volume * level * (0.55 + 0.45 * near), group: 'ambience', delay: Math.min(4, d / 343) })
  }

  private readonly flashes: { at: number; strength: number }[] = []
  private flashLevel = 0

  /** A lightning flash: a bright stroke, a second flicker, then dark again. */
  private updateFlash(): void {
    let level = 0
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i]!
      const t = this.time - f.at
      if (t > 1) {
        this.flashes.splice(i, 1)
        continue
      }
      const first = t >= 0 ? Math.exp(-t / 0.06) : 0
      const second = t >= 0.13 ? 0.7 * Math.exp(-(t - 0.13) / 0.1) : 0
      level = Math.max(level, f.strength * Math.max(first, second))
    }
    if (Math.abs(level - this.flashLevel) > 1e-3 || (level === 0 && this.flashLevel !== 0)) {
      this.flashLevel = level
      this.host.flash?.(level)
    }
  }

  /** Effects carry their sound: loops follow the effect while it plays; one-shots play when it starts. */
  private updateCarried(sceneVolume: number): void {
    const seen = new Set<EffectCarrier>()
    for (const carrier of this.host.effectCarriers()) {
      seen.add(carrier)
      const effect = carrier.effect
      const component = carrier.components.effect as { sound?: boolean | string; soundVolume?: number; effect?: string } | undefined
      let entry = this.carried.get(carrier)
      const own = component?.sound
      const ref = own === false || !effect ? null : typeof own === 'string' ? soundRef(own) : this.effectSoundRef(effect.name)
      if (!entry) {
        entry = { handle: null, wasPlaying: false, ref }
        this.carried.set(carrier, entry)
      }
      if (entry.ref !== ref) {
        entry.handle?.stop(0.3)
        entry.handle = null
        entry.ref = ref
      }
      const playing = !!effect?.playing && carrier.active
      const volume = (component?.soundVolume ?? 1) * sceneVolume
      if (!ref) {
        entry.wasPlaying = playing
        continue
      }
      const loaded = this.assets.get(ref)
      if (loaded === undefined) {
        void this.assets.load(ref)
        continue
      }
      if (!loaded) continue
      if (loaded.doc.loop) {
        if (playing && !entry.handle?.playing) entry.handle = this.play(ref, { at: carrier, volume, fadeIn: 0.4 }, carrier, { offsetRandom: true }) as SoundHandle | null
        else if (!playing && entry.handle) {
          entry.handle.stop(0.5)
          entry.handle = null
        } else if (entry.handle && Math.abs(entry.handle.volume - volume) > 1e-3) entry.handle.volume = volume
      } else if (playing && !entry.wasPlaying) this.play(ref, { at: carrier, volume }, carrier)
      entry.wasPlaying = playing
    }
    for (const [carrier, entry] of this.carried) {
      if (!seen.has(carrier)) {
        entry.handle?.stop(0.3)
        this.carried.delete(carrier)
      }
    }
  }

  /** The sound an effect carries: a built-in's from the library, a project effect's `sound` field. */
  effectSoundRef(effect: string): string | null {
    if (isBuiltinEffect(effect)) return EFFECT_SOUNDS[effect.slice('builtin:'.length)] ?? null
    const own = this.host.effectSound(effect)
    return own ? soundRef(own) : null
  }

  /**
   * game.effects.spawn: the effect's sound plays where it appears (one-shots), or follows it while it
   * lasts (loops). It starts at the frame's end: when a behavior or game code plays the same sound
   * that frame (Pickup's coin with the coin-pickup effect, Health's hurt with the hurt effect), it is
   * heard once, whichever came first.
   */
  effectSpawned(effect: string, anchor: Object3D, alive: () => boolean): void {
    if (!this.automatic || !this.engine) return
    const ref = this.effectSoundRef(effect)
    if (!ref) return
    if (this.effectSounds.length > 64) this.effectSounds.shift()
    this.effectSounds.push({ ref: soundRef(ref), anchor, alive, at: this.time })
  }

  private startEffectSounds(): void {
    if (!this.effectSounds.length) return
    const volume = this.settings()?.volume ?? 1
    for (const s of this.effectSounds.splice(0)) {
      const played = this.lastPlayed.get(s.ref)
      if ((played !== undefined && played >= s.at - SAME_SOUND_WINDOW) || !s.alive()) continue
      const handle = this.playSound(s.ref, { at: { object3D: s.anchor }, volume })
      if (handle instanceof SoundHandle) this.spawned.add({ anchor: s.anchor, handle, alive: s.alive })
    }
  }

  /** Water laps near the terrain's shore: the nearest water within reach, louder the closer. */
  private updateWater(dt: number, sceneVolume: number): void {
    this.waterCheck -= dt
    if (this.waterCheck > 0) return
    this.waterCheck = 0.5
    const terrain = this.host.terrain()
    const level = terrain?.waterLevel
    if (!terrain || level === null || level === undefined || this.ears.mode !== '3d') {
      this.water?.handle.stop(1)
      this.water = null
      return
    }
    const ears = this.ears.position
    let best: Vector3 | null = null
    let bestD = Infinity
    for (const r of [4, 10, 18, 28]) {
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2 + r
        const x = ears.x + Math.sin(a) * r
        const z = ears.z + Math.cos(a) * r
        if (!terrain.contains(x, z)) continue
        if (terrain.heightAt(x, z) < level - 0.05) {
          if (r < bestD) {
            bestD = r
            best = new Vector3(x, level, z)
          }
        }
      }
      if (best) break
    }
    // Standing in the water: it laps right here.
    if (terrain.contains(ears.x, ears.z) && terrain.heightAt(ears.x, ears.z) < level) {
      best = new Vector3(ears.x, level, ears.z)
      bestD = 0
    }
    if (!best) {
      if (this.water) this.water.handle.fadeTo(0, 1.5)
      this.water = null
      return
    }
    const volume = 0.8 * sceneVolume
    if (!this.water || !this.water.handle.playing) {
      const handle = this.play('builtin:lapping', { at: best, volume, radius: 30, loop: true, fadeIn: 1.5, muffle: false }, null, { offsetRandom: true }) as SoundHandle | null
      if (handle) this.water = { handle, at: best, volume }
      return
    }
    // Move the lapping toward the nearest water (it glides: voices are placed every frame).
    this.water.at.lerp(best, 0.5)
    const v = this.water.handle.voice
    if (v) v.settings.position = this.water.at
  }

  // --- game.sound -----------------------------------------------------------------

  play(name: string, options: PlaySoundOptions = {}, owner: object | null = null, extra: { offsetRandom?: boolean } = {}): SoundInstance | null {
    if (this.engine) this.lastPlayed.set(soundRef(name), this.time)
    return this.playSound(name, options, owner, extra)
  }

  private warnOnce(message: string): void {
    if (this.warned.has(message)) return
    this.warned.add(message)
    this.host.warn(message)
  }

  private playSound(name: string, options: PlaySoundOptions = {}, owner: object | null = null, extra: { offsetRandom?: boolean } = {}): SoundInstance | null {
    if (!this.engine) return null
    const ref = soundRef(name)
    const handle = new SoundHandle(ref, (message) => this.warnOnce(message))
    const loaded = this.assets.get(ref)
    const asked = this.time
    const go = (sound: LoadedSound | null) => {
      if (!sound) {
        // What the editor is still rendering starts when it is ready, if it goes on: a late one-shot is wrong.
        if (!this.host.songUrl || !(isSong(ref) || this.assets.preparing(ref))) return handle.attach(null)
        const off = this.assets.subscribe(ref, (ready) => {
          if (ready || !handle.playing) off()
          if (ready && handle.playing) handle.attach(isSong(ref) || (options.loop ?? ready.doc.loop) ? this.start(ready, options, owner, extra) : null)
        })
        return
      }
      const loop = options.loop ?? sound.doc.loop
      // A one-shot that took long to render or load is skipped: late sounds feel wrong.
      if (!loop && this.time - asked > 0.35) return handle.attach(null)
      handle.attach(this.start(sound, options, owner, extra))
    }
    if (loaded !== undefined) go(loaded)
    else void this.assets.load(ref).then(go)
    return handle
  }

  private start(sound: LoadedSound, options: PlaySoundOptions, owner: object | null, extra: { offsetRandom?: boolean }): Voice | null {
    const engine = this.engine!
    const doc = sound.doc
    const loop = options.loop ?? doc.loop
    const { follow, position } = placeOf(options.at)
    const random = randomizePlay(doc.variation, Math.random)
    const rate = (options.pitch ?? 1) * random.rate
    const group: SoundGroup = options.group ?? doc.group
    const settings: VoiceSettings = {
      volume: doc.volume * (options.volume ?? 1),
      rate,
      variationRate: random.rate,
      loop,
      group,
      radius: options.radius ?? doc.radius,
      spatial: !!(follow || position),
      follow,
      position,
      fadeIn: Math.max(0, options.fadeIn ?? 0),
      delay: Math.max(0, options.delay ?? 0),
      muffle: options.muffle ?? true,
      priority: doc.priority as Priority,
      duck: doc.duck,
      owner,
      variationGain: random.gain,
      ...(options.sliders ? { sliders: options.sliders } : {}),
      offset: loop && extra.offsetRandom ? Math.random() * Math.max(0.1, sound.duration) : 0,
    }
    return engine.play(sound, settings)
  }

  footstep(at: SoundPlace, options: FootstepOptions = {}): Surface | null {
    const { follow, position } = placeOf(at)
    const p = position ?? (follow ? follow.getWorldPosition(new Vector3()) : null)
    if (!p) return null
    if (options.surface && !(SURFACES as readonly string[]).includes(options.surface)) throw new TypeError(`footstep surface is one of ${SURFACES.join(', ')}.`)
    const surface = options.surface ?? this.surfaceAt(p, options.by?.object3D ?? follow)
    if (!surface) return null
    this.play(footstepSound(surface), { at: p, volume: options.volume ?? 1 })
    return surface
  }

  surfaceAt(position: Vector3, ignore: Object3D | null = null): Surface | null {
    const terrain = this.host.terrain()
    if (terrain && this.host.mode() === '3d' && terrain.contains(position.x, position.z)) {
      const ground = terrain.heightAt(position.x, position.z)
      if (Math.abs(position.y - ground) < 0.8) {
        if (terrain.isUnderwater(new Vector3(position.x, ground + 0.05, position.z))) return 'water'
        return surfaceFromName(terrain.layerAt(position.x, position.z)) ?? 'grass'
      }
    }
    // 2D tilemaps: the tile under the feet says what it sounds like.
    if (this.host.mode() === '2d' && this.host.tileSurface) {
      const s = this.host.tileSurface(position.x, position.y - 0.05)
      if (s && (SURFACES as readonly string[]).includes(s)) return s as Surface
    }
    const origin = position.clone()
    origin.y += 0.5
    // 2D: a platform right under the feet; a top-down floor has nothing below in Y, so steps there are on plain ground.
    const flat = this.host.mode() === '2d'
    const hit = this.host.raycast(origin, DOWN, flat ? 0.9 : 2.5, ignore ? [ignore] : [])
    if (!hit) return flat ? 'dirt' : terrain ? 'grass' : null
    return surfaceOfEntity(hit.entity) ?? 'stone'
  }

  stopAll(fade = 0.2): void {
    this.engine?.stopAll(fade)
    this.beds.clear()
    this.music.forget()
  }

  async preload(names: readonly string[]): Promise<void> {
    if (!this.engine) return
    for (const name of names) await this.assets.load(soundRef(name))
  }

  get volumes(): Readonly<Record<SoundGroup | 'master', number>> {
    return this.engine ? { ...this.engine.volumes } : { master: 1, effects: 1, ambience: 1, music: 1, voices: 1, interface: 1 }
  }

  setVolume(group: SoundGroup | 'master', volume: number): void {
    if (group !== 'master' && !['effects', 'ambience', 'music', 'voices', 'interface'].includes(group)) throw new TypeError('game.sound.setVolume(group, volume): the group is master, effects, ambience, music, voices or interface.')
    this.engine?.setVolume(group, volume)
  }

  private _muted = false
  get muted(): boolean {
    return this._muted
  }
  set muted(value: boolean) {
    this._muted = !!value
    this.engine?.setMuted(this._muted)
  }

  get voices(): number {
    return this.engine?.realCount ?? 0
  }

  // --- the editor and the game loop ------------------------------------------------

  /** An object with a `sound` component (or whose code plays sounds): its player. */
  entitySound(entity: SoundEntity): EntitySound {
    const player = new EntitySound(this, entity)
    this.entities.add(player)
    return player
  }

  entityGone(player: EntitySound): void {
    player.dispose()
    this.entities.delete(player)
  }

  /** The editor paused Play: everything stops. */
  setPaused(paused: boolean): void {
    this.engine?.setPaused(paused)
  }

  /** The game paused itself (`game.pause()`): the world goes quiet and the music soft, under its menu. */
  setGamePaused(paused: boolean): void {
    this.engine?.setGamePaused(paused)
  }

  /** The editor's mute and volume. */
  setHost(muted: boolean, volume = 1): void {
    this.engine?.setHost(muted, volume)
  }

  private occluded(from: Vector3, to: Vector3, ignore: Object3D | null): boolean {
    const dir = _v.copy(to).sub(from)
    const d = dir.length()
    if (d < 1) return false
    dir.divideScalar(d)
    const skip: Object3D[] = []
    if (ignore) skip.push(ignore)
    if (this.player) skip.push(this.player.object3D)
    const hit = this.host.raycast(from.clone(), dir.clone(), d - 0.4, skip)
    return !!hit && hit.distance < d - 0.6
  }

  /** For the editor's stats and tests: what plays and what reaches the speakers. */
  stats(): { voices: number; virtual: number; rms: number; peak: number; state: string; music: string | null; ambience: AmbienceId | null } | null {
    const engine = this.engine
    if (!engine) return null
    const level = engine.outputLevel()
    let virtual = 0
    for (const v of engine.voices) if (v.state === 'virtual') virtual++
    const env = this.host.environment()
    return { voices: engine.realCount, virtual, rms: level.rms, peak: level.peak, state: engine.context.state, music: this.music.current, ambience: env ? this.currentAmbience(env) : null }
  }

  dispose(): void {
    for (const e of this.entities) e.dispose()
    this.entities.clear()
    this.engine?.dispose()
  }
}

/** A surface from what an object is made of: its material, its model, its name and tags. */
export function surfaceOfEntity(entity: SoundEntity | null): Surface | null {
  if (!entity) return null
  const c = entity.components as { mesh?: { material?: string }; model?: { file?: string }; sprite?: { image?: string }; surface?: { material?: string } }
  return surfaceFromName(c.mesh?.material) ?? surfaceFromName(c.surface?.material) ?? surfaceFromName(entity.tags.join(' ')) ?? surfaceFromName(entity.name) ?? surfaceFromName(c.model?.file) ?? surfaceFromName(c.sprite?.image)
}

/** `game.music`: one track at a time; a new one crossfades in over the old. */
export class MusicPlayer implements Music {
  private deck: { ref: string; handle: SoundHandle } | null = null
  private fromScene = false
  private _volume = 1
  private sceneVolume = 1
  /** What game code asked of this song so far: it holds when the song is still loading. */
  private layers = new Map<string, number>()
  private inSection: string | null = null
  private applied = false
  /** The stinger playing over the music, and how loud the music stays under it. */
  private stinger: { handle: SoundHandle; duck: number } | null = null

  constructor(private readonly system: SoundSystem) {}

  layer(name: string, level: number, fade = 1): void {
    const value = Number(level)
    if (typeof name !== 'string' || !name) throw new TypeError('game.music.layer(name, level): the name is one of the song\'s "layers".')
    if (!Number.isFinite(value)) throw new RangeError('game.music.layer(name, level): the level is 0 (off) to 1 (full).')
    const to = Math.min(1, Math.max(0, value))
    if (this.layers.get(name) === to) return
    this.layers.set(name, to)
    const voice = this.deck?.handle.voice
    if (voice && !voice.setSongLayer(name, to, Math.max(0, Number(fade) || 0))) this.unknown('layer', name, Object.keys(voice.sound.song?.layers ?? {}))
  }

  section(name: string | null): void {
    if (name !== null && (typeof name !== 'string' || !name)) throw new TypeError('game.music.section(name): the name is one of the song\'s "sections", or null to play on.')
    if (this.inSection === name) return
    this.inSection = name
    const voice = this.deck?.handle.voice
    if (voice && !voice.goToSection(name)) this.unknown('section', name ?? '', (voice.sound.song?.render.sections ?? []).map((s) => s.name))
  }

  private unknown(what: 'layer' | 'section', name: string, known: readonly string[]): void {
    this.system.host.warn(`game.music.${what}("${name}"): the music that plays (${this.current}) has no such ${what}${known.length ? ` (it has ${[...new Set(known)].join(', ')})` : ''}.`)
  }

  sting(name: string, options: StingOptions = {}): SoundInstance | null {
    this.stinger?.handle.stop(0.2)
    const handle = this.system.play(name, { group: 'music', loop: false, volume: Math.min(1, Math.max(0, options.volume ?? 1)) }) as SoundHandle | null
    this.stinger = handle ? { handle, duck: Math.min(1, Math.max(0, options.duck ?? 0.2)) } : null
    if (handle) this.deck?.handle.fadeTo(this.level(), 0.15)
    return handle
  }

  get current(): string | null {
    return this.deck?.ref ?? null
  }

  get volume(): number {
    return this._volume
  }
  set volume(v: number) {
    const value = Number(v)
    if (!Number.isFinite(value) || value < 0) throw new RangeError('game.music.volume is 0..1.')
    this._volume = Math.min(1, value)
    this.deck?.handle.fadeTo(this.level(), 0.3)
  }

  private level(): number {
    return this._volume * this.sceneVolume * (this.stinger?.duck ?? 1)
  }

  play(name: string, options: MusicOptions = {}): void {
    const ref = soundRef(name)
    if (options.volume !== undefined) this._volume = Math.min(1, Math.max(0, Number(options.volume) || 0))
    this.fromScene = false
    this.switchTo(ref, options.fade ?? 1.5, options.loop ?? true)
  }

  fadeTo(name: string, seconds = 2): void {
    this.play(name, { fade: seconds })
  }

  stop(fade = 1.5): void {
    this.deck?.handle.stop(Math.max(0, fade))
    this.deck = null
    this.layers.clear()
    this.inSection = null
    this.fromScene = false
  }

  /** The scene names its music: it plays (or keeps playing when it is already on). */
  playFromScene(ref: string, volume: number): void {
    this.sceneVolume = volume
    const wanted = soundRef(ref)
    if (this.deck?.ref === wanted) {
      this.deck.handle.fadeTo(this.level(), 1)
      this.fromScene = true
      return
    }
    this.switchTo(wanted, 2, true)
    this.fromScene = true
  }

  /** The new scene has no music: music the previous scene started fades out; music code started goes on. */
  sceneHasNoMusic(): void {
    if (this.fromScene) this.stop(2)
  }

  /** Each frame: the scene's music volume (a slider may move it). */
  update(settings: { musicVolume: number; volume: number } | null, _dt: number): void {
    if (this.stinger && !this.stinger.handle.playing) {
      this.stinger = null
      this.deck?.handle.fadeTo(this.level(), 1.2)
    }
    // Layers and sections asked for while the song was loading.
    const voice = this.deck?.handle.voice
    if (voice?.real && !this.applied) {
      this.applied = true
      for (const [name, level] of this.layers) voice.setSongLayer(name, level, 0)
      if (this.inSection !== null) voice.goToSection(this.inSection)
    }
    if (!settings || !this.fromScene) return
    const v = settings.musicVolume * settings.volume
    if (Math.abs(v - this.sceneVolume) > 0.005) {
      this.sceneVolume = v
      this.deck?.handle.fadeTo(this.level(), 0.4)
    }
  }

  forget(): void {
    this.deck = null
    this.fromScene = false
  }

  private switchTo(ref: string, fade: number, loop: boolean): void {
    if (this.deck?.ref === ref) {
      this.deck.handle.fadeTo(this.level(), Math.max(0.05, fade))
      return
    }
    this.deck?.handle.stop(Math.max(0.05, fade))
    if (this.deck) {
      this.layers.clear()
      this.inSection = null
    }
    this.applied = false
    const handle = this.system.play(ref, { group: 'music', loop, fadeIn: Math.max(0.01, fade), volume: this.level() }) as SoundHandle | null
    this.deck = handle ? { ref, handle } : null
  }
}
