/**
 * Plays the workbench's effect on the stage (stage.ts): play and pause, speed,
 * scrubbing, one-shots playing again after a short pause, and "Hold to see
 * before". Edits rebuild the stage and go on from the same moment (the effect
 * is simulated from its start with a fixed seed, so the moment is the same).
 * When the effect has an impact and it starts or bursts while playing, the
 * screen is told (`onImpact`: a shake and a flash of the stage) and the stage
 * holds still for its freeze, as the game does.
 * Not React: the screen calls `update` when something changes and `frame`
 * once per animation frame.
 */
import type { EffectDoc, Impact } from '@shared/effects/format'
import { IMPACT_BURST, IMPACT_START } from '@runtime/effects/sim'
import type { Look } from '@shared/look/schema'
import { EffectStage, type StageFraming, type StageSet } from '../stage'
import { longestLife, type StageMotion } from '../stage-time'

export interface PlayerSetup {
  doc: EffectDoc
  pixel: boolean
  pixelsPerUnit: number
  look: Look | null
  set: StageSet
  motion: StageMotion | null
  hidden: ReadonlySet<string>
  framing: StageFraming
  /** 2D: seen from the side or from above (the scene's). */
  plane2d?: 'side' | 'top'
  /** Drawn by the takes' own renderer (the workbench's Takes strip). */
  renderer?: 'takes'
}

/** Seconds a one-shot rests at its end before it plays again. */
const REST = 0.6
/** Edits of a loop go on from at most this far in (a loop looks the same a few cycles in). */
const REBUILD_CAP = 4

/** How long the scrub bar is: a one-shot until its last particle (chained parts too), a loop a couple of cycles. */
export function playSpan(doc: EffectDoc): number {
  const life = longestLife(doc)
  if (doc.loop) return Math.min(12, Math.max(2, doc.duration * 2, doc.duration + life))
  const children = new Map(doc.emitters.map((e) => [e.name, e.subEmitters.map((s) => s.emitter)]))
  const depth = (name: string, seen: Set<string>): number => {
    if (seen.has(name)) return 0
    seen.add(name)
    return 1 + Math.max(0, ...(children.get(name) ?? []).map((c) => depth(c, seen)))
  }
  const chains = Math.max(1, ...doc.emitters.map((e) => depth(e.name, new Set())))
  // A one-shot stops coming out at the end of its cycle; its last particles live on.
  return Math.min(30, Math.round((doc.duration + life * chains + 0.2) * 100) / 100)
}

const sameSetup = (a: PlayerSetup, b: PlayerSetup) => a.doc === b.doc && a.pixel === b.pixel && a.pixelsPerUnit === b.pixelsPerUnit && JSON.stringify(a.look) === JSON.stringify(b.look) && JSON.stringify(a.motion) === JSON.stringify(b.motion) && a.plane2d === b.plane2d

export class WorkbenchPlayer {
  private stage: EffectStage | null = null
  private before: EffectStage | null = null
  private setup: PlayerSetup | null = null
  private beforeDoc: EffectDoc | null = null
  /** Shown time = the stage's time - offset (loops wrap the scrub bar while the effect plays on). */
  private offset = 0
  private rest = 0
  playing = true
  speed = 1
  showBefore = false
  /** Something changed since the last picture. */
  dirty = true
  /** Called when the shown time or playing state changes (the transport bar follows). */
  onChange: (() => void) | null = null
  /** Called when the effect's impact plays (it started or burst while playing). */
  onImpact: ((impact: Impact) => void) | null = null
  /** Seconds the stage still holds still for an impact's freeze (hit-stop). */
  private frozen = 0

  get span(): number {
    return this.setup ? playSpan(this.setup.doc) : 1
  }

  get time(): number {
    return this.stage ? Math.max(0, this.stage.time - this.offset) : 0
  }

  /** Particles alive now. */
  get alive(): number {
    return this.stage?.view.sim.alive ?? 0
  }

  get zoom(): number {
    return this.stage?.zoom ?? 0
  }

  update(setup: PlayerSetup): void {
    const previous = this.setup
    this.setup = setup
    this.dirty = true
    if (previous && this.stage && sameSetup(previous, setup)) {
      this.stage.setBackground(setup.set)
      this.stage.setHidden(setup.hidden)
      this.before?.setBackground(setup.set)
      this.before?.setHidden(setup.hidden)
      return
    }
    // Rebuilt at the same moment (a loop at the same point of its cycle, not too far in).
    const shown = this.time
    let at = shown
    if (setup.doc.loop && at > REBUILD_CAP) at -= setup.doc.duration * Math.floor((at - REBUILD_CAP) / setup.doc.duration + 1)
    at = Math.max(0, Math.min(at, playSpan(setup.doc)))
    this.stage?.dispose()
    this.stage = this.make(setup.doc, setup)
    this.stage.advanceTo(at)
    // Rebuilt after an edit: the impact played already (it plays again when the effect starts again).
    if (at > 0) this.stage.view.sim.impacts = 0
    this.offset = this.stage.time - Math.min(shown, playSpan(setup.doc))
    if (this.before) {
      this.before.dispose()
      this.before = null
    }
  }

  /** The effect as it was before ("Hold to see before"). */
  setBefore(doc: EffectDoc | null): void {
    if (doc === this.beforeDoc) return
    this.beforeDoc = doc
    this.before?.dispose()
    this.before = null
  }

  private make(doc: EffectDoc, setup: PlayerSetup): EffectStage {
    const stage = new EffectStage(doc, { pixel: setup.pixel, pixelsPerUnit: setup.pixelsPerUnit, look: setup.look, motion: setup.motion, hidden: setup.hidden, plane2d: setup.plane2d, renderer: setup.renderer })
    stage.setBackground(setup.set)
    return stage
  }

  private shownStage(): EffectStage | null {
    if (!this.showBefore || !this.beforeDoc || !this.setup || !this.stage) return this.stage
    if (!this.before) {
      this.before = this.make(this.beforeDoc, this.setup)
      this.before.advanceTo(this.stage.time)
    }
    return this.before
  }

  /** Shows the moment `seconds` after the start. */
  seek(seconds: number): void {
    if (!this.stage) return
    const t = Math.max(0, Math.min(seconds, this.span))
    this.offset = 0
    this.rest = 0
    this.stage.advanceTo(t)
    this.before?.advanceTo(t)
    // Jumping to a moment plays no impact; from the start, the next step starts it (and plays it).
    this.stage.view.sim.impacts = 0
    this.frozen = 0
    this.dirty = true
    this.onChange?.()
  }

  /** From the start ("Play again"). */
  restart(): void {
    this.seek(0)
    this.playing = true
    this.onChange?.()
  }

  setPlaying(playing: boolean): void {
    if (playing && !this.setup?.doc.loop && this.time >= this.span - 1e-6) this.seek(0)
    this.playing = playing
    this.onChange?.()
  }

  /** Advances by `seconds` of wall time when playing. */
  tick(seconds: number): void {
    if (!this.stage || !this.setup || !this.playing) return
    const span = this.span
    if (!this.setup.doc.loop && this.time >= span - 1e-6) {
      // A one-shot rests a moment at its end, then plays again.
      this.rest += seconds
      if (this.rest >= REST) this.seek(0)
      return
    }
    if (this.frozen > 0) {
      // A freeze is wall time, as in the game, whatever the speed.
      this.frozen = Math.max(0, this.frozen - seconds)
      return
    }
    const steps = this.stage.timeline.advance(seconds, this.speed)
    if (steps) this.playImpact()
    if (this.before && steps) this.before.advanceTo(this.stage.time)
    if (this.setup.doc.loop && this.time >= span) this.offset += this.setup.doc.duration * Math.ceil((this.time - span + 1e-9) / this.setup.doc.duration)
    if (steps) {
      this.dirty = true
      this.onChange?.()
    }
  }

  /** The effect's impact, when it started or burst since the last look (as the game's effects host plays it). */
  private playImpact(): void {
    const stage = this.stage
    const impact = this.setup?.doc.impact
    if (!stage) return
    const flags = stage.view.sim.impacts
    stage.view.sim.impacts = 0
    if (!impact || !flags || this.showBefore) return
    const wanted = impact.when === 'bursts' ? (flags & IMPACT_BURST) !== 0 : (flags & IMPACT_START) !== 0
    if (!wanted) return
    if (impact.hitStop > 0) this.frozen = impact.hitStop / 1000
    this.onImpact?.(impact)
  }

  /** Draws the stage into a canvas of width x height device pixels. */
  draw(target: HTMLCanvasElement): void {
    const stage = this.shownStage()
    if (!stage || !this.setup) return
    const ctx = target.getContext('2d')
    if (!ctx) return
    const picture = stage.render(target.width, target.height, this.setup.framing)
    ctx.drawImage(picture, 0, 0, target.width, target.height, 0, 0, target.width, target.height)
    this.dirty = false
  }

  dispose(): void {
    this.stage?.dispose()
    this.before?.dispose()
    this.stage = null
    this.before = null
  }
}
