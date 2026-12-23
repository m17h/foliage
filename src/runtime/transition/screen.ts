/**
 * The running game's transitions: the cover over the view while scenes change
 * (above everything the game draws, below the editor's own overlays, which
 * live outside the game's page), `game.transition` for game code, the cover a
 * sequence draws, and "Try it" from the editor.
 *
 * It knows the view: the art pixel of a pixel-perfect camera (so edges are
 * whole art pixels), where an object is on screen (the iris closes on the
 * player), and a picture of the frame (pixelate).
 */
import { Box3, OrthographicCamera, PerspectiveCamera, Vector3 } from 'three'
import type { Entity, Game, ScreenTransition, TransitionOptions } from '../api'
import { DEFAULT_TRANSITION, fadeTransition, isTransitionSpec, OWN_TRANSITIONS, transitionLook, transitionOf, type LegacyFade, type OwnTransitionDraw, type TransitionPoint, type TransitionSpec } from '@shared/transition/format'
import type { TransitionPhase } from '@shared/transition/math'
import { pixelPerfectFit } from '../render/sprites/math'
import { findPlayer } from '../gameplay/kit'
import { TransitionMasks } from './masks'
import { TransitionPlayer } from './player'

export interface TransitionHost {
  readonly game: Game
  /** The HTML layer over the view (`game.ui`). */
  readonly ui: HTMLElement
  /** The view's WebGL canvas. */
  readonly canvas: HTMLCanvasElement
  /** The camera the view is drawn from. */
  camera(): PerspectiveCamera | OrthographicCamera
  /** A pixel-perfect 2D camera's art size, else null. */
  pixelCamera(): { orthoSize: number; pixelsPerUnit: number } | null
  /** Draws a frame now (its picture is read in the same task). */
  renderNow(): void
  /** The running scene's transition (GameRules' "Scene change"; the default fade without them). */
  sceneTransition(): TransitionSpec | null
  warn(message: string): void
  /** The new scene is still being made ready. */
  loading?(): boolean
  /** Where a project file is read from. */
  url(path: string): string
}

const _box = new Box3()
const _v = new Vector3()

/** Loose input (a spec, a legacy fade, a name, options) as a spec over the scene's. */
export function specOf(input: unknown, base: TransitionSpec | null, warn?: (message: string) => void): TransitionSpec | null {
  if (isTransitionSpec(input)) return input
  if (input && typeof input === 'object' && !('kind' in input) && 'seconds' in input && !('out' in input) && !('in' in input) && typeof (input as LegacyFade).color === 'string' && Object.keys(input).length === 2) {
    return fadeTransition(input as LegacyFade)
  }
  return transitionOf(input, base, warn)
}

export class GameTransitions {
  /** The scene-change cover. */
  readonly player: TransitionPlayer
  /** A sequence's cover, under the scene-change one. */
  private sequencePlayer: TransitionPlayer | null = null
  /** What `game.transition.out()` last covered with (`in()` uncovers the same way). */
  private last: TransitionSpec | null = null
  private api: ScreenTransition | null = null

  private readonly masks: TransitionMasks

  constructor(private readonly host: TransitionHost) {
    this.masks = new TransitionMasks((path) => host.url(path), (message) => host.warn(message))
    this.player = new TransitionPlayer(host.ui, this.view(), 1000, 'sceneFade')
  }

  private view() {
    return {
      masks: this.masks,
      artPixel: () => this.artPixel(),
      point: (spec: TransitionSpec, phase: TransitionPhase) => this.pointOf(spec.at, phase),
      picture: () => {
        try {
          this.host.renderNow()
        } catch {
          // The frame as it was last drawn is fine.
        }
        return this.host.canvas
      },
    }
  }

  /** Device pixels of the overlay per art pixel of a pixel-perfect camera, else 0. */
  artPixel(): number {
    const art = this.host.pixelCamera()
    const canvas = this.host.canvas
    if (!art || !canvas.width || !canvas.height) return 0
    const zoom = pixelPerfectFit(canvas.width, canvas.height, art.orthoSize, art.pixelsPerUnit).zoom
    const scale = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1
    const overlay = (this.host.ui.clientWidth || canvas.clientWidth || canvas.width) * scale
    return Math.max(1, zoom * (overlay / canvas.width))
  }

  /** Where an iris closes or opens, in CSS pixels of the view; null: the middle. */
  pointOf(at: TransitionPoint, _phase: TransitionPhase): { x: number; y: number } | null {
    const width = this.host.ui.clientWidth || this.host.canvas.clientWidth
    const height = this.host.ui.clientHeight || this.host.canvas.clientHeight
    if (!width || !height) return null
    if (at === 'center') return null
    if (typeof at === 'object' && 'x' in at) return { x: at.x * width, y: at.y * height }
    const game = this.host.game
    let entity: Entity | null = null
    if (typeof at === 'object' && 'object' in at) entity = game.getEntity(at.object) ?? game.findByName(at.object)
    // An object that isn't in this scene (the new one, coming in): the player.
    if (!entity || entity.destroyed) entity = findPlayer(game)
    if (!entity || entity.destroyed) return null
    try {
      entity.object3D.updateWorldMatrix(true, true)
      _box.setFromObject(entity.object3D)
      if (_box.isEmpty() || !Number.isFinite(_box.min.x) || !Number.isFinite(_box.max.x)) entity.object3D.getWorldPosition(_v)
      else _box.getCenter(_v)
      const camera = this.host.camera()
      camera.updateMatrixWorld()
      _v.project(camera)
      if (!Number.isFinite(_v.x) || !Number.isFinite(_v.y) || _v.z > 1) return null
      return { x: Math.min(width, Math.max(0, (_v.x * 0.5 + 0.5) * width)), y: Math.min(height, Math.max(0, (-_v.y * 0.5 + 0.5) * height)) }
    } catch {
      return null
    }
  }

  // --- scene changes ----------------------------------------------------------------------------

  /** Covers the view for a scene change. Resolves when covered. */
  cover(spec: TransitionSpec, instant = false): Promise<void> {
    return this.player.cover(spec, instant)
  }

  /** Uncovers the view once the new scene's first frames are drawn under it. */
  uncoverAfterFrames(spec: TransitionSpec): void {
    let frames = 0
    let lifted = false
    const lift = () => {
      if (lifted) return
      lifted = true
      void this.player.uncover(spec)
    }
    // A few frames first: the new scene is drawn under the cover before it lifts.
    const wait = () => {
      if (this.host.loading?.()) frames = 0
      if (++frames < 3) requestAnimationFrame(wait)
      else lift()
    }
    requestAnimationFrame(wait)
    // Frames stop while the window is hidden: lift it anyway.
    const anyway = () => {
      if (this.host.loading?.()) setTimeout(anyway, 100)
      else if (frames < 3) lift()
    }
    setTimeout(anyway, 600)
  }

  /** The game drew a frame (pixelate coming in makes its blocks from it). */
  afterRender(): void {
    this.player.takeFrame(this.host.canvas)
  }

  // --- sequences --------------------------------------------------------------------------------

  /** A sequence's cover: 0 clear .. 1 covered, in a color, drawn as a kind (default the fade). */
  sequenceCover(amount: number, color: string, style?: string): void {
    if (!this.sequencePlayer) {
      if (amount <= 0) return
      this.sequencePlayer = new TransitionPlayer(this.host.ui, this.view(), 900, 'sequenceFade')
    }
    const spec = { ...DEFAULT_TRANSITION, ...(this.sceneTransition() ?? {}), kind: 'fade' as const, color }
    const styled = style && style !== 'fade' ? transitionOf(style, spec, (m) => this.warnOnce(m)) : null
    this.sequencePlayer.show(styled ?? spec, amount, 'out')
  }

  private readonly said = new Set<string>()
  private warnOnce(message: string): void {
    if (this.said.has(message)) return
    this.said.add(message)
    this.host.warn(message)
  }

  private sceneTransition(): TransitionSpec | null {
    try {
      return this.host.sceneTransition()
    } catch {
      return null
    }
  }

  // --- game code and the editor ------------------------------------------------------------------

  /** The editor's "Try it" (and Claude's play_game transition): out, a moment covered, back in, on the scene as it is. */
  async tryIt(input: unknown): Promise<void> {
    const spec = specOf(input, this.sceneTransition() ?? DEFAULT_TRANSITION, (m) => this.host.warn(m))
    if (!spec) return
    await this.player.cover(spec)
    await new Promise((resolve) => setTimeout(resolve, 350))
    await this.player.uncover(spec, { keepPicture: true })
  }

  /** `game.transition`. */
  get gameApi(): ScreenTransition {
    if (this.api) return this.api
    const resolve = (input: unknown, fallback: TransitionSpec | null) => specOf(input, fallback ?? this.sceneTransition() ?? DEFAULT_TRANSITION, (m) => this.host.warn(`game.transition: ${m}`))
    const self = this
    this.api = {
      add(name: string, draw: OwnTransitionDraw) {
        if (typeof name !== 'string' || !name.trim() || typeof draw !== 'function') return self.host.warn('game.transition.add takes a name and a function: add("ink", (context, { p, width, height }) => { ... }).')
        if (!OWN_TRANSITIONS.has(name) && transitionLook(name)) self.host.warn(`game.transition.add: "${name}" is already a transition's name, so the built-in one plays. Give yours another name.`)
        OWN_TRANSITIONS.set(name, draw)
      },
      out(options?: TransitionOptions | string) {
        const spec = resolve(normalizeOptions(options), null)
        self.last = spec
        if (!spec) return Promise.resolve()
        return self.player.cover(spec)
      },
      in(options?: TransitionOptions | string) {
        const spec = options === undefined && self.last ? self.last : resolve(normalizeOptions(options), self.last)
        self.last = null
        if (!spec) {
          self.player.clear()
          return Promise.resolve()
        }
        return self.player.uncover(spec)
      },
      get covered() {
        return self.player.covering
      },
    }
    return this.api
  }

  dispose(): void {
    this.player.dispose()
    this.sequencePlayer?.dispose()
    this.sequencePlayer = null
  }
}

/** Game code may pass an Entity as `at`: its id. */
function normalizeOptions(options: unknown): unknown {
  if (!options || typeof options !== 'object') return options
  const o = options as Record<string, unknown>
  const at = o.at
  if (at && typeof at === 'object' && typeof (at as { id?: unknown }).id === 'string' && 'object3D' in (at as object)) return { ...o, at: { object: (at as { id: string }).id } }
  return options
}
