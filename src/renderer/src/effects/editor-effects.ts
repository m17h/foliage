/**
 * Effects and weather in the editor viewport, drawn by the same runtime code
 * as Play (runtime/effects). The editor renders only when something changes,
 * so effects show a still frame (as if they had been playing a moment), and
 * move only while there is a reason to:
 *
 *   - the effects of the selected objects play (one-shots replay after a
 *     short pause, so an explosion can be judged);
 *   - "Play effects in the view" (Find, View menu, the Effect section) plays
 *     every effect and the weather;
 *   - weather moves for a few seconds after it is changed.
 *
 * Effects off screen never take frames.
 */
import { Frustum, Matrix4, Vector3, type Camera, type Group, type Object3D, type Scene, type WebGLRenderer } from 'three'
import { EffectComponentSchema, type EffectComponent } from '@shared/effects/format'
import type { Environment, SceneMode } from '@shared/scene'
import type { Quality } from '@shared/look/schema'
import { EffectAssets } from '@runtime/effects/assets'
import { EffectsHost } from '@runtime/effects/host'
import { EffectPlayback, maxLifetime, type EffectContext } from '@runtime/effects/runtime'
import type { EffectView } from '@runtime/effects/view'
import { effectsPreview } from './preview'
import { editorPictures } from './pictures'

const _frustum = new Frustum()
const _matrix = new Matrix4()
const _p = new Vector3()
const _camera = new Vector3()

/** Pause between replays of a one-shot effect while it is selected (seconds). */
const REPLAY_PAUSE = 0.7
/** Seconds the weather keeps moving after it changed. */
const WEATHER_SHOWCASE = 4

interface Entry {
  playback: EffectPlayback
  component: EffectComponent
  group: Group
  bones: BoneSource
  /** Seconds a finished one-shot has waited. */
  waited: number
}

type BoneSource = () => { bone(name: string): Object3D | null } | null

export interface EditorEffectsOptions {
  url(path: string): string
  /** Something loaded or changed: draw again. */
  onChange(): void
}

export class EditorEffects {
  readonly assets: EffectAssets
  readonly host: EffectsHost
  private readonly entries = new Map<string, Entry>()
  private playing = new Set<string>()
  private mode: SceneMode = '3d'
  private pixelsPerUnit = 16
  private environment: Environment | null = null
  private weatherUntil = 0
  private weatherTime = 0
  private clock = 0
  /** Every effect and the weather play ("Play effects in the view"). */
  previewAll = false
  private readonly context: EffectContext

  constructor(root: Object3D, private readonly options: EditorEffectsOptions) {
    this.assets = new EffectAssets({ url: options.url, warn: (message) => console.warn(message), onChange: () => options.onChange(), pictures: editorPictures })
    this.unsubscribePictures = editorPictures.subscribe(() => options.onChange())
    this.host = new EffectsHost(root, editorPictures)
    this.host.snapWetness = true
    this.context = {
      assets: this.assets,
      host: this.host,
      pixelsPerUnit: (style) => (style === 'pixel' || (style === 'auto' && this.mode === '2d') ? this.pixelsPerUnit : 0),
      warn: (message) => console.warn(message),
      // Beam targets: an object of the scene by id, else by name.
      findObject: (ref) => {
        let byName: Object3D | null = null
        let byId: Object3D | null = null
        root.traverse((object) => {
          if (byId || object.userData.effectPart) return
          if (object.userData.entityId === ref) byId = object
          else if (!byName && object.userData.entityId && object.name === ref) byName = object
        })
        return byId ?? byName
      },
    }
    this.previewAll = effectsPreview.getState().all
    this.unsubscribe = effectsPreview.subscribe((state) => {
      if (state.all === this.previewAll) return
      this.previewAll = state.all
      options.onChange()
    })
  }

  private readonly unsubscribe: () => void
  private readonly unsubscribePictures: () => void

  get size(): number {
    return this.entries.size
  }

  /** The scene's environment (weather, wind) and kind (2D effects are pixel art). */
  setScene(environment: Environment, mode: SceneMode, pixelsPerUnit: number, topDown = false): void {
    if (topDown !== this.host.topDown) {
      this.host.topDown = topDown
      this.host.invalidate()
    }
    const weatherBefore = JSON.stringify((this.environment as { weather?: unknown } | null)?.weather ?? null)
    const modeChanged = mode !== this.mode || pixelsPerUnit !== this.pixelsPerUnit
    this.mode = mode
    this.pixelsPerUnit = pixelsPerUnit
    if (environment !== this.environment) {
      this.environment = environment
      this.host.setEnvironment(environment, mode)
      const weatherNow = JSON.stringify((environment as { weather?: unknown }).weather ?? null)
      if (weatherNow !== weatherBefore && weatherNow !== 'null') this.weatherUntil = this.clock + WEATHER_SHOWCASE
    } else if (modeChanged) this.host.setEnvironment(environment, mode)
    if (modeChanged) for (const [id, entry] of this.entries) this.rebuild(id, entry)
  }

  /** Shows (or updates, or removes) the effect of an entity. */
  apply(id: string, group: Group, component: unknown, bones: BoneSource): void {
    const entry = this.entries.get(id)
    if (!component) {
      if (entry) this.remove(id)
      return
    }
    const parsed = EffectComponentSchema.safeParse(component)
    const settings = parsed.success ? parsed.data : EffectComponentSchema.parse({})
    if (entry && entry.group === group && entry.component.effect === settings.effect && entry.component.bone === settings.bone && entry.component.seed === settings.seed) {
      entry.playback.apply(settings)
      entry.component = settings
      this.options.onChange()
      return
    }
    if (entry) this.remove(id)
    const playback = new EffectPlayback(settings.effect, group, settings, this.context, bones, true)
    const next: Entry = { playback, component: settings, group, bones, waited: 0 }
    playback.onView = (view) => this.makeStill(next, view)
    if (playback.view) this.makeStill(next, playback.view)
    this.entries.set(id, next)
    this.host.invalidate()
  }

  private rebuild(id: string, entry: Entry): void {
    const { group, component, bones } = entry
    this.remove(id)
    const playback = new EffectPlayback(component.effect, group, component, this.context, bones, true)
    const next: Entry = { playback, component, group, bones, waited: 0 }
    playback.onView = (view) => this.makeStill(next, view)
    if (playback.view) this.makeStill(next, playback.view)
    this.entries.set(id, next)
  }

  /** A still that reads well: a looping effect as if it had played a while; a one-shot at its most telling moment. */
  private makeStill(entry: Entry, view: EffectView): void {
    entry.group.updateWorldMatrix(true, true)
    const doc = view.doc
    if (doc.loop) {
      if (!doc.prewarm) this.host.warm(view, Math.min(6, Math.max(doc.duration, maxLifetime(doc) * 0.9)))
    } else {
      this.host.warm(view, Math.min(doc.duration, Math.max(0.12, maxLifetime(doc) * 0.3)))
    }
    this.options.onChange()
  }

  remove(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    entry.playback.dispose()
    this.entries.delete(id)
    this.host.invalidate()
  }

  /** The selection: these play. */
  setPlaying(ids: readonly string[]): void {
    this.playing = new Set(ids.filter((id) => this.entries.has(id)))
  }

  /** The scene's objects changed (moved, added): grounds and the roof map are found again. */
  sceneChanged(): void {
    this.host.invalidate()
  }

  /** Effects the editor shows playing right now. */
  get animating(): boolean {
    if (this.previewAll && (this.entries.size > 0 || this.host.weather.active)) return true
    if (this.playing.size > 0) return true
    return this.host.weather.active && this.clock < this.weatherUntil
  }

  /**
   * Advances what plays by `dt` (wall time) for `camera`. Returns true when
   * another frame is needed.
   */
  tick(dt: number, camera: Camera): boolean {
    this.clock += dt
    const ids = this.previewAll ? [...this.entries.keys()] : [...this.playing]
    if (ids.length === 0 && !(this.host.weather.active && (this.previewAll || this.clock < this.weatherUntil))) return false
    camera.updateMatrixWorld()
    _matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    _frustum.setFromProjectionMatrix(_matrix)
    const views: EffectView[] = []
    let need = false
    for (const id of ids) {
      const entry = this.entries.get(id)
      const view = entry?.playback.view
      if (!entry || !view || !isShown(entry.group)) continue
      // Off screen: no frames for it.
      entry.group.getWorldPosition(_p)
      if (view.hasBounds && !_frustum.intersectsSphere(view.bounds) && !_frustum.containsPoint(_p)) continue
      // A few pixels far away: not worth frames either.
      if (_p.distanceTo(_camera.setFromMatrixPosition(camera.matrixWorld)) > 60 + view.doc.extent * 40) continue
      entry.playback.follow()
      if (view.sim.finished || (!view.doc.loop && !view.sim.playing && view.sim.alive === 0)) {
        entry.waited += dt
        if (entry.waited >= REPLAY_PAUSE) {
          entry.waited = 0
          view.sim.restart()
        }
        need = true
        continue
      }
      views.push(view)
    }
    if (views.length) this.host.step(dt, views)
    const weather = this.host.weather.active && (this.previewAll || this.clock < this.weatherUntil)
    if (weather) this.weatherTime += dt
    return need || views.length > 0 || weather
  }

  /** Right before drawing: buffers for the camera, weather around it. */
  prepare(camera: Camera, renderer: WebGLRenderer, scene: Scene, quality: Quality, pixelsPerUnit: number): void {
    if (this.entries.size === 0 && !this.host.weather.active) return
    this.host.prepare(camera, { scene, renderer, quality, pixelsPerUnit, weatherTime: this.weatherTime, surfaceInterval: 0 })
  }

  /** The view of an entity's effect (tests, picking, the inspector's particle count). */
  view(id: string): EffectView | null {
    return this.entries.get(id)?.playback.view ?? null
  }

  /** Plays an entity's effect from its start (the inspector's "Play again"). */
  replay(id: string): void {
    const view = this.view(id)
    if (!view) return
    view.sim.clear()
    view.sim.restart()
    this.options.onChange()
  }

  /** A project file changed. */
  fileChanged(path: string): void {
    this.assets.invalidate(path)
  }

  dispose(): void {
    this.unsubscribe()
    this.unsubscribePictures()
    for (const id of [...this.entries.keys()]) this.remove(id)
    this.host.dispose()
  }
}

function isShown(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false
  return true
}
