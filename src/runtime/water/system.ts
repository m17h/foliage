/**
 * 2D water in the running game (`game.water`): its waves step with game
 * time, things that move make them, and game code reads the surface.
 *
 * Every frame (before drawing): each side-view body of water gets spring
 * columns (shared/water/waves.ts) when it has none; every moving object
 * (a body that is not static, or a character) is followed: crossing the
 * surface going down pushes it down by how fast it fell (a splash effect
 * when it fell fast), coming out pulls it up a little, and wading through
 * leaves a wake. Then the springs step. Still water costs nothing.
 */
import type { Object3D } from 'three'
import { effectRefOf } from '@shared/effects/refs'
import { waterBodies, type WaterBody } from './body'
import type { SplashOptions, Water, WaterBodyApi, WaterLook } from './api'

/** Falling into water faster than this (m/s) plays the splash effect. */
export const SPLASH_SPEED = 3.2
/** How much of a fall's speed goes into the surface. */
const ENTER_PUSH = 0.32
const LEAVE_PUSH = 0.18
/** Wake of something moving sideways through the surface (per m/s, per second). */
const WAKE = 2.2
/** Least time between two splash effects of one object (s). */
const SPLASH_GAP = 0.25

/** A moving object as the water sees it: world position of its middle and half its size. */
export interface WaterMover {
  id: string
  x: number
  y: number
  z: number
  halfWidth: number
  halfHeight: number
}

export interface WaterSystemHost {
  /** The scene's root (only water under it counts). */
  root(): Object3D | null
  /** Objects that move (bodies that are not static, characters). */
  movers(): Iterable<WaterMover>
  /** Plays an effect once at a world point. */
  spawnEffect(ref: string, x: number, y: number, z: number): void
}

interface Track {
  x: number
  y: number
  /** Time of its last splash effect. */
  splashed: number
  seen: number
}

function shownUnder(object: Object3D, root: Object3D): boolean {
  for (let up: Object3D | null = object; up; up = up.parent) {
    if (!up.visible) return false
    if (up === root) return true
  }
  return false
}

export class WaterSystem implements Water {
  /** Water time (s): waves, ripples and idle wind waves. The game hands it to the water pass. */
  time = 0
  private readonly tracks = new Map<string, Track>()
  private frame = 0
  private bodies: WaterBody[] = []
  /** Splash effects played (tests, the play report). */
  splashes = 0

  constructor(private readonly host: WaterSystemHost) {}

  /** The bodies of water in the scene now. */
  private current(): WaterBody[] {
    const root = this.host.root()
    const out: WaterBody[] = []
    if (!root) return out
    for (const body of waterBodies()) if (body.active && shownUnder(body.mesh, root)) out.push(body)
    return out
  }

  /** One frame of game time (0 while paused). */
  update(dt: number): void {
    this.frame++
    this.bodies = this.current()
    if (!(dt > 0)) return
    this.time += dt
    const sides = this.bodies.filter((b) => b.view === 'side' && b.stretches.length)
    for (const body of sides) if (!body.waves) body.makeWaves()
    if (sides.length) this.follow(sides, dt)
    for (const body of sides) body.step(dt)
    // Objects gone for a while are forgotten.
    if (this.frame % 120 === 0) for (const [id, t] of this.tracks) if (this.frame - t.seen > 120) this.tracks.delete(id)
  }

  private follow(sides: readonly WaterBody[], dt: number): void {
    for (const m of this.host.movers()) {
      const track = this.tracks.get(m.id)
      if (!track) {
        this.tracks.set(m.id, { x: m.x, y: m.y, splashed: -Infinity, seen: this.frame })
        continue
      }
      const vx = (m.x - track.x) / dt
      const vy = (m.y - track.y) / dt
      // A jump in position (teleport, respawn) is not a fall into water.
      const teleported = Math.hypot(m.x - track.x, m.y - track.y) > Math.max(3, 40 * dt)
      const prevBottom = track.y - m.halfHeight
      const bottom = m.y - m.halfHeight
      const top = m.y + m.halfHeight
      track.x = m.x
      track.y = m.y
      track.seen = this.frame
      if (teleported) continue
      for (const body of sides) {
        const surface = body.surfaceAt(m.x, m.y, this.time)
        if (surface === null) continue
        const radius = Math.max(0.25, m.halfWidth + 0.15)
        if (prevBottom > surface && bottom <= surface && vy < 0) {
          // Falling in.
          body.push(m.x, m.y, vy * ENTER_PUSH, radius)
          if (-vy >= SPLASH_SPEED && this.time - track.splashed > SPLASH_GAP) {
            track.splashed = this.time
            this.playSplash(body, m.x, surface, m.z, undefined)
          }
        } else if (prevBottom <= surface && bottom > surface && vy > 0) {
          // Coming out.
          body.push(m.x, m.y, vy * LEAVE_PUSH, radius)
        } else if (bottom < surface && top > surface && Math.abs(vx) > 0.4) {
          // Wading: a wake ahead of it.
          body.push(m.x + Math.sign(vx) * m.halfWidth, m.y, -Math.abs(vx) * WAKE * dt, radius * 0.8)
        }
      }
    }
  }

  private playSplash(body: WaterBody, x: number, y: number, z: number, effect: boolean | string | undefined): void {
    if (effect === false) return
    const ref = typeof effect === 'string' ? effect : body.settings.splash
    if (!ref) return
    this.splashes++
    try {
      this.host.spawnEffect(effectRefOf(ref), x, y, z)
    } catch {
      // A missing effect never stops the game.
    }
  }

  // --- game.water -------------------------------------------------------------------------------

  private all(): WaterBody[] {
    return this.bodies.length ? this.bodies : (this.bodies = this.current())
  }

  surfaceAt(x: number, y?: number): number | null {
    return surfaceOf(this.all(), x, y, this.time)
  }

  depthAt(x: number, y: number): number {
    let best = -1
    for (const body of this.all()) best = Math.max(best, body.depthAt(x, y, this.time))
    return best
  }

  contains(x: number, y: number): boolean {
    return this.depthAt(x, y) >= 0
  }

  splash(x: number, y?: number, strength = 0.5, options: SplashOptions = {}): boolean {
    return splashIn(this, this.all(), x, y, strength, options)
  }

  wave(x: number, y: number | undefined, velocity: number, radius = 0.4): boolean {
    return waveIn(this.all(), x, y, velocity, radius)
  }

  /** `entity.water` for an object's body of water (null when it has none). */
  of(body: WaterBody | null | undefined): WaterBodyApi | null {
    return body ? new BodyHandle(this, body) : null
  }

  /** @internal Plays a splash effect for a body (game code's splash). */
  effectAt(body: WaterBody, x: number, y: number, effect: boolean | string | undefined): void {
    this.playSplash(body, x, y, body.mesh.matrixWorld.elements[14] ?? 0, effect)
  }

  /** Forget everything (a new scene). */
  reset(): void {
    this.tracks.clear()
    this.bodies = []
    this.time = 0
  }
}

function surfaceOf(bodies: readonly WaterBody[], x: number, y: number | undefined, time: number): number | null {
  let best: number | null = null
  for (const body of bodies) {
    const s = body.surfaceAt(x, y, time)
    if (s === null) continue
    if (best === null) best = s
    else if (y === undefined ? s > best : Math.abs(s - y) < Math.abs(best - y)) best = s
  }
  return best
}

function nearestSide(bodies: readonly WaterBody[], x: number, y: number | undefined, time: number): { body: WaterBody; surface: number } | null {
  let out: { body: WaterBody; surface: number } | null = null
  for (const body of bodies) {
    if (body.view !== 'side') continue
    const s = body.surfaceAt(x, y, time)
    if (s === null) continue
    if (!out || (y === undefined ? s > out.surface : Math.abs(s - y) < Math.abs(out.surface - y))) out = { body, surface: s }
  }
  return out
}

function splashIn(system: WaterSystem, bodies: readonly WaterBody[], x: number, y: number | undefined, strength: number, options: SplashOptions): boolean {
  if (!Number.isFinite(x)) throw new TypeError('water.splash(x, y?, strength?): x is a number (world meters).')
  const hit = nearestSide(bodies, x, y, system.time)
  if (!hit) return false
  if (!hit.body.waves) hit.body.makeWaves()
  const s = Math.max(0, Math.min(2, Number.isFinite(strength) ? strength : 0.5))
  hit.body.push(x, hit.surface, -4 * s, 0.35 + 0.4 * s)
  if (s > 0.05) system.effectAt(hit.body, x, hit.surface, options.effect)
  return true
}

function waveIn(bodies: readonly WaterBody[], x: number, y: number | undefined, velocity: number, radius: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(velocity)) throw new TypeError('water.wave(x, y, velocity, radius?): numbers (world meters, m/s).')
  for (const body of bodies) {
    if (body.view !== 'side') continue
    if (!body.waves && body.stretches.length) body.makeWaves()
    if (body.push(x, y, velocity, radius)) return true
  }
  return false
}

class BodyHandle implements WaterBodyApi {
  constructor(
    private readonly system: WaterSystem,
    private readonly body: WaterBody,
  ) {}

  get view(): 'side' | 'top' {
    return this.body.view
  }

  get settings(): WaterLook {
    return { ...this.body.settings }
  }

  set(settings: Partial<WaterLook>): void {
    if (!settings || typeof settings !== 'object') throw new TypeError('water.set({ strength, waves, color, ... }) takes an object.')
    const next: Record<string, unknown> = { ...this.body.settings }
    for (const [key, value] of Object.entries(settings)) if (key in next && value !== undefined) next[key] = value
    this.body.setSettings(next as Partial<WaterLook>)
  }

  calm(): void {
    for (const w of this.body.waves ?? []) w.reset()
  }

  surfaceAt(x: number, y?: number): number | null {
    return this.body.surfaceAt(x, y, this.system.time)
  }

  depthAt(x: number, y: number): number {
    return this.body.depthAt(x, y, this.system.time)
  }

  contains(x: number, y: number): boolean {
    return this.depthAt(x, y) >= 0
  }

  splash(x: number, y?: number, strength = 0.5, options: SplashOptions = {}): boolean {
    return splashIn(this.system, [this.body], x, y, strength, options)
  }

  wave(x: number, y: number | undefined, velocity: number, radius = 0.4): boolean {
    return waveIn([this.body], x, y, velocity, radius)
  }
}
