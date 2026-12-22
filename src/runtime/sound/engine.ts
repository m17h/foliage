/**
 * The audio engine on Web Audio, the same in Play and in exported games.
 *
 *   voice: source -> volume/fade gain -> air filter -> panner -> group
 *   groups (effects, ambience, music, voices, interface) -> master -> host
 *   (the editor's mute) -> limiter -> soft clip -> analyser -> speakers
 *
 * Voices in the world are placed every frame: how loud at their distance
 * from the ears, how dull through the air and behind walls (a raycast now
 * and then), where left to right (3D panner turned like the camera; 2D by
 * screen position). At most `maxVoices` play at once: the one that
 * deserves it least gives way (priority, how loud it is heard, age); loops
 * that are too far to hear, or that gave way, wait silently ("virtual") and
 * come back in step, as if they had played all along. Music and ambience
 * dip under ducking sounds. Browsers start audio only after the first input:
 * the engine resumes on the first key, click or touch, and one-shots asked
 * for before that are skipped (loops and music start then).
 */
import { Vector3, type Object3D } from 'three'
import type { SoundGroup } from '@shared/sound/format'
import { SOUND_GROUPS } from '@shared/sound/format'
import type { LoadedSound } from './assets'
import { LiveSource } from './live'
import { SongSource } from './song'
import { airCutoff, chooseVictim, DEFAULT_VOLUMES, distanceGain, groupLevel, muffleGain, offscreenDistance, pan2d, pickVariant, stepDuck, type GroupVolumes, type Priority } from './mixer'

const _p = new Vector3()

export interface Ears {
  mode: '3d' | '2d'
  /** Where distances are measured from. */
  position: Vector3
  /** Where the listener faces and which way is up (3D). */
  forward: Vector3
  up: Vector3
  /** 2D: the visible area (camera center and half size, world units). */
  cameraX: number
  cameraY: number
  halfWidth: number
  halfHeight: number
}

export interface VoiceSettings {
  volume: number
  rate: number
  /** The random part of `rate` (the variation of this play). */
  variationRate: number
  loop: boolean
  group: SoundGroup
  radius: number
  /** Placed in the world (false: heard everywhere at the same level). */
  spatial: boolean
  follow: Object3D | null
  position: Vector3 | null
  fadeIn: number
  delay: number
  muffle: boolean
  priority: Priority
  duck: boolean
  /** Who asked (an entity), so its sounds can be stopped together. */
  owner: object | null
  /** Random gain of this play (variation). */
  variationGain: number
  /** Start this far into the sound (loops: a random phase so copies do not play in step). */
  offset: number
  /** Values of the sound's live slider, by name. */
  sliders?: Record<string, number>
}

type State = 'waiting' | 'playing' | 'virtual' | 'stopped'

let voiceIds = 0

export class Voice {
  readonly id = ++voiceIds
  state: State = 'waiting'
  /** Context time the sound's timeline started at (loops come back in step from it). */
  private startTime = 0
  private source: AudioBufferSourceNode | null = null
  private song: SongSource | null = null
  private stepped: LiveSource | null = null
  /** The live slider's value. */
  private value: number
  /** Layers raised or lowered so far, kept when the song stops and comes back. */
  private layers: Record<string, number> | null = null
  private media: HTMLAudioElement | null = null
  private mediaNode: MediaElementAudioSourceNode | null = null
  readonly out: GainNode
  private readonly filter: BiquadFilterNode | null
  private readonly panner: PannerNode | StereoPannerNode | null
  private userVolume: number
  private volumeFrom = 0
  private volumeTo = 0
  private volumeT = 1
  private volumeSeconds = 0
  /** How loud it is heard now (0..1+), for stealing and virtual voices. */
  audibility = 1
  /** 0 clear .. 1 fully behind a wall (smoothed). */
  muffled = 0
  muffleTarget = 0
  /** Seconds since it was asked for. */
  age = 0
  readonly variant: number
  private stopAt = Infinity
  private readonly created: number
  /** Placed since it last started (the first placement jumps, later ones glide). */
  private placed = false

  constructor(
    readonly engine: AudioEngine,
    public sound: LoadedSound,
    readonly settings: VoiceSettings,
    variant: number,
  ) {
    const ctx = engine.context
    this.variant = variant
    this.created = ctx.currentTime
    this.startTime = ctx.currentTime + settings.delay - settings.offset
    this.userVolume = 1
    this.value = this.startValue()
    this.out = ctx.createGain()
    this.out.gain.value = 0
    let last: AudioNode = this.out
    if (settings.spatial) {
      this.filter = ctx.createBiquadFilter()
      this.filter.type = 'lowpass'
      this.filter.frequency.value = 20000
      this.filter.Q.value = 0.5
      this.out.connect(this.filter)
      last = this.filter
      if (engine.mode === '3d') {
        const p = ctx.createPanner()
        p.panningModel = 'equalpower'
        p.distanceModel = 'linear'
        p.rolloffFactor = 0
        p.refDistance = 1
        p.maxDistance = 100000
        this.panner = p
      } else this.panner = ctx.createStereoPanner()
      last.connect(this.panner)
      last = this.panner
    } else {
      this.filter = null
      this.panner = null
    }
    last.connect(engine.bus(settings.group))
    if (settings.fadeIn > 0) {
      this.volumeFrom = 0
      this.volumeTo = 1
      this.volumeT = 0
      this.volumeSeconds = settings.fadeIn
    }
  }

  get ref(): string {
    return this.sound.ref
  }

  get duration(): number {
    if (this.sound.song) return this.sound.duration / Math.max(0.01, this.settings.rate)
    const buffer = this.sound.buffers[this.variant]
    return buffer ? buffer.duration / Math.max(0.01, this.settings.rate) : Infinity
  }

  private startValue(): number {
    const { live } = this.sound
    if (!live) return 0
    const asked = Object.entries(this.settings.sliders ?? {}).find(([name]) => name.toLowerCase() === live.slider.toLowerCase())?.[1]
    return Number.isFinite(asked) ? asked! : live.value
  }

  /** Moves the sound's live slider; false when it has none by that name. */
  setSlider(name: string, value: number): boolean {
    const { live } = this.sound
    if (!live || live.slider.toLowerCase() !== name.toLowerCase()) return false
    this.value = value
    this.settings.sliders = { ...this.settings.sliders, [live.slider]: value }
    this.stepped?.set(value)
    return true
  }

  /** A live slider called "distance" follows how far away it is heard: its lowest value at the ears, its highest where the sound ends. */
  private hearFrom(share: number): void {
    const { live } = this.sound
    if (live?.slider === 'distance' && this.settings.sliders?.distance === undefined) {
      this.value = live.min + (live.max - live.min) * Math.min(1, Math.max(0, share))
      this.stepped?.set(this.value)
    }
  }

  private near(radius: number): number | undefined {
    const { near } = this.sound.doc
    return near === undefined ? undefined : Math.max(0.1, Math.min(near, radius / 2))
  }

  get volume(): number {
    return this.userVolume
  }
  set volume(v: number) {
    const value = Number(v)
    if (!Number.isFinite(value) || value < 0) throw new RangeError('sound.volume must be 0 or more.')
    this.userVolume = Math.min(2, value)
  }

  get pitch(): number {
    return this.settings.rate
  }
  set pitch(v: number) {
    const value = Number(v)
    if (!Number.isFinite(value) || value <= 0) throw new RangeError('sound.pitch must be more than 0.')
    this.settings.rate = Math.min(4, Math.max(0.05, value))
    this.song?.setRate(this.settings.rate)
    this.stepped?.setRate(this.settings.rate)
    if (this.source) this.source.playbackRate.setTargetAtTime(this.settings.rate, this.engine.context.currentTime, 0.02)
    if (this.media) this.media.playbackRate = this.settings.rate
  }

  get playing(): boolean {
    return this.state !== 'stopped'
  }

  /** True when it really makes sound now. */
  get real(): boolean {
    return this.state === 'playing'
  }

  fadeTo(volume: number, seconds: number): void {
    const v = Math.min(2, Math.max(0, Number(volume) || 0))
    this.volumeFrom = this.currentFade()
    this.volumeTo = v / Math.max(1e-6, this.userVolume || 1)
    if (this.userVolume === 0) {
      this.userVolume = v
      this.volumeTo = 1
    }
    this.volumeT = 0
    this.volumeSeconds = Math.max(0.001, Number(seconds) || 0)
  }

  private currentFade(): number {
    if (this.volumeT >= 1) return this.volumeTo || 1
    return this.volumeFrom + (this.volumeTo - this.volumeFrom) * this.volumeT
  }

  stop(fade = 0.05): void {
    if (this.state === 'stopped') return
    if (this.state !== 'playing' || fade <= 0) {
      this.finish()
      return
    }
    const now = this.engine.context.currentTime
    const g = this.out.gain
    g.cancelScheduledValues(now)
    g.setValueAtTime(g.value, now)
    g.linearRampToValueAtTime(0, now + fade)
    this.stopAt = now + fade
    this.state = 'stopped'
    this.engine.released(this)
    const media = this.media
    setTimeout(() => this.release(), (fade + 0.05) * 1000)
    if (media) setTimeout(() => media.pause(), fade * 1000)
  }

  private finish(): void {
    const was = this.state
    this.state = 'stopped'
    this.release()
    if (was !== 'stopped') this.engine.released(this)
  }

  /** Starts making sound (from `waiting` or `virtual`). */
  start(): void {
    const ctx = this.engine.context
    const now = ctx.currentTime
    this.state = 'playing'
    this.placed = false
    if (this.sound.streamUrl) {
      if (!this.media) {
        const media = new Audio()
        media.crossOrigin = 'anonymous'
        media.src = this.sound.streamUrl
        media.loop = this.settings.loop
        media.preload = 'auto'
        this.media = media
        this.mediaNode = ctx.createMediaElementSource(media)
        this.mediaNode.connect(this.out)
        media.addEventListener('ended', () => {
          if (!this.settings.loop) this.finish()
        })
      }
      this.media.playbackRate = this.settings.rate
      void this.media.play().catch(() => {})
      return
    }
    if (this.sound.song) {
      const elapsed = (now - this.startTime) * this.settings.rate
      if (!this.settings.loop && elapsed >= this.sound.duration) {
        this.finish()
        return
      }
      this.startSong(elapsed)
      return
    }
    const buffer = this.sound.buffers[this.variant]
    if (!buffer) {
      this.finish()
      return
    }
    let offset = 0
    if (this.settings.loop) offset = (((now - this.startTime) * this.settings.rate) % buffer.duration + buffer.duration) % buffer.duration
    else offset = Math.max(0, (now - this.startTime) * this.settings.rate)
    if (!this.settings.loop && offset >= buffer.duration) {
      this.finish()
      return
    }
    if (this.sound.live) {
      const stepped = new LiveSource(ctx, this.sound.live, this.variant, this.out, this.settings.loop, this.value, this.settings.rate)
      stepped.onended = () => {
        if (this.stepped === stepped && !this.settings.loop) this.finish()
      }
      stepped.start(now, offset)
      this.stepped = stepped
      return
    }
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = this.settings.loop
    source.playbackRate.value = this.settings.rate
    source.connect(this.out)
    source.onended = () => {
      if (this.source === source && !this.settings.loop) this.finish()
    }
    source.start(now, offset)
    this.source = source
  }

  private startSong(position: number): void {
    const audio = this.sound.song!
    this.layers ??= { ...audio.layers }
    const song = new SongSource(this.engine.context, audio, this.out, this.settings.loop, this.layers)
    song.onended = () => {
      if (this.song === song) this.finish()
    }
    song.start(this.engine.context.currentTime + 0.01, position, this.settings.rate)
    this.song = song
  }

  /** Where a song is now, in its own seconds (null: not a song, or not playing). */
  get songPosition(): number | null {
    return this.song?.position ?? null
  }

  /** Seconds into the sound heard now (null: it makes no sound). */
  get position(): number | null {
    if (this.song) return this.song.position
    if (this.media) return this.media.currentTime
    if (!this.source && !this.stepped) return null
    const at = Math.max(0, (this.engine.context.currentTime - this.startTime) * this.settings.rate)
    const length = this.sound.buffers[this.variant]?.duration || 1
    return this.settings.loop ? at % length : Math.min(at, length)
  }

  /** Goes on from `position` seconds into the sound. */
  seek(position: number): void {
    if (this.state !== 'playing') return
    if (this.song) return this.seekSong(position)
    if (this.media) {
      this.media.currentTime = position
      return
    }
    this.stopSource()
    this.startTime = this.engine.context.currentTime - position / this.settings.rate
    this.start()
  }

  /** Moves the song to a place in it. */
  seekSong(position: number): void {
    if (!this.song) return
    this.song.stop()
    this.startSong(position)
    this.startTime = this.engine.context.currentTime - position / this.settings.rate
  }

  /** Raises or lowers a layer of the song; false when it has none by that name. */
  setSongLayer(name: string, level: number, seconds: number): boolean {
    return this.song?.setLayer(name, level, seconds) ?? false
  }

  /** Moves the song to a section at the next bar (null: plays on through all of it). */
  goToSection(name: string | null): boolean {
    return this.song?.goTo(name) ?? false
  }

  /** The song's file changed: the new version takes over where the old one is. */
  replaceSong(sound: LoadedSound): void {
    const before = this.sound
    this.sound = sound
    if (!sound.song && !before.song && this.state === 'playing' && this.settings.loop && sound.buffers[this.variant] && !this.media) {
      const at = this.position ?? 0
      this.value = this.startValue()
      this.stopSource()
      this.startTime = this.engine.context.currentTime - at / this.settings.rate
      this.start()
      return
    }
    if (!this.song || !sound.song || !before.song) return
    const progress = this.song.position / Math.max(0.001, before.song.render.barSeconds)
    const section = this.song.section
    this.song.stop()
    this.layers = Object.fromEntries(Object.entries(sound.song.layers).map(([name, level]) => [name, this.layers?.[name] ?? level]))
    const position = Math.min(progress * sound.song.render.barSeconds, sound.duration)
    this.startSong(position)
    this.startTime = this.engine.context.currentTime - position / this.settings.rate
    if (section) this.song.goTo(section)
  }

  /** Stops making sound but keeps its place in time (loops too far to hear, or that gave way). */
  pauseVirtual(): void {
    if (this.state !== 'playing') return
    if (!this.settings.loop) {
      this.finish()
      return
    }
    this.state = 'virtual'
    this.stopSource()
    this.media?.pause()
  }

  private stopSource(): void {
    this.song?.stop()
    this.song = null
    this.stepped?.stop()
    this.stepped = null
    const s = this.source
    this.source = null
    if (!s) return
    s.onended = null
    try {
      s.stop()
    } catch {
      // Not started.
    }
    s.disconnect()
  }

  private release(): void {
    this.stopSource()
    if (this.media) {
      this.media.pause()
      this.media.removeAttribute('src')
      this.media.load()
      this.media = null
    }
    this.mediaNode?.disconnect()
    this.mediaNode = null
    this.out.disconnect()
    this.filter?.disconnect()
    this.panner?.disconnect()
  }

  /** Pauses streamed audio with the game (buffers stop with the context). */
  setPaused(paused: boolean): void {
    if (!this.media || this.state !== 'playing') return
    if (paused) this.media.pause()
    else void this.media.play().catch(() => {})
  }

  /** Where the voice is (world), or null when it has no place. */
  where(target: Vector3): Vector3 | null {
    const s = this.settings
    if (s.follow) return s.follow.getWorldPosition(target)
    return s.position ? target.copy(s.position) : null
  }

  /** Places the voice for these ears; returns how loud it is heard (before group volumes). */
  update(ears: Ears, dt: number): number {
    const s = this.settings
    this.age += dt
    this.song?.update()
    if (this.volumeT < 1) {
      this.volumeT = Math.min(1, this.volumeT + dt / this.volumeSeconds)
      if (this.volumeT >= 1 && this.volumeTo <= 0.0001 && this.state !== 'stopped') {
        this.stop(0.02)
        return 0
      }
    }
    const fade = this.currentFade()
    let distanceLevel = 1
    if (s.spatial) {
      const at = this.where(_p)
      if (at) {
        this.muffled += (this.muffleTarget - this.muffled) * Math.min(1, dt / 0.15)
        if (ears.mode === '3d') {
          const d = at.distanceTo(ears.position)
          this.hearFrom(d / s.radius)
          distanceLevel = distanceGain(d, s.radius, this.near(s.radius)) * (s.muffle ? muffleGain(this.muffled) : 1)
          if (this.state === 'playing' && this.panner instanceof PannerNode) {
            const t = this.engine.context.currentTime
            glide(this.panner.positionX, at.x, t, 0.015, this.placed)
            glide(this.panner.positionY, at.y, t, 0.015, this.placed)
            glide(this.panner.positionZ, at.z, t, 0.015, this.placed)
            glide(this.filter!.frequency, airCutoff(d, s.radius, s.muffle ? this.muffled : 0), t, 0.05, this.placed)
          }
        } else {
          const d = offscreenDistance(at.x, at.y, ears.cameraX, ears.cameraY, ears.halfWidth, ears.halfHeight)
          this.hearFrom(d / s.radius)
          distanceLevel = distanceGain(d, s.radius, this.near(s.radius))
          if (this.state === 'playing' && this.panner instanceof StereoPannerNode) {
            const t = this.engine.context.currentTime
            glide(this.panner.pan, pan2d(at.x, ears.cameraX, ears.halfWidth), t, 0.02, this.placed)
            glide(this.filter!.frequency, airCutoff(d, s.radius), t, 0.05, this.placed)
          }
        }
      }
    }
    const level = s.volume * s.variationGain * this.userVolume * fade * distanceLevel
    this.audibility = Math.min(1, level * groupLevel(this.engine.volumes, s.group, 1))
    if (this.state === 'playing' && this.stopAt === Infinity) {
      const t = this.engine.context.currentTime
      // A fresh one-shot starts at its level (its attack is the sound); loops coming back and fade-ins glide up.
      const snap = !this.placed && !s.loop && s.fadeIn <= 0
      glide(this.out.gain, level, t, 0.025, !snap)
      this.placed = true
    }
    return level
  }

  /** Seconds since it really started (for tests and stats). */
  get elapsed(): number {
    return this.engine.context.currentTime - this.created
  }
}

export interface EngineOptions {
  /** Is there something between these two points (walls, terrain)? Asked for a few voices each frame. */
  occluded?(from: Vector3, to: Vector3, ignore: Object3D | null): boolean
  warn?(message: string): void
}

export class AudioEngine {
  readonly context: AudioContext
  readonly volumes: GroupVolumes = { ...DEFAULT_VOLUMES }
  mode: '3d' | '2d' = '3d'
  maxVoices = 32
  private readonly groups = new Map<SoundGroup, GainNode>()
  private readonly master: GainNode
  private readonly host: GainNode
  private readonly limiter: DynamicsCompressorNode
  readonly analyser: AnalyserNode
  readonly voices = new Set<Voice>()
  private duck = 1
  private muted = false
  private hostVolume = 1
  private paused = false
  /** The game paused itself (`game.pause()`): the world is quiet, the music soft (mixer PAUSED_LEVELS). */
  private gamePaused = false
  private unlockedByInput = false
  private occlusionCursor = 0
  private disposers: (() => void)[] = []
  private readonly lastPlayed = new Map<string, number>()
  private readonly lastVariant = new Map<string, number>()
  private readonly random: () => number

  constructor(private readonly options: EngineOptions = {}, random: () => number = Math.random) {
    this.random = random
    const Ctor = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) throw new Error('This browser has no Web Audio.')
    this.context = new Ctor({ latencyHint: 'interactive' })
    const ctx = this.context
    this.master = ctx.createGain()
    this.host = ctx.createGain()
    this.limiter = ctx.createDynamicsCompressor()
    // A limiter: transparent below -6 dBFS, holding peaks under 0 dBFS together with the soft clip after it.
    this.limiter.threshold.value = -6
    this.limiter.knee.value = 4
    this.limiter.ratio.value = 20
    this.limiter.attack.value = 0.002
    this.limiter.release.value = 0.15
    const clip = ctx.createWaveShaper()
    clip.curve = softClipCurve()
    clip.oversample = 'none'
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 2048
    for (const group of SOUND_GROUPS) {
      const g = ctx.createGain()
      g.connect(this.master)
      this.groups.set(group, g)
    }
    this.master.connect(this.host)
    this.host.connect(this.limiter)
    this.limiter.connect(clip)
    clip.connect(this.analyser)
    this.analyser.connect(ctx.destination)
    this.applyGroups()
    this.watchUnlock()
  }

  /** The audio was blocked until the first input (browsers); false once it runs. */
  get waitingForInput(): boolean {
    return this.context.state === 'suspended' && !this.paused
  }

  bus(group: SoundGroup): GainNode {
    return this.groups.get(group)!
  }

  setVolume(group: SoundGroup | 'master', volume: number): void {
    const v = Number(volume)
    if (!Number.isFinite(v)) throw new TypeError('A volume is a number from 0 to 1.')
    this.volumes[group] = Math.min(1, Math.max(0, v))
    this.applyGroups()
  }

  /** The editor's mute and volume for previews and Play (outside the game's own settings). */
  setHost(muted: boolean, volume = 1): void {
    this.muted = muted
    this.hostVolume = Math.min(1, Math.max(0, volume))
    this.host.gain.setTargetAtTime(muted ? 0 : this.hostVolume, this.context.currentTime, 0.02)
  }

  get hostMuted(): boolean {
    return this.muted
  }

  /** The game's own mute (`game.sound.muted`). */
  setMuted(muted: boolean): void {
    this.master.gain.setTargetAtTime(muted ? 0 : 1, this.context.currentTime, 0.02)
  }

  private applyGroups(): void {
    const t = this.context.currentTime
    for (const [group, node] of this.groups) node.gain.setTargetAtTime(groupLevel(this.volumes, group, this.duck, this.gamePaused), t, 0.03)
  }

  /** The game paused itself (a pause menu): quiets the world and softens the music, without stopping anything. */
  setGamePaused(paused: boolean): void {
    if (this.gamePaused === paused) return
    this.gamePaused = paused
    this.applyGroups()
  }

  /** Pauses everything with the game (and resumes it). */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return
    this.paused = paused
    for (const v of this.voices) v.setPaused(paused)
    if (paused) void this.context.suspend().catch(() => {})
    else if (this.unlockedByInput || this.context.state !== 'suspended' || navigatorAllowsAudio()) void this.context.resume().catch(() => {})
  }

  private watchUnlock(): void {
    if (this.context.state === 'running') {
      this.unlockedByInput = true
      return
    }
    // Electron and pages the user already touched start running by themselves.
    void this.context.resume().then(() => {
      if (this.context.state === 'running') this.unlockedByInput = true
    }).catch(() => {})
    const unlock = () => {
      this.unlockedByInput = true
      if (!this.paused) void this.context.resume().catch(() => {})
      for (const d of this.disposers) d()
      this.disposers = []
    }
    for (const type of ['pointerdown', 'keydown', 'touchstart', 'mousedown'] as const) {
      window.addEventListener(type, unlock, { capture: true, passive: true })
      this.disposers.push(() => window.removeEventListener(type, unlock, { capture: true }))
    }
  }

  /** Real voices (making sound). */
  get realCount(): number {
    let n = 0
    for (const v of this.voices) if (v.real) n++
    return n
  }

  /**
   * Plays a loaded sound. Returns null when it should not play now: before the
   * first input (one-shots), during its cooldown, or when every voice is taken
   * by more important sounds (one-shots; loops wait instead).
   */
  play(sound: LoadedSound, settings: VoiceSettings): Voice | null {
    const doc = sound.doc
    const now = this.context.currentTime
    if (!settings.loop && this.waitingForInput) return null
    if (doc.cooldown > 0) {
      const last = this.lastPlayed.get(sound.ref) ?? -Infinity
      if (now - last < doc.cooldown) return null
    }
    this.lastPlayed.set(sound.ref, now)
    // At most maxInstances of one sound: the oldest stops.
    const same = [...this.voices].filter((v) => v.ref === sound.ref && v.playing)
    if (same.length >= doc.maxInstances) {
      same.sort((a, b) => b.age - a.age)
      for (let i = 0; i <= same.length - doc.maxInstances; i++) same[i]!.stop(0.05)
    }
    const count = Math.max(1, sound.buffers.length)
    const variant = pickVariant(count, this.lastVariant.get(sound.ref) ?? -1, this.random)
    this.lastVariant.set(sound.ref, variant)
    const voice = new Voice(this, sound, settings, variant)
    this.voices.add(voice)
    if (settings.delay > 0) {
      setTimeout(() => {
        if (voice.state === 'waiting') this.realize(voice)
      }, settings.delay * 1000)
    } else this.realize(voice)
    return voice.state === 'stopped' ? null : voice
  }

  /** Makes a voice sound, stealing from a less deserving one when all are taken. */
  private realize(voice: Voice, returning = false): void {
    const ears = this.ears
    if (ears) voice.update(ears, 0)
    // Spatial loops too far to hear wait silently from the start.
    if (voice.settings.loop && voice.settings.spatial && ears && voice.audibility < 0.0005 && !returning) {
      voice.state = 'virtual'
      return
    }
    if (this.realCount >= this.maxVoices) {
      const reals = [...this.voices].filter((v) => v.real && v !== voice)
      const victim = chooseVictim(
        reals.map((v) => ({ priority: v.settings.priority, audibility: v.audibility, playedFor: v.age, loop: v.settings.loop })),
        { priority: voice.settings.priority, audibility: voice.audibility, playedFor: 0, loop: voice.settings.loop },
        returning ? 0.4 : 0,
      )
      if (victim < 0) {
        if (voice.settings.loop) voice.state = 'virtual'
        else voice.stop(0)
        return
      }
      const v = reals[victim]!
      if (v.settings.loop) v.pauseVirtual()
      else v.stop(0.03)
    }
    voice.start()
    if (ears) voice.update(ears, 0)
  }

  /** The ears of the last frame (new voices are placed with them at once). */
  private ears: Ears | null = null

  released(voice: Voice): void {
    this.voices.delete(voice)
  }

  stopAll(fade = 0.1, filter?: (v: Voice) => boolean): void {
    for (const v of [...this.voices]) if (!filter || filter(v)) v.stop(fade)
  }

  /** Each frame: place voices, wake or quiet far loops, ducking, a few occlusion checks. */
  update(ears: Ears, dt: number): void {
    const ctx = this.context
    if (this.paused) return
    this.mode = ears.mode
    this.ears = ears
    const listener = ctx.listener
    if (ears.mode === '3d') {
      const t = ctx.currentTime
      if (listener.positionX) {
        listener.positionX.setTargetAtTime(ears.position.x, t, 0.015)
        listener.positionY.setTargetAtTime(ears.position.y, t, 0.015)
        listener.positionZ.setTargetAtTime(ears.position.z, t, 0.015)
        listener.forwardX.setTargetAtTime(ears.forward.x, t, 0.015)
        listener.forwardY.setTargetAtTime(ears.forward.y, t, 0.015)
        listener.forwardZ.setTargetAtTime(ears.forward.z, t, 0.015)
        listener.upX.setTargetAtTime(ears.up.x, t, 0.015)
        listener.upY.setTargetAtTime(ears.up.y, t, 0.015)
        listener.upZ.setTargetAtTime(ears.up.z, t, 0.015)
      } else {
        // Older engines without listener parameters.
        const old = listener as unknown as { setPosition(x: number, y: number, z: number): void; setOrientation(...v: number[]): void }
        old.setPosition(ears.position.x, ears.position.y, ears.position.z)
        old.setOrientation(ears.forward.x, ears.forward.y, ears.forward.z, ears.up.x, ears.up.y, ears.up.z)
      }
    }
    let ducking = false
    const list = [...this.voices]
    for (const voice of list) {
      if (voice.state === 'stopped' || voice.state === 'waiting') continue
      const level = voice.update(ears, dt)
      if (voice.settings.duck && voice.real && !voice.settings.loop) ducking = true
      if (voice.settings.loop) {
        if (voice.real && voice.settings.spatial && level < 0.0004) voice.pauseVirtual()
        else if (voice.state === 'virtual' && level > 0.001) this.realize(voice, true)
      }
    }
    const duck = stepDuck(this.duck, ducking, dt)
    if (Math.abs(duck - this.duck) > 1e-4) {
      this.duck = duck
      this.applyGroups()
    }
    this.checkOcclusion(ears, list)
  }

  /** Up to four raycasts a frame, round-robin over voices that can be muffled. */
  private checkOcclusion(ears: Ears, list: Voice[]): void {
    const occluded = this.options.occluded
    if (!occluded || ears.mode !== '3d') return
    const candidates = list.filter((v) => v.real && v.settings.spatial && v.settings.muffle && v.audibility > 0.002)
    if (!candidates.length) return
    for (let k = 0; k < Math.min(4, candidates.length); k++) {
      const v = candidates[(this.occlusionCursor + k) % candidates.length]!
      const at = v.where(_p)
      if (!at) continue
      v.muffleTarget = occluded(ears.position, at.clone(), v.settings.follow) ? 1 : 0
    }
    this.occlusionCursor = (this.occlusionCursor + 4) % Math.max(1, candidates.length)
  }

  /** The output right now: RMS and peak, dBFS (what reaches the speakers, after the limiter). */
  outputLevel(): { rms: number; peak: number } {
    const data = new Float32Array(this.analyser.fftSize)
    this.analyser.getFloatTimeDomainData(data)
    let sum = 0
    let peak = 0
    for (let i = 0; i < data.length; i++) {
      sum += data[i]! * data[i]!
      peak = Math.max(peak, Math.abs(data[i]!))
    }
    const db = (v: number) => (v > 1e-6 ? Math.round(20 * Math.log10(v) * 10) / 10 : -120)
    return { rms: db(Math.sqrt(sum / data.length)), peak: db(peak) }
  }

  dispose(): void {
    for (const d of this.disposers) d()
    this.disposers = []
    for (const v of [...this.voices]) v.stop(0)
    void this.context.close().catch(() => {})
  }
}

/** Sets an audio parameter: at once, or gliding toward the value. */
function glide(param: AudioParam, value: number, time: number, tau: number, smooth: boolean): void {
  if (!Number.isFinite(value)) return
  if (smooth) param.setTargetAtTime(value, time, tau)
  else {
    param.cancelScheduledValues(time)
    param.setValueAtTime(value, time)
  }
}

/** Linear up to 0.8, then a gentle curve that never passes 1. */
function softClipCurve(): Float32Array<ArrayBuffer> {
  const n = 2048
  const curve = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1
    const a = Math.abs(x)
    const y = a <= 0.8 ? a : 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2)
    curve[i] = Math.sign(x) * y
  }
  return curve
}

/** Electron (and pages with user activation) let audio start without a gesture. */
function navigatorAllowsAudio(): boolean {
  const nav = (globalThis as { navigator?: { userActivation?: { hasBeenActive?: boolean } } }).navigator
  return !!nav?.userActivation?.hasBeenActive
}
