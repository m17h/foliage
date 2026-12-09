/**
 * Sequences at runtime: `game.sequence(object)` plays a Sequence object's
 * timeline (its `sequence` component, shared/sequence). The values at each
 * moment come from the same pure evaluation the editor's preview uses
 * (shared/sequence/evaluate.ts), so what the user scrubbed is what plays.
 *
 * Time: game time (stands still while the game is paused). Moving, turning
 * or sizing an object with a physics body happens in the physics steps,
 * before `fixedUpdate`, the way tweens and MovingPlatform move bodies:
 * kinematic bodies go through their next kinematic pose (riders are
 * carried, drawn smoothly), dynamic and static ones are held kinematic while
 * the sequence plays (tween.ts `holdBody`). Everything else (lights, colors,
 * the camera, the fade, cues) happens once a frame after `lateUpdate`, so a
 * camera the sequence drives wins over follow-camera behaviors.
 *
 * Objects a track names that are missing (removed, renamed id) are skipped
 * with one warning; nothing breaks. Running tweens of a value a sequence
 * takes over stop.
 */
import { Euler, Vector3, type Color, type Material, type Quaternion } from 'three'
import type { Entity, Game } from './api'
import type { SequencePlayer, SequencePlayOptions, SequenceStopAt } from './sequence-api'
import type { Tweens } from './tween'
import {
  isValueProperty,
  PROPERTY_INFO,
  SEQUENCE_KEY,
  sequenceLength,
  sequenceOf,
  type SequenceComponent,
  type SequenceKey,
  type SequenceTrack,
} from '@shared/sequence/format'
import { clipAt, fullValue, keysPassed, shotAt, valueAt, type FullValue, type Vec3 } from '@shared/sequence/evaluate'
import { fire, runLink } from './gameplay/kit'
import { holdPlayer } from './gameplay/dialog'

const DEG = Math.PI / 180
const _v = new Vector3()
const _e = new Euler()

export interface SequenceHost {
  game: Game
  tweens: Tweens
  warn(message: string): void
  /** Shows the screen fade (0 clear .. 1 covered) in a color, drawn as a transition `style` covers (default the fade); absent without a screen (tests). */
  setFade?(amount: number, color: string, style?: string): void
}

type State = 'idle' | 'playing' | 'paused' | 'finished'

interface Prepared {
  /** The object each track changes (null: missing, or a lane without one). */
  targets: (Entity | null)[]
  /** Values when it started (value tracks). */
  base: (FullValue | undefined)[]
  /** Tracks that move a body (run in the physics steps). */
  bodyTracks: Set<number>
  releases: (() => void)[]
  /** What each track changes ("target|property"), to keep start values when the sequence is edited while playing. */
  keys: string[]
}

const trackKey = (track: SequenceTrack) => `${track.target ?? ''}|${track.property}`

/** A physics-step track: position, rotation or scale of an object with a body. */
const TRANSFORM = new Set(['position', 'rotation', 'scale'])

export class SequenceImpl implements SequencePlayer {
  private state: State = 'idle'
  private t = 0
  /** Time of the physics-step tracks (advances in the fixed steps). */
  private physT = 0
  /** Cue keys up to this time have happened (-1: those at 0 still to come). */
  private cueT = -1
  private prepared: Prepared | null = null
  private options: SequencePlayOptions = {}
  private resolve: ((done: boolean) => void) | null = null
  private promise: Promise<boolean> | null = null
  private wait: { time: number; press?: string; event?: string; heard: boolean; off?: () => void } | null = null
  /** The camera the game had when the sequence took the view (to give it back). */
  private camera: { entity: Entity | null; three: unknown; pose: { p: Vector3; q: Quaternion } | null } | null = null
  private fade = 0
  private loopOverride: boolean | null = null
  speed = 1

  constructor(
    private readonly sys: Sequences,
    readonly entity: Entity,
  ) {}

  get id(): string {
    return this.entity.id
  }

  /** The component as it is now (null when the object has none). */
  get seq(): SequenceComponent | null {
    return this.sys.parse(this.entity)
  }

  get length(): number {
    const seq = this.seq
    return seq ? sequenceLength(seq) : 0
  }

  get loop(): boolean {
    return this.loopOverride ?? this.seq?.loop ?? false
  }

  set loop(value: boolean) {
    this.loopOverride = !!value
  }

  get time(): number {
    return this.t
  }

  set time(value: number) {
    this.seek(value)
  }

  get playing(): boolean {
    return this.state === 'playing'
  }

  get waiting(): boolean {
    return this.state === 'playing' && !!this.wait
  }

  get finished(): boolean {
    return this.state === 'finished'
  }

  /** Has physics-step tracks (bodies). */
  get physical(): boolean {
    return !!this.prepared && this.prepared.bodyTracks.size > 0
  }

  play(options: SequencePlayOptions = {}): Promise<boolean> {
    if (this.entity.destroyed) return Promise.resolve(false)
    const seq = this.seq
    if (!seq) {
      this.sys.warnOnce(`${this.entity.id}:none`, `“${this.entity.name}” has no sequence to play (its \`sequence\` component is missing or not valid).`)
      return Promise.resolve(false)
    }
    if (this.state === 'playing' && options.from === undefined) return this.promise!
    const fresh = this.state !== 'paused' || options.from !== undefined
    if (this.state === 'playing' || this.state === 'paused') this.settle(false)
    this.options = options
    if (fresh) {
      this.release()
      this.prepare(seq)
      const from = Math.min(this.length, Math.max(0, options.from ?? 0))
      this.t = from
      this.physT = from
      this.cueT = from > 0 ? from : -1
      this.loopOverride = null
      if (from > 0) this.applyAll(seq, from, true)
    }
    this.state = 'playing'
    this.promise = new Promise<boolean>((resolve) => (this.resolve = resolve))
    this.sys.started(this)
    if (fresh) fire(this.sys.game, this.entity, 'started')
    return this.promise
  }

  pause(): void {
    if (this.state === 'playing') this.state = 'paused'
  }

  stop(at: SequenceStopAt = 'here'): void {
    if (this.state !== 'playing' && this.state !== 'paused') return
    const seq = this.seq
    if (seq && this.prepared) {
      if (at === 'start') this.restore(seq)
      else if (at === 'end') this.applyAll(seq, this.length, true)
    }
    this.end(false)
  }

  seek(seconds: number): void {
    const seq = this.seq
    if (!seq || this.entity.destroyed) return
    if (!this.prepared) this.prepare(seq)
    const t = Math.min(this.length, Math.max(0, Number(seconds) || 0))
    this.t = t
    this.physT = t
    this.cueT = t
    if (this.wait) this.clearWait()
    this.applyAll(seq, t, true)
    this.showClips(seq, t)
  }

  skip(): void {
    if (this.state !== 'playing' && this.state !== 'paused') return
    const seq = this.seq
    if (!seq) return this.end(false)
    const length = this.length
    // What changes the game still happens (a gate it opens opens); sounds and animations don't.
    this.runCues(seq, this.cueT, length, true)
    this.cueT = length
    this.t = length
    this.physT = length
    this.applyAll(seq, length, true)
    fire(this.sys.game, this.entity, 'skipped')
    this.finish(seq)
  }

  // --- running (Sequences calls these) ------------------------------------------------------

  /** One physics step: moves the bodies. */
  fixedStep(dt: number): void {
    const seq = this.seq
    const p = this.prepared
    if (!seq || !p || this.state !== 'playing' || !p.bodyTracks.size) return
    const length = this.length
    const limit = this.wait ? this.wait.time : length
    let t = this.physT + dt * this.speed
    if (this.loop && !this.wait && t >= length && length > 0) t -= length * Math.floor(t / length)
    else t = Math.min(limit, t)
    this.physT = t
    for (const i of p.bodyTracks) this.applyTrack(seq, i, t)
  }

  /** Once a frame (after lateUpdate): time, cues, the other values, the camera, the fade. */
  frame(dt: number): void {
    if (this.state !== 'playing') return
    const seq = this.seq
    if (!seq || this.entity.destroyed) return this.end(false)
    const game = this.sys.game
    if (this.options.holdPlayer) holdPlayer(game, true)
    if (this.options.skip && game.input.pressed(this.options.skip)) return this.skip()
    const length = this.length
    if (this.wait) {
      const w = this.wait
      if (!(w.heard || (w.press && game.input.pressed(w.press)))) {
        this.applyFrame(seq, this.t)
        return
      }
      this.clearWait()
      // The key itself is done: go on from just after it.
      this.cueT = Math.max(this.cueT, this.t)
    }
    let next = this.t + dt * this.speed
    // A wait ahead holds the playhead there.
    const waits = seq.tracks.find((tr) => tr.property === 'wait')
    if (waits) {
      for (const i of keysPassed(waits, this.cueT, Math.min(next, length))) {
        const k = waits.keys[i]!
        next = k.time
        this.runCues(seq, this.cueT, next, false)
        this.cueT = next
        this.t = next
        this.startWait(k)
        this.applyFrame(seq, next)
        return
      }
    }
    if (next >= length) {
      if (this.loop && length > 0) {
        this.runCues(seq, this.cueT, length, false)
        next -= length * Math.floor(next / length)
        this.cueT = -1
        this.runCues(seq, -1, next, false)
        this.cueT = next
        this.t = next
        this.applyFrame(seq, next)
        return
      }
      next = length
    }
    this.runCues(seq, this.cueT, next, false)
    this.cueT = next
    this.t = next
    this.applyFrame(seq, next)
    // Bodies reach the end in their own steps first.
    if (next >= length && (!this.physical || this.physT >= length - 1e-9)) this.finish(seq)
  }

  /**
   * Its component changed (the editor, during Play): a playing or paused
   * sequence goes on at the same time with the new keys and tracks; values
   * it changed keep the start values they had before it played (so stopping
   * at the start still puts them back). Otherwise the next play reads it anew.
   */
  refresh(): void {
    const old = this.prepared
    if (!old) return
    const active = this.state === 'playing' || this.state === 'paused'
    const seq = this.seq
    if (!active || !seq) {
      if (active) this.stop('here')
      this.prepared = null
      return
    }
    const bases = new Map<string, FullValue | undefined>()
    old.keys.forEach((key, i) => {
      if (!bases.has(key)) bases.set(key, old.base[i])
    })
    this.release()
    this.prepare(seq)
    const p = this.prepared!
    p.keys.forEach((key, i) => {
      if (bases.has(key)) p.base[i] = bases.get(key)
    })
    const t = Math.min(this.length, this.t)
    this.t = t
    this.physT = Math.min(this.physT, this.length)
    if (this.cueT > t) this.cueT = t
    this.applyAll(seq, t, true)
  }

  /** Drops it without touching anything (the scene is going). */
  drop(): void {
    this.clearWait()
    this.prepared = null
    this.settle(false)
    this.state = 'idle'
  }

  // --- inside -----------------------------------------------------------------------------

  private prepare(seq: SequenceComponent): void {
    const targets: (Entity | null)[] = []
    const base: (FullValue | undefined)[] = []
    const bodyTracks = new Set<number>()
    const releases: (() => void)[] = []
    const held = new Set<Entity>()
    seq.tracks.forEach((track, i) => {
      const target = this.resolve_(track.target)
      targets.push(target)
      if (track.target && !target) this.sys.warnOnce(`${this.entity.id}:${i}:${track.target}`, `Sequence “${this.entity.name}”: ${PROPERTY_INFO[track.property].label} track: there is no object "${track.target}" in the scene, so it is skipped.`)
      base.push(isValueProperty(track.property) ? this.read(track, target) : undefined)
      if (target && TRANSFORM.has(track.property) && target.body) {
        bodyTracks.add(i)
        if (!held.has(target) && track.property !== 'scale') {
          held.add(target)
          releases.push(this.sys.tweens.holdBody(target as never))
        }
      }
      if (target) this.takeOver(track, target)
    })
    this.prepared = { targets, base, bodyTracks, releases, keys: seq.tracks.map(trackKey) }
  }

  /** The object an id names: "self" is the Sequence object; ids first, then names (as links do). */
  private resolve_(id: string | undefined | null): Entity | null {
    if (!id) return null
    if (id === 'self') return this.entity
    const game = this.sys.game
    const e = game.getEntity(id) ?? game.findByName(id)
    return e && !e.destroyed ? e : null
  }

  /** Running tweens of the values this track changes stop (the sequence has them now). */
  private takeOver(track: SequenceTrack, e: Entity): void {
    const tweens = this.sys.tweens
    const o = e.object3D
    switch (track.property) {
      case 'position':
      case 'scale':
        for (const axis of ['x', 'y', 'z']) tweens.takeOver(track.property === 'position' ? o.position : o.scale, axis)
        break
      case 'rotation':
        for (const axis of ['x', 'y', 'z']) tweens.takeOver(o.rotation, axis)
        tweens.takeOver(o.quaternion, '')
        break
      case 'opacity':
        if (e.sprite) tweens.takeOver(e.sprite, 'opacity')
        if (e.model) tweens.takeOver(e.model, 'opacity')
        if (e.mesh) tweens.takeOver(e.mesh.material, 'opacity')
        break
      case 'dissolve':
        if (e.sprite) tweens.takeOver(e.sprite, 'dissolve')
        break
      case 'color':
        if (e.sprite) tweens.takeOver(e.sprite, 'color')
        if (e.model) tweens.takeOver(e.model, 'color')
        if (e.mesh) tweens.takeOver(e.mesh.material.color, '')
        break
      case 'light.intensity':
        if (e.light) tweens.takeOver(e.light, 'intensity')
        break
      case 'light.color':
        if (e.light) tweens.takeOver(e.light.color, '')
        break
    }
  }

  /** A value track's value on its object now (the start of the implicit first key). */
  private read(track: SequenceTrack, e: Entity | null): FullValue | undefined {
    if (track.property === 'fade') return this.fade
    if (!e) return undefined
    switch (track.property) {
      case 'position':
        return [e.position.x, e.position.y, e.position.z]
      case 'rotation':
        return [e.rotation.x / DEG, e.rotation.y / DEG, e.rotation.z / DEG]
      case 'scale':
        return [e.scale.x, e.scale.y, e.scale.z]
      case 'visible':
        return e.object3D.visible
      case 'opacity':
        if (e.sprite) return e.sprite.opacity
        if (e.model) return e.model.opacity
        if (e.mesh) return (e.mesh.material as Material).opacity
        return undefined
      case 'color':
        if (e.sprite) return fullValue(track, e.sprite.color)
        if (e.model) return fullValue(track, e.model.color)
        if (e.mesh) return `#${(e.mesh.material as Material & { color: Color }).color.getHexString()}`
        return undefined
      case 'dissolve':
        return e.sprite ? e.sprite.dissolve : undefined
      case 'light.intensity':
        return e.light ? e.light.intensity : undefined
      case 'light.color':
        return e.light ? `#${e.light.color.getHexString()}` : undefined
    }
    return undefined
  }

  /** Every value track at `t` (bodies too, when `bodies`), the camera and the fade. */
  private applyAll(seq: SequenceComponent, t: number, bodies: boolean): void {
    const p = this.prepared
    if (!p) return
    seq.tracks.forEach((_, i) => {
      if (bodies || !p.bodyTracks.has(i)) this.applyTrack(seq, i, t)
    })
    this.applyCamera(seq, t)
  }

  /** The frame's values: every value track but those moving bodies, the camera and the fade. */
  private applyFrame(seq: SequenceComponent, t: number): void {
    this.applyAll(seq, t, false)
  }

  private applyTrack(seq: SequenceComponent, i: number, t: number): void {
    const p = this.prepared
    const track = seq.tracks[i]
    if (!p || !track || !isValueProperty(track.property)) return
    if (track.property === 'fade') {
      const v = valueAt(track, t, p.base[i] ?? 0)
      if (typeof v === 'number') this.setFade(v, track.color ?? '#000000', track.style)
      return
    }
    const e = p.targets[i]
    if (!e || e.destroyed) return
    const v = valueAt(track, t, p.base[i])
    if (v === null) return
    write(e, track, v)
  }

  /** Cue keys passed from `from` to `to`: sounds, animations, actions. `quiet`: only actions (a skip). */
  private runCues(seq: SequenceComponent, from: number, to: number, quiet: boolean): void {
    if (to <= from) return
    const game = this.sys.game
    for (const [ti, track] of seq.tracks.entries()) {
      if (track.property !== 'sound' && track.property !== 'animation' && track.property !== 'action') continue
      if (quiet && track.property !== 'action') continue
      for (const ki of keysPassed(track, from, to)) {
        const key = track.keys[ki]!
        try {
          this.cue(track, ti, key, game)
        } catch (error) {
          this.sys.warn(`Sequence “${this.entity.name}”: ${PROPERTY_INFO[track.property].label} at ${key.time} s failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
  }

  private cue(track: SequenceTrack, ti: number, key: SequenceKey, game: Game): void {
    const target = this.prepared?.targets[ti] ?? null
    if (track.property === 'sound' && key.sound) {
      game.sound.play(key.sound, { ...(target && !target.destroyed ? { at: target } : {}), ...(key.volume !== undefined ? { volume: key.volume } : {}) })
    } else if (track.property === 'animation' && key.clip && target && !target.destroyed) {
      const loop = key.loop ?? false
      if (target.model) target.model.play(key.clip, { loop, restart: true })
      else if (target.sprite) target.sprite.play(key.clip, { loop, restart: true })
    } else if (track.property === 'action') {
      if (key.event) fire(game, this.entity, key.event, { sequence: this.entity.id })
      if (key.do) runLink(game, this.entity, { when: 'sequence', do: key.do, ...(key.target ? { target: key.target } : {}), ...(key.value !== undefined ? { value: key.value as string } : {}) })
    }
  }

  /** After a jump: models and sprites show the clip that would be playing, that far in. */
  private showClips(seq: SequenceComponent, t: number): void {
    seq.tracks.forEach((track, i) => {
      if (track.property !== 'animation') return
      const e = this.prepared?.targets[i]
      const at = clipAt(track, t)
      if (!e || e.destroyed || !at) return
      if (e.model && e.model.play(at.clip, { loop: at.loop, restart: true, fade: 0 })) e.model.time = at.time
      else if (e.sprite && e.sprite.play(at.clip, { loop: at.loop, restart: true })) e.sprite.time = at.time
    })
  }

  private startWait(key: SequenceKey): void {
    const w: NonNullable<SequenceImpl['wait']> = { time: key.time, heard: false, ...(key.press ? { press: key.press } : {}), ...(key.event ? { event: key.event } : {}) }
    if (key.event) w.off = this.sys.game.events.once(key.event, () => (w.heard = true)) as unknown as () => void
    this.wait = w
  }

  private clearWait(): void {
    const off = this.wait?.off
    if (typeof off === 'function') off()
    this.wait = null
  }

  // --- the camera ---------------------------------------------------------------------------

  private applyCamera(seq: SequenceComponent, t: number): void {
    const track = seq.tracks.find((tr) => tr.property === 'camera')
    if (!track) return
    const shot = shotAt(track, t, this.length)
    if (shot.mode === 'game') return this.giveCameraBack()
    const game = this.sys.game
    if (!this.camera) {
      const entity = game.entities.find((e) => e.camera === game.camera) ?? null
      this.camera = { entity, three: game.camera, pose: entity ? { p: entity.position.clone(), q: entity.quaternion.clone() } : null }
    }
    let moved: Entity | null = null
    if (shot.mode === 'object') {
      const cam = this.resolve_(shot.camera)
      if (cam?.camera) {
        if (game.camera !== cam.camera) game.setCamera(cam)
        moved = cam
      } else {
        this.sys.warnOnce(`${this.entity.id}:cam:${shot.camera}`, `Sequence “${this.entity.name}”: the camera key at ${track.keys[shot.key]?.time ?? 0} s names "${shot.camera}", which is not an object with a camera; the game's camera is used.`)
      }
    }
    if (!moved) {
      // The sequence's own shot: the game's camera, moved (given back where it was).
      if (this.camera.entity && game.camera !== this.camera.entity.camera) game.setCamera(this.camera.entity)
      moved = this.camera.entity
    }
    const flat = game.sceneMode === '2d'
    const target = moved ?? null
    const object = target ? target.object3D : (game.camera as unknown as import('three').Object3D)
    if (shot.follow) {
      const route = this.resolve_(shot.follow)
      if (route?.path) {
        route.path.pointAtFraction(shot.along ?? 0, _v)
        if (flat) _v.z = object.getWorldPosition(new Vector3()).z
        setWorldPosition(object, _v)
      } else this.sys.warnOnce(`${this.entity.id}:follow:${shot.follow}`, `Sequence “${this.entity.name}”: the camera follows "${shot.follow}", which is not a Path in the scene.`)
    }
    if (shot.lookAt) {
      const look = this.resolve_(shot.lookAt)
      if (look) {
        look.getWorldPosition(_v)
        if (flat) {
          // 2D: the camera doesn't turn; it keeps the object in the middle (unless it travels a path).
          if (!shot.follow) {
            _v.z = object.getWorldPosition(new Vector3()).z
            setWorldPosition(object, _v)
          }
        } else if (target) target.lookAt(_v)
        else object.lookAt(_v)
      }
    }
  }

  private giveCameraBack(): void {
    const saved = this.camera
    if (!saved) return
    this.camera = null
    const game = this.sys.game
    if (saved.entity && !saved.entity.destroyed) {
      if (saved.pose) {
        saved.entity.position.copy(saved.pose.p)
        saved.entity.quaternion.copy(saved.pose.q)
      }
      if (game.camera !== saved.entity.camera) game.setCamera(saved.entity)
    } else if (saved.three && game.camera !== saved.three) {
      try {
        game.setCamera(saved.three as never)
      } catch {
        // The camera it had is gone: the game picks its own.
      }
    }
  }

  // --- ending -------------------------------------------------------------------------------

  private setFade(amount: number, color: string, style?: string): void {
    this.fade = amount
    this.sys.fade(this, amount, color, style)
  }

  /** Back to how things were when it started (`stop('start')`). */
  private restore(seq: SequenceComponent): void {
    const p = this.prepared!
    seq.tracks.forEach((track, i) => {
      const base = p.base[i]
      if (base === undefined || !isValueProperty(track.property)) return
      if (track.property === 'fade') return this.setFade(base as number, track.color ?? '#000000', track.style)
      const e = p.targets[i]
      if (e && !e.destroyed) write(e, track, base)
    })
  }

  private finish(seq: SequenceComponent): void {
    void seq
    this.state = 'finished'
    this.end(true)
    fire(this.sys.game, this.entity, 'finished')
  }

  /** Lets go of everything it holds (bodies, the camera, the player, the fade) and says how it ended. */
  private end(done: boolean): void {
    this.clearWait()
    this.giveCameraBack()
    if (this.options.holdPlayer) holdPlayer(this.sys.game, false)
    // A fade that ends fully covered stays (a fade out before a scene change); others clear.
    if (this.fade < 1) this.setFade(0, '#000000')
    this.release()
    if (this.state !== 'finished') this.state = done ? 'finished' : 'idle'
    this.sys.ended(this)
    this.settle(done)
  }

  private release(): void {
    for (const r of this.prepared?.releases ?? []) r()
    if (this.prepared) this.prepared.releases = []
  }

  private settle(done: boolean): void {
    const resolve = this.resolve
    this.resolve = null
    resolve?.(done)
  }
}

/** Writes a track's value onto an object. */
function write(e: Entity, track: SequenceTrack, v: FullValue): void {
  switch (track.property) {
    case 'position': {
      const p = v as Vec3
      e.position.set(p[0], p[1], p[2])
      break
    }
    case 'rotation': {
      const r = v as Vec3
      _e.set(r[0] * DEG, r[1] * DEG, r[2] * DEG, e.rotation.order)
      e.rotation.copy(_e)
      break
    }
    case 'scale': {
      const s = v as Vec3
      e.scale.set(s[0], s[1], s[2])
      break
    }
    case 'visible':
      e.object3D.visible = v as boolean
      break
    case 'opacity': {
      const a = v as number
      if (e.sprite) e.sprite.opacity = a
      else if (e.model) e.model.opacity = a
      else if (e.mesh) {
        const m = e.mesh.material as Material
        const transparent = a < 1
        if (m.transparent !== transparent) {
          m.transparent = transparent
          m.needsUpdate = true
        }
        m.opacity = a
      }
      break
    }
    case 'color': {
      const c = v as string
      if (e.sprite) e.sprite.color = c
      else if (e.model) e.model.color = c
      else if (e.mesh) (e.mesh.material as Material & { color: Color }).color.set(c)
      break
    }
    case 'dissolve':
      if (e.sprite) e.sprite.dissolve = v as number
      break
    case 'light.intensity':
      if (e.light) e.light.intensity = v as number
      break
    case 'light.color':
      if (e.light) e.light.color.set(v as string)
      break
  }
}

/** Puts an object at a world position (its parent may be moved or turned). */
function setWorldPosition(object: import('three').Object3D, world: Vector3): void {
  const local = world.clone()
  if (object.parent) {
    object.parent.updateWorldMatrix(true, false)
    object.parent.worldToLocal(local)
  }
  object.position.copy(local)
}

/**
 * Every sequence of the running scene: players by object, advanced by the
 * frame loop (frame.ts) in the physics steps and once a frame.
 */
export class Sequences {
  private readonly players = new Map<Entity, SequenceImpl>()
  private readonly running = new Set<SequenceImpl>()
  private readonly cache = new WeakMap<object, SequenceComponent | null>()
  private readonly warned = new Set<string>()
  private fadeOwner: SequenceImpl | null = null

  constructor(private readonly host: SequenceHost) {}

  get game(): Game {
    return this.host.game
  }

  get tweens(): Tweens {
    return this.host.tweens
  }

  /** `game.sequence(object)`: the player of a Sequence object (an entity, its id or its name); null without one. */
  of(target: Entity | string): SequenceImpl | null {
    const game = this.host.game
    const entity = typeof target === 'string' ? (game.getEntity(target) ?? game.findByName(target)) : target
    if (!entity || entity.destroyed) return null
    if (!this.parse(entity)) {
      if (typeof target === 'string' || entity.data(SEQUENCE_KEY) !== undefined) {
        this.warnOnce(`of:${entity.id}`, `game.sequence: “${entity.name}” has no sequence (a \`sequence\` component with tracks).`)
      }
      return null
    }
    let player = this.players.get(entity)
    if (!player) this.players.set(entity, (player = new SequenceImpl(this, entity)))
    return player
  }

  /** The object's sequence, read once per version of its component. */
  parse(entity: Entity): SequenceComponent | null {
    const raw = entity.data<unknown>(SEQUENCE_KEY)
    if (!raw || typeof raw !== 'object') return null
    const cached = this.cache.get(raw)
    if (cached !== undefined) return cached
    const parsed = sequenceOf({ [SEQUENCE_KEY]: raw })
    if (!parsed) this.warnOnce(`bad:${entity.id}`, `“${entity.name}”: its sequence is not valid, so it does nothing (the editor's timeline says why).`)
    this.cache.set(raw, parsed)
    return parsed
  }

  /** An object's sequence component was replaced (the editor, during Play): its player picks up the change. */
  changed(entity: Entity): void {
    this.players.get(entity)?.refresh()
  }

  started(player: SequenceImpl): void {
    this.running.add(player)
  }

  ended(player: SequenceImpl): void {
    this.running.delete(player)
  }

  fixedStep(dt: number): void {
    if (!this.running.size) return
    for (const player of [...this.running]) {
      try {
        player.fixedStep(dt)
      } catch (error) {
        this.failed(player, error)
      }
    }
  }

  frame(dt: number): void {
    if (!this.running.size) return
    for (const player of [...this.running]) {
      try {
        player.frame(dt)
      } catch (error) {
        this.failed(player, error)
      }
    }
  }

  private failed(player: SequenceImpl, error: unknown): void {
    this.warn(`Sequence “${player.entity.name}” stopped: ${error instanceof Error ? error.message : String(error)}`)
    try {
      player.stop('here')
    } catch {
      player.drop()
    }
  }

  fade(player: SequenceImpl, amount: number, color: string, style?: string): void {
    if (amount > 0) this.fadeOwner = player
    else if (this.fadeOwner !== player) return
    else this.fadeOwner = null
    this.fadeAmount = amount
    this.fadeColor = color
    if (style) this.host.setFade?.(amount, color, style)
    else this.host.setFade?.(amount, color)
  }

  /** The screen fade now (0 clear .. 1 covered), for tests and the HUD. */
  fadeAmount = 0
  fadeColor = '#000000'

  warn(message: string): void {
    this.host.warn(message)
  }

  warnOnce(key: string, message: string): void {
    if (this.warned.has(key)) return
    this.warned.add(key)
    this.host.warn(message)
  }

  /** The scene is going: every player is dropped without touching its objects again. */
  clear(): void {
    for (const player of this.players.values()) player.drop()
    this.players.clear()
    this.running.clear()
    if (this.fadeAmount > 0) this.host.setFade?.(0, '#000000')
    this.fadeAmount = 0
    this.fadeOwner = null
    this.warned.clear()
  }
}

