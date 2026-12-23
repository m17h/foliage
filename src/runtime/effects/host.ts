/**
 * EffectsHost: everything that moves in the air for one scene, shared by the
 * game and the editor viewport. It keeps the playing effects (components,
 * one-shots spawned by code), the weather and the wind, steps them, gives
 * each effect its ground, sets the light lit particles take, and prepares
 * buffers for the camera right before drawing.
 *
 * Nothing here runs per frame unless something is playing: the editor asks
 * `animating` whether it needs another frame.
 */
import { AmbientLight, Color, DirectionalLight, Group, HemisphereLight, PointLight, Vector3, type Camera, type Object3D, type Scene, type SpotLight, type WebGLRenderer } from 'three'
import type { Environment, SceneMode } from '@shared/scene'
import type { Quality } from '@shared/look/schema'
import { WeatherSchema, type Weather } from '@shared/effects/weather'
import { SceneGround } from './ground'
import { effectLighting } from './material'
import type { EffectView } from './view'
import { WeatherView } from './weather'
import { gustyWind, setSceneWind, type SceneWind } from './wind'
import { EffectsPass } from './pass'
import { WetnessDriver } from './wetness'
import { weatherLayerId } from '@shared/layers2d/ops'
import type { Layer2D } from '@shared/layers2d/format'
import { effectBudget } from './sim'
import type { WorldLook } from '../render/world/world-look'
import type { GroundFn } from './sim'
import { ground2dMode, PlaneGroundCache, type SolidSpans } from './plane'
import { tileSpans } from './tile-ground'
import type { EffectPictures } from './pictures'

const _p = new Vector3()
const _c = new Color()
const _q = new Vector3()
const _points: (PointLight | SpotLight)[] = []

interface Entry {
  view: EffectView
  /** Cached ground under the effect. */
  ground: GroundFn | null
  groundAt: Vector3
  groundTime: number
  /** How far around the effect its floor counts (meters). */
  reach: number
  /** 2D side view: the solid ground around it (asked lazily, made again when it moves or a second passes). */
  plane: PlaneGroundCache | null
  /** 2D top-down: particles land on the line they started on. */
  height: boolean
}

/** 2D ground cache: how far up and down from the effect it asks (meters). */
const PLANE_UP = 16
const PLANE_DOWN = 48

export class EffectsHost {
  readonly weather = new WeatherView()
  readonly ground: SceneGround
  private readonly entries = new Map<EffectView, Entry>()
  wind: SceneWind = { x: 0, z: 0, strength: 0 }
  private weatherSettings: Weather | null = null
  private mode: SceneMode = '3d'
  private time = 0
  private litCount = 0
  /** The scene changed (entities, terrain): the weather's roof map and grounds refresh. */
  private sceneDirty = true

  /** Draws effects after the scene with soft edges and at half resolution (when the picture uses the post stack). */
  readonly pass: EffectsPass
  /** How wet surfaces are (rain). */
  readonly wetness = new WetnessDriver()
  /** The editor shows the weather's wetness at once; the game lets it build up. */
  snapWetness = false
  /** The scene the effects are in (for lighting). */
  scene: Scene | null = null

  /**
   * 2D: what is solid along a vertical line (the game sets physics' `solidSpans`; without it, the scene's
   * solid tiles). `topDown`: the 2D scene is seen from above (no gravity), so particles that hit the ground
   * use a fake height instead.
   */
  solidSpans: SolidSpans | null = null
  topDown = false
  private readonly tiles: ReturnType<typeof tileSpans>

  constructor(private readonly root: Object3D, pictures: EffectPictures | null = null) {
    this.weather.pictures = pictures
    this.ground = new SceneGround(root)
    this.tiles = tileSpans(root)
    this.pass = new EffectsPass({
      passObjects: (out) => {
        for (const view of this.entries.keys()) if (view.object.visible) for (const mesh of view.meshes()) out.push(mesh)
        this.weather.passObjects(out)
      },
    })
  }

  /** Particle budget for a quality level (fewer on Low). */
  setQuality(quality: Quality): void {
    effectBudget.scale = quality === 'low' ? 0.5 : quality === 'medium' ? 0.75 : 1
    this.poolSize = quality === 'low' ? 2 : quality === 'medium' ? 4 : 8
  }

  /**
   * Effect lights: a fixed set (2 on Low, 4 on Medium, 8 on High) placed each frame at the effects nearest the
   * camera. Every lit surface pays for every light, so fifty fires must not mean fifty lights; and the number
   * stays the same while effects come and go. The scene's shaders keep places for them from its start
   * (render/light-room.ts), so the first one does not hold up the game.
   */
  private poolSize = 4
  private readonly lightPool: PointLight[] = []
  private readonly lightGroup = new Group()
  private readonly candidates: { view: EffectView; score: number }[] = []

  /** Pool lights that are still to come once an effect gives light. */
  get lightsToCome(): number {
    return Math.max(0, this.poolSize - this.lightPool.length)
  }

  private placeLights(camera: Camera, scene: Scene | null): void {
    const list = this.candidates
    list.length = 0
    camera.getWorldPosition(_q)
    for (const view of this.entries.keys()) {
      const light = view.light
      if (!light || !(light.intensity > 0.001) || !isShown(view.object)) continue
      view.object.localToWorld(_p.copy(light.position))
      const d2 = _p.distanceToSquared(_q)
      list.push({ view, score: light.intensity / (1 + d2 * 0.05) })
    }
    if (list.length === 0 && this.lightPool.length === 0) return
    // The pool exists from the first lit effect on, sized by Quality.
    while (this.lightPool.length < this.poolSize) {
      const light = new PointLight(0xffffff, 0, 1, 2)
      light.name = 'Effect light'
      light.castShadow = false
      this.lightPool.push(light)
      this.lightGroup.add(light)
    }
    while (this.lightPool.length > this.poolSize) this.lightPool.pop()!.removeFromParent()
    if (scene && this.lightGroup.parent !== scene) scene.add(this.lightGroup)
    list.sort((a, b) => b.score - a.score)
    for (let i = 0; i < this.lightPool.length; i++) {
      const target = this.lightPool[i]!
      const source = list[i]?.view
      if (!source || !source.light) {
        target.intensity = 0
        continue
      }
      const light = source.light
      source.object.localToWorld(target.position.copy(light.position))
      if (!(target.position.lengthSq() < Infinity) || !(light.intensity < Infinity)) {
        target.intensity = 0
        continue
      }
      target.color.copy(light.color)
      target.intensity = light.intensity
      target.distance = light.distance
      target.decay = light.decay
    }
    this.lightGroup.updateMatrixWorld(true)
  }

  /**
   * The frame's lights are final (WorldLook.beginFrame: the sun tinted by the sky, the moon at night):
   * light for lit particles, and each effect's light from point lights near it (a fire lights its smoke).
   */
  /** The scene's visible lights as the frame's walk found them (render/scan.ts); null: walk the scene here. */
  lightList: (() => readonly Object3D[] | null) | null = null

  lights(look: WorldLook | null): void {
    const points = updateEffectLighting(this.scene, look && look.hasSkyLight ? look.skyLight : null, this.lightList?.() ?? null)
    // Never hand a NaN to the particle shaders (it would black out the frame through bloom).
    const lit = effectLighting.value
    if (!(lit.r - lit.r === 0 && lit.g - lit.g === 0 && lit.b - lit.b === 0)) lit.setRGB(0.3, 0.3, 0.3)
    for (const view of this.entries.keys()) {
      if (!view.object.visible) continue
      view.center(_p)
      let r = 0, g = 0, b = 0
      for (const light of points) {
        // World matrices are current here (WorldLook.beginFrame runs after the frame's walk).
        _q.setFromMatrixPosition(light.matrixWorld)
        const d2 = _q.distanceToSquared(_p)
        const range = light.distance > 0 ? light.distance : 50
        if (d2 > range * range) continue
        const window = Math.pow(Math.max(0, 1 - Math.pow(d2 / (range * range), 2)), 2)
        const k = (light.intensity * window * 0.05) / Math.max(0.6, d2)
        r += light.color.r * k
        g += light.color.g * k
        b += light.color.b * k
      }
      view.setNearLight(Math.min(r, 3), Math.min(g, 3), Math.min(b, 3))
    }
  }

  /** The scene's weather and wind (from `environment.weather`). */
  setEnvironment(environment: Environment, mode: SceneMode): void {
    this.mode = mode
    const raw = (environment as { weather?: unknown }).weather
    const parsed = raw ? WeatherSchema.safeParse(raw) : null
    this.weatherSettings = parsed?.success ? parsed.data : null
    this.wind = setSceneWind(this.weatherSettings)
    this.weather.set(this.weatherSettings)
    this.wetness.set(this.weatherSettings, mode, this.snapWetness)
  }

  /**
   * 2D scenes with layers: weather is drawn on the default (world) layer, over the game's objects and under
   * the scene's overlays (mist, color, vignette), which then tint it like everything else.
   */
  setLayers(layers: readonly Layer2D[] | undefined): void {
    // The front-most plain layer, not a mist or wash over everything, so rain reads (layers2d/ops.ts).
    const id = layers && layers.length ? weatherLayerId(layers) : undefined
    if (id) this.weather.object.userData.layer2d = id
    else delete this.weather.object.userData.layer2d
  }

  /** Overrides wind (game code: game.effects.wind). */
  setWind(wind: SceneWind): void {
    this.wind = wind
  }

  add(view: EffectView, reach = 2): void {
    if (this.entries.has(view)) return
    // groundTime -Infinity: its ground is found at its first step.
    this.entries.set(view, { view, ground: null, groundAt: new Vector3(Infinity, 0, 0), groundTime: -Infinity, reach, plane: null, height: false })
    if (view.doc.emitters.some((e) => e.render.lit)) this.litCount++
  }

  remove(view: EffectView): void {
    if (!this.entries.delete(view)) return
    if (view.doc.emitters.some((e) => e.render.lit)) this.litCount--
  }

  get size(): number {
    return this.entries.size
  }

  views(): IterableIterator<EffectView> {
    return this.entries.keys()
  }

  /** Entities, terrains or the camera changed: grounds and the roof map are found again. */
  invalidate(): void {
    this.sceneDirty = true
    this.ground.invalidate()
    this.tiles.invalidate()
    for (const entry of this.entries.values()) entry.groundTime = -Infinity
  }

  /** The ground under an effect (cached: a ray down when it moved or once a second). */
  private groundFor(entry: Entry): GroundFn | null {
    const object = entry.view.object
    object.getWorldPosition(_p)
    const moved = _p.distanceToSquared(entry.groundAt) > 0.25
    if (moved || this.time - entry.groundTime > 1) {
      entry.groundAt.copy(_p)
      entry.groundTime = this.time
      if (this.mode === '2d') {
        // 2D: solid tiles and fixed objects in side view, a fake height top-down (only effects that collide pay).
        const mode = ground2dMode(entry.view.doc, this.topDown)
        entry.height = mode === 'height'
        entry.plane = mode === 'solid' ? new PlaneGroundCache(this.solidSpans ?? this.tiles.spans, _p.y + PLANE_UP, _p.y - PLANE_DOWN, 1 / Math.max(8, entry.view.pixelsPerUnit || 16)) : null
        entry.ground = null
      } else {
        entry.height = false
        entry.plane = null
        entry.ground = this.ground.groundFor(_p.x, _p.y, _p.z, entry.reach)
      }
    }
    return entry.ground
  }

  /** What the view reads this step: wind, ground (3D) or the 2D ground. */
  private environment(entry: Entry, wx: number, wz: number) {
    const ground = this.groundFor(entry)
    entry.view.lastGround = ground
    return { windX: wx, windZ: wz, ground, plane: entry.plane, height: entry.height }
  }

  /** Advances `views` (all when omitted) by `dt` seconds. World matrices must be current. */
  step(dt: number, views?: Iterable<EffectView>): void {
    this.time += dt
    this.wetness.step(dt)
    const [wx, wz] = gustyWind(this.wind, this.time)
    const list = views ?? this.entries.keys()
    for (const view of list) {
      const entry = this.entries.get(view)
      if (!entry) continue
      view.step(dt, this.environment(entry, wx, wz))
      // It started or burst: its impact (shake, flash, hit-stop) plays in the game.
      const impacts = view.sim.impacts
      if (impacts) {
        view.sim.impacts = 0
        if (view.doc.impact) this.onImpact?.(view, impacts)
      }
    }
  }

  /** An effect with an `impact` started or burst (IMPACT_START | IMPACT_BURST): the game plays it (runtime/effects/impact.ts); the editor leaves it unset. */
  onImpact: ((view: EffectView, impacts: number) => void) | null = null

  /** Runs a view ahead (prewarm, editor stills). */
  warm(view: EffectView, seconds: number): void {
    const entry = this.entries.get(view)
    if (!entry) return
    const [wx, wz] = gustyWind(this.wind, this.time)
    view.warm(seconds, this.environment(entry, wx, wz))
    // Running ahead is not playing: a prewarmed effect does not shake the screen as the scene starts.
    view.sim.impacts = 0
  }

  burst(view: EffectView, count: number): void {
    const entry = this.entries.get(view)
    if (!entry) return
    const [wx, wz] = gustyWind(this.wind, this.time)
    view.burst(count, this.environment(entry, wx, wz))
  }

  /** Before drawing: light for lit particles, weather around the camera, particle buffers. */
  prepare(camera: Camera, options: { scene: Scene | null; renderer: WebGLRenderer | null; quality: Quality; pixelsPerUnit?: number; weatherTime?: number; surfaceInterval?: number }): void {
    this.scene = options.scene
    this.setQuality(options.quality)
    for (const view of this.entries.keys()) if (view.object.visible) view.prepare(camera)
    this.placeLights(camera, options.scene)
    if (this.weather.active) {
      if (this.weather.object.parent !== options.scene && options.scene) options.scene.add(this.weather.object)
      this.weather.prepare({
        camera,
        time: options.weatherTime ?? this.time,
        wind: this.wind,
        quality: options.quality,
        mode: this.mode,
        pixelsPerUnit: options.pixelsPerUnit ?? 0,
        renderer: options.renderer,
        scene: options.scene,
        heightAt: this.ground.hasTerrain ? this.ground.heightAt : null,
        surfaceInterval: options.surfaceInterval ?? 0,
        surfaceDirty: this.sceneDirty,
      })
      this.sceneDirty = false
    } else if (this.weather.object.parent) this.weather.object.removeFromParent()
  }

  /** Something needs frames (playing effects or weather). */
  get animating(): boolean {
    if (this.weather.active) return true
    for (const view of this.entries.keys()) if (view.active) return true
    return false
  }

  dispose(): void {
    for (const view of this.entries.keys()) view.dispose()
    this.entries.clear()
    this.weather.dispose()
    this.pass.dispose()
    this.lightGroup.removeFromParent()
    for (const light of this.lightPool) light.dispose()
    this.wetness.reset()
    this.weather.object.removeFromParent()
    setSceneWind(null)
    void this.root
  }
}

/**
 * The light lit particles take: the scene's ambient and hemisphere light,
 * its directional lights (the sun, tinted by the sky), and the sky's light
 * (the fog color is the horizon's color, a good stand-in), so smoke turns
 * warm at sunset and blue at night.
 */
export function updateEffectLighting(scene: Scene | null, sky: Color | null = null, lights: readonly Object3D[] | null = null): (PointLight | SpotLight)[] {
  const out = effectLighting.value
  out.setRGB(0, 0, 0)
  _points.length = 0
  if (!scene) {
    out.setRGB(1, 1, 1)
    return _points
  }
  const visit = (object: Object3D) => {
    const point = object as PointLight
    if (point.isPointLight || (object as SpotLight).isSpotLight) {
      if (point.intensity > 0) _points.push(point)
      return
    }
    const ambient = object as AmbientLight
    if (ambient.isAmbientLight) {
      out.r += ambient.color.r * ambient.intensity
      out.g += ambient.color.g * ambient.intensity
      out.b += ambient.color.b * ambient.intensity
      return
    }
    const hemi = object as HemisphereLight
    if (hemi.isHemisphereLight) {
      _c.copy(hemi.color).lerp(hemi.groundColor, 0.5).multiplyScalar(hemi.intensity)
      out.r += _c.r
      out.g += _c.g
      out.b += _c.b
      return
    }
    const sun = object as DirectionalLight
    if (sun.isDirectionalLight) {
      // Billboards face the camera, so they see the sun from the side: about a third of it.
      const k = sun.intensity * 0.32
      out.r += sun.color.r * k
      out.g += sun.color.g * k
      out.b += sun.color.b * k
    }
  }
  // The lights a walk already found (lights hidden since, such as a sun replaced by cascades, are skipped as a walk would).
  if (lights) {
    for (const light of lights) if (light.visible) visit(light)
  } else scene.traverseVisible(visit)
  const env = scene.environmentIntensity ?? 1
  if (sky) {
    out.r += sky.r
    out.g += sky.g
    out.b += sky.b
  } else if (scene.fog) {
    const fog = scene.fog.color
    out.r += fog.r * env * 0.9
    out.g += fog.g * env * 0.9
    out.b += fog.b * env * 0.9
  } else if (scene.environment) {
    out.r += 0.35 * env
    out.g += 0.37 * env
    out.b += 0.4 * env
  }
  return _points
}

function isShown(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false
  return true
}
