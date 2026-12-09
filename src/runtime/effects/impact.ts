/**
 * Impact feel while the game runs: an effect's `impact` (shake, flash,
 * hit-stop) plays when it starts or bursts (EffectsHost.onImpact).
 *
 *   - Shake goes out as the game's `camera-shake` event, so the follow camera
 *     shakes as it does for hits (FollowCamera2D); when nothing listens (most
 *     3D games, 2D games without it) the view itself shakes while it is drawn.
 *   - Flash is a color over the game (under its HUD) that fades in real time.
 *   - Hit-stop freezes game time (`time.scale`) for a few milliseconds through
 *     a clock that never lets freezes stack into a stall (shared/effects/impact.ts).
 *     Physics simply takes no steps meanwhile; game code that changes
 *     `time.scale` during a freeze keeps its own value.
 *
 * Effects that start off screen play no impact. The player's Settings
 * ("Shaking and flashing": full, less, off) scale the shake and the flash.
 */
import { Vector3, type Camera, type Object3D } from 'three'
import type { Impact } from '@shared/effects/format'
import { HitStopClock, impactAmounts, shakingScale, SHAKING_SETTING } from '@shared/effects/impact'
import { IMPACT_BURST, IMPACT_START } from './sim'

/** `time.scale` while frozen by a hit-stop: not 0, so code that reads 0 as "a menu froze the game" is not confused, and it is told apart from the game's own values. */
export const HIT_STOP_SCALE = 1e-4

export interface ImpactGame {
  readonly time: { scale: number }
  readonly events: { emit(name: string, payload?: unknown): void; listenerCount?(name: string): number }
  readonly settings: { get<T = unknown>(key: string, fallback?: T): T }
}

const _p = new Vector3()

export class ImpactDriver {
  private readonly hitStops = new HitStopClock()
  /** The game's time.scale before the freeze (null: not frozen by us). */
  private savedScale: number | null = null
  private flashElement: HTMLDivElement | null = null
  private flashLeft = 0
  private flashTime = 0
  private flashStart = 0
  /** The view's own shake (nothing listens to camera-shake): meters, seconds left, seconds so far. */
  private shakeStrength = 0
  private shakeLeft = 0
  private shakeTime = 0
  private readonly offset = new Vector3()
  private shifted: Object3D | null = null
  /** The camera the game draws from (to leave effects off screen out). */
  camera: () => Camera | null = () => null

  constructor(
    private readonly game: ImpactGame,
    /** Where the flash goes (the game's HTML over the canvas); null in tests. */
    private readonly overlay: () => HTMLElement | null = () => null,
  ) {}

  /** An effect started or burst (`impacts`: IMPACT_START | IMPACT_BURST) at `where`. */
  play(impact: Impact, impacts: number, where: Object3D | null, now = performance.now()): void {
    const wanted = impact.when === 'bursts' ? (impacts & IMPACT_BURST) !== 0 : (impacts & IMPACT_START) !== 0
    if (!wanted || !this.onScreen(where)) return
    const scale = shakingScale(this.setting())
    const a = impactAmounts(impact, scale)
    if (a.shake > 0) this.shake(impactAmounts(impact, 1).shake, scale, a.shakeSeconds)
    if (a.flash > 0) this.flash(a.flashColor, a.flash, a.flashSeconds)
    if (a.hitStop > 0) this.freeze(a.hitStop, now)
  }

  private setting(): unknown {
    try {
      return this.game.settings.get(SHAKING_SETTING, 'full')
    } catch {
      return 'full'
    }
  }

  /** Whether the effect is on screen (or near its edge): an explosion far away shakes nothing. */
  private onScreen(where: Object3D | null): boolean {
    const camera = this.camera()
    if (!where || !camera) return true
    where.getWorldPosition(_p)
    camera.updateMatrixWorld()
    _p.applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix)
    if (!Number.isFinite(_p.x) || !Number.isFinite(_p.y)) return true
    return Math.abs(_p.x) <= 1.3 && Math.abs(_p.y) <= 1.3 && _p.z <= 1
  }

  /** `meters`: the shake before the player's setting, `scale`: the setting's share of it. */
  private shake(meters: number, scale: number, seconds: number): void {
    const listeners = this.game.events.listenerCount?.('camera-shake') ?? 1
    // Followers that shake by themselves get the event (as for hits); they scale every shake by the
    // player's setting themselves (FollowCamera2D), so it carries the strength before the setting.
    if (listeners > 0) {
      this.game.events.emit('camera-shake', { strength: meters, seconds })
      return
    }
    this.shakeStrength = Math.max(this.shakeLeft > 0 ? this.shakeStrength : 0, meters * scale)
    this.shakeLeft = Math.max(this.shakeLeft, seconds)
    this.shakeTime = 0
  }

  private flash(color: string, amount: number, seconds: number): void {
    const host = this.overlay()
    if (!host) return
    if (!this.flashElement || this.flashElement.parentElement !== host) {
      this.flashElement?.remove()
      const el = document.createElement('div')
      el.dataset.impactFlash = ''
      // First in the game's HTML: the HUD and menus that come after it stay on top.
      Object.assign(el.style, { position: 'absolute', inset: '0', pointerEvents: 'none', display: 'none' })
      host.prepend(el)
      this.flashElement = el
    }
    // A stronger flash wins over the one fading now.
    const now = this.flashLeft > 0 ? this.flashStart * (this.flashLeft / Math.max(1e-3, this.flashTime)) : 0
    if (amount < now) return
    this.flashElement.style.background = color
    this.flashStart = amount
    this.flashTime = seconds
    this.flashLeft = seconds
    this.flashElement.style.opacity = String(amount)
    this.flashElement.style.display = ''
  }

  private freeze(ms: number, now: number): void {
    const added = this.hitStops.request(ms, now)
    if (added <= 0 || this.savedScale !== null) return
    this.savedScale = this.game.time.scale
    this.game.time.scale = HIT_STOP_SCALE
  }

  /** Whether a hit-stop holds the game now. */
  get frozen(): boolean {
    return this.savedScale !== null
  }

  /** Every frame, in real seconds (the flash fades and the freeze ends on real time). */
  frame(realDt: number, now = performance.now()): void {
    if (this.savedScale !== null && !this.hitStops.frozen(now)) {
      // Code that set its own time.scale meanwhile (a menu, slow motion) keeps it.
      if (this.game.time.scale === HIT_STOP_SCALE) this.game.time.scale = this.savedScale
      this.savedScale = null
    }
    const dt = Math.max(0, Math.min(0.1, realDt))
    if (this.flashLeft > 0 && this.flashElement) {
      this.flashLeft = Math.max(0, this.flashLeft - dt)
      const k = this.flashLeft / Math.max(1e-3, this.flashTime)
      this.flashElement.style.opacity = String(this.flashStart * k)
      if (this.flashLeft <= 0) this.flashElement.style.display = 'none'
    }
    if (this.shakeLeft > 0) {
      this.shakeLeft = Math.max(0, this.shakeLeft - dt)
      this.shakeTime += dt
    }
  }

  /** The view's own shake, moved onto `camera` just for drawing (call `afterDraw` right after). */
  beforeDraw(camera: Object3D): void {
    if (this.shakeLeft <= 0 || this.shakeStrength <= 0) return
    const fade = this.shakeLeft / Math.max(1e-3, this.shakeTime + this.shakeLeft)
    const t = this.shakeTime
    // Along the camera's own right and up, so it shakes the picture in 3D and 2D alike.
    const x = Math.sin(t * 71) * this.shakeStrength * fade
    const y = Math.cos(t * 57) * this.shakeStrength * fade
    this.offset.set(x, y, 0).applyQuaternion(camera.quaternion)
    camera.position.add(this.offset)
    camera.updateMatrixWorld()
    this.shifted = camera
  }

  afterDraw(): void {
    if (!this.shifted) return
    this.shifted.position.sub(this.offset)
    this.shifted.updateMatrixWorld()
    this.shifted = null
  }

  /** A new scene (or the game stopped): no freeze, flash or shake carries over. */
  reset(): void {
    if (this.savedScale !== null && this.game.time.scale === HIT_STOP_SCALE) this.game.time.scale = this.savedScale
    this.savedScale = null
    this.hitStops.reset()
    this.flashLeft = 0
    if (this.flashElement) this.flashElement.style.display = 'none'
    this.shakeLeft = 0
    this.afterDraw()
  }

  dispose(): void {
    this.reset()
    this.flashElement?.remove()
    this.flashElement = null
  }
}
