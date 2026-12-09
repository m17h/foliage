/**
 * Wind and touch, once a frame (shared by Play and the editor's "Play
 * effects"): every sprite with a `sway` leans with the scene's wind (gusts
 * running across the scene, its own flutter, a small breeze when calm) and
 * things moving through it push it aside; it follows a spring, so it springs
 * back with a little overshoot. Tile maps with `sway` read `field` for their
 * plant tiles (runtime/tilemap/sway.ts).
 *
 * Movers are found without asking anything of the game: any sprite that
 * moved lately (characters, enemies, thrown things, an object dragged in the
 * editor) is one, the nearest 16 to the view. The math is in shared/sway.ts,
 * the drawing in render/sprites/sway.ts.
 */
import type { Object3D } from 'three'
import {
  CALM_WIND,
  holdSway,
  MAX_SWAY_MOVERS,
  stepSway,
  swayBob,
  swayPhase,
  swayReach,
  touchPush,
  windParts,
  type SwayMover,
  type SwaySpring,
  type SwayWind,
} from '@shared/sway'
import type { SpriteView } from './render/sprites'

/** What tile maps read each frame. */
export interface SwayField {
  /** Seconds of sway time (game time in Play). */
  time: number
  /** Seconds this frame stepped. */
  dt: number
  wind: SwayWind
  movers: readonly SwayMover[]
  /** Seen from above: movers push plants with their feet. */
  topDown: boolean
  /** False while nothing should move (an idle editor): drawn as made. */
  active: boolean
}

interface State {
  spring: SwaySpring
  /** Pushed by a mover last frame (for the rustle). */
  touched: boolean
  rustled: number
}

interface Track {
  x: number
  y: number
  vx: number
  vy: number
  moved: number
  seen: number
}

/** A sprite counts as moving above this speed (world units per second). */
const MOVING = 0.35
/** And keeps pushing plants this long after it stopped (seconds). */
const LINGER = 0.4

export class SwaySystem {
  readonly field: SwayField = { time: 0, dt: 0, wind: CALM_WIND, movers: [], topDown: false, active: false }
  private pending = 0
  private frame = 0
  private readonly states = new WeakMap<SpriteView, State>()
  private readonly tracks = new Map<Object3D, Track>()
  private readonly swaying: SpriteView[] = []
  private readonly movers: SwayMover[] = []
  private readonly moverPool: SwayMover[] = []
  /** Swaying sprites last frame. */
  count = 0
  /** Something pushed through a sprite with `rustle` (its effect, where). */
  onRustle: ((effect: string, x: number, y: number, z: number) => void) | null = null

  /** Time passed (game time in Play; frames in the editor). */
  advance(dt: number): void {
    if (dt > 0) this.pending += dt
  }

  /**
   * Moves every swaying sprite among `views` (world matrices current). `near` is where the view is
   * (the nearest movers count). Not `active`: everything is drawn as made. Returns how many sway.
   */
  update(views: Iterable<SpriteView>, wind: SwayWind, topDown: boolean, active = true, near?: { x: number; y: number }): number {
    const dt = Math.min(0.1, this.pending)
    this.pending = 0
    const field = this.field
    field.dt = active ? dt : 0
    if (active) field.time += dt
    field.wind = wind
    field.topDown = topDown
    field.active = active
    this.frame++
    // Lists and movers are kept from frame to frame (nothing is made per frame).
    const swaying = this.swaying
    swaying.length = 0
    const movers = this.movers
    movers.length = 0
    let used = 0
    for (const view of views) {
      const mesh = view.object
      if (!mesh.visible || !mesh.parent) continue
      if (view.component.sway) {
        swaying.push(view)
        continue
      }
      if (!active) continue
      const e = mesh.matrixWorld.elements
      const x = e[12]!
      const y = e[13]!
      let track = this.tracks.get(mesh)
      if (!track) {
        track = { x, y, vx: 0, vy: 0, moved: -1e9, seen: this.frame }
        this.tracks.set(mesh, track)
        continue
      }
      if (dt > 0) {
        track.vx = (x - track.x) / dt
        track.vy = (y - track.y) / dt
        if (Math.hypot(track.vx, track.vy) > MOVING) track.moved = field.time
      }
      track.x = x
      track.y = y
      track.seen = this.frame
      if (field.time - track.moved > LINGER) continue
      const halfW = Math.hypot(e[0]!, e[1]!) / 2
      const halfH = Math.hypot(e[4]!, e[5]!) / 2
      const mover = (this.moverPool[used++] ??= { x: 0, bottom: 0, halfW: 0, height: 0, vx: 0, vy: 0 })
      mover.x = x
      mover.bottom = y - halfH
      mover.halfW = halfW
      mover.height = halfH * 2
      mover.vx = track.vx
      mover.vy = track.vy
      movers.push(mover)
    }
    // Sprites gone for a while are forgotten.
    if (this.frame % 120 === 0) for (const [mesh, track] of this.tracks) if (this.frame - track.seen > 120) this.tracks.delete(mesh)
    if (movers.length > MAX_SWAY_MOVERS) {
      const cx = near?.x ?? 0
      const cy = near?.y ?? 0
      movers.sort((a, b) => Math.hypot(a.x - cx, a.bottom - cy) - Math.hypot(b.x - cx, b.bottom - cy))
      movers.length = MAX_SWAY_MOVERS
    }
    field.movers = movers
    this.count = swaying.length
    for (const view of swaying) this.sway(view, dt, active)
    return swaying.length
  }

  private sway(view: SpriteView, dt: number, active: boolean): void {
    const sway = view.component.sway!
    const art = view.artSize
    if (!active || !art || !(sway.amount > 0)) {
      view.setSway(0, 0)
      // Starts again from the wind the next time it moves.
      this.states.delete(view)
      return
    }
    let state = this.states.get(view)
    const fresh = !state
    if (!state) {
      state = { spring: { bend: 0, velocity: 0 }, touched: false, rustled: -1e9 }
      this.states.set(view, state)
    }
    const field = this.field
    const e = view.object.matrixWorld.elements
    const x = e[12]!
    const y = e[13]!
    const halfW = Math.hypot(e[0]!, e[1]!) / 2
    const halfH = Math.hypot(e[4]!, e[5]!) / 2
    const phase = swayPhase(x, y)
    // The spring follows the lean, the gusts and what pushes it; its own flutter rides on top.
    const wind = windParts(field.time, x, y, field.wind, phase, sway.speed)
    let target = wind.lean + wind.gust
    let touched = false
    let held = false
    if (sway.touch > 0 && field.movers.length) {
      const push = touchPush({ x, bottom: y - halfH, halfW, height: halfH * 2 }, field.movers, field.topDown)
      if (push !== 0) {
        target += push * sway.touch
        touched = Math.abs(push) > 0.3
        held = true
      }
    }
    if (touched && !state.touched && sway.rustle && field.time - state.rustled > 0.6) {
      state.rustled = field.time
      this.onRustle?.(sway.rustle, x, y - halfH * 0.4, e[14]! + 0.01)
    }
    state.touched = touched
    // The first frame starts where the wind is (no swing from upright when a scene opens).
    if (fresh) state.spring.bend = target
    else {
      stepSway(state.spring, target, dt, sway.stiffness, sway.anchor)
      if (held) holdSway(state.spring, target, dt)
    }
    // Mirrored by a negative scale: the art's right is the world's left.
    const flip = e[0]! < 0 ? -1 : 1
    const shift = (state.spring.bend + wind.flutter) * swayReach(sway.amount, sway.anchor, art.height) * flip
    const bob = sway.anchor === 'whole' ? swayBob(field.time, sway.amount, art.height, field.wind, phase, sway.speed) : 0
    view.setSway(Number.isFinite(shift) ? round(shift) : 0, Number.isFinite(bob) ? round(bob) : 0)
  }

  /** Forgets every sprite (a new scene). */
  reset(): void {
    this.tracks.clear()
    this.field.movers = []
    this.field.time = 0
  }
}

/** Keeps attribute writes to real changes (a hundredth of an art pixel). */
function round(v: number): number {
  return Math.round(v * 100) / 100
}
