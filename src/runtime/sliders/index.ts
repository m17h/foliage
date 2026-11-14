/**
 * `game.sliders`: the project's sliders in the running game.
 *
 * Every slider's value is readable (`game.sliders.get('grass')`), with change
 * notifications, so game code can follow a slider for anything; behavior
 * parameters can follow one by declaring `slider: '<id>'`. While the game
 * runs in the editor, the editor sends the sliders as the user moves them
 * and the game applies their targets at once (the look, objects, terrain);
 * the saved files already hold the values, so a game starting from them
 * needs nothing applied. Game code may move a slider too
 * (`game.sliders.set`), e.g. from a settings menu: that lasts for the run.
 */
import { MathUtils, OrthographicCamera, PerspectiveCamera } from 'three'
import type { Environment, SceneDoc } from '@shared/scene'
import { SLIDERS_FILE, coerceSliderValue, parseSliders, type Slider, type SliderValue, type SlidersDoc, type TargetValue } from '@shared/sliders/format'
import {
  baseOf,
  entityFieldSegments,
  environmentValue,
  fieldInfo,
  fitValue,
  getPath,
  isSceneTarget,
  layerValue,
  parseOn,
  withLayerValue,
  setPath,
  splitField,
  terrainValue,
  type ParsedOn,
} from '@shared/sliders/address'
import { applyToScene, applyToTerrain, type TargetWrite } from '@shared/sliders/apply'
import { mapTargetValue, tidyValue } from '@shared/sliders/mapping'
import type { BehaviorInfo } from '@shared/behavior'
import type { Layer2D } from '@shared/layers2d/format'
import { applyLightComponent, applyMeshComponent } from '../render/look'
import type { LightComponent, MeshComponent } from '@shared/scene'
import type { EntityImpl, SceneWorld } from '../world'
import type { TerrainAssets } from '../terrain/runtime'

export type { SliderValue }

/** What game code sees of a slider. */
export interface SliderInfo {
  readonly id: string
  readonly label: string
  readonly group: string | null
  readonly kind: 'number' | 'switch' | 'color' | 'choice'
  readonly min: number | null
  readonly max: number | null
  readonly options: readonly string[] | null
  readonly value: SliderValue
}

/** `game.sliders` (see api.ts). */
export interface Sliders {
  /** A slider's value (number, true/false, "#rrggbb" or the chosen option); `fallback` (default undefined) when there is no such slider. */
  get<T extends SliderValue = number>(id: string, fallback?: T): T
  has(id: string): boolean
  /** Every slider, in the order the editor shows them. */
  list(): SliderInfo[]
  /**
   * Calls `fn` when the slider moves (`'*'`: any slider), right away with the
   * current value when `immediate` is true. Returns a function that stops it;
   * it also stops when the calling behavior's entity is destroyed.
   */
  on(id: string, fn: (value: SliderValue, id: string) => void, options?: { immediate?: boolean }): () => void
  /** Moves a slider for this run (what it drives follows), e.g. from a settings menu. Not saved. */
  set(id: string, value: SliderValue): void
}

export interface SliderHost {
  readonly world: SceneWorld
  readonly terrains: TerrainAssets
  scenePath(): string
  environment(): Environment | null
  setEnvironment(environment: Environment): void
  setTimeOfDay(hours: number): void
  /** Registers a cleanup with the calling behavior (or the game). */
  own(dispose: () => void): void
  warn(message: string): void
  /** Something changed on screen. */
  changed(): void
  /** The running 2D scene's layers (their specs are drawn every frame), or null. */
  layers?(): Layer2D[] | null
}

/** Reads and validates sliders.json. Never throws; a missing file is no sliders. */
export async function loadSliders(url: string, fetchFn: typeof fetch = fetch): Promise<{ doc: SlidersDoc | null; error?: string }> {
  try {
    const response = await fetchFn(url)
    if (response.status === 404) return { doc: null }
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const parsed = parseSliders(await response.text())
    return parsed.ok ? { doc: parsed.doc } : { doc: null, error: `${SLIDERS_FILE} is not valid, so the game has no sliders until it is fixed:\n${parsed.error}` }
  } catch (error) {
    return { doc: null, error: `${SLIDERS_FILE} could not be read (${error instanceof Error ? error.message : String(error)}).` }
  }
}

const TERRAIN_EVERY_MS = 70

const driveKey = (s: Slider) => JSON.stringify([s.kind, s.min, s.max, s.options, s.value, s.targets.map((t) => ({ ...t, base: undefined, origin: undefined }))])

export class SlidersImpl implements Sliders {
  private doc: SlidersDoc | null = null
  /** What the saved files hold, per slider (applied when a scene starts with different values). */
  private saved = new Map<string, string>()
  private applied = new Map<string, string>()
  private readonly listeners = new Map<string, Set<(value: SliderValue, id: string) => void>>()
  /** Bases for matches the file has none for (objects spawned at run time), first seen value. */
  private readonly runtimeBases = new Map<string, TargetValue>()
  private warned = new Set<string>()

  constructor(private readonly host: SliderHost) {}

  // --- loading ------------------------------------------------------------------------------

  /** The saved file, read at boot: its values are already in the scene files. */
  useFile(doc: SlidersDoc | null): void {
    this.doc = doc
    this.saved = new Map((doc?.sliders ?? []).map((s) => [s.id, driveKey(s)]))
    this.applied = new Map(this.saved)
  }

  /** The editor's sliders (sent on start and whenever they change): what moved is applied now. */
  fromHost(value: unknown, live = false): string | null {
    const parsed = parseSliders(JSON.stringify(value ?? {}))
    if (!parsed.ok) return parsed.error
    const before = new Map((this.doc?.sliders ?? []).map((s) => [s.id, s]))
    this.doc = parsed.doc
    this.live = live
    for (const slider of parsed.doc.sliders) {
      if (this.applied.get(slider.id) !== driveKey(slider)) this.apply(slider)
      const was = before.get(slider.id)
      if (!was || was.value !== slider.value) this.emit(slider.id, slider.value)
    }
    // The drag ended: the last terrain values land now and colliders catch up (scattered objects a density hid).
    if (!live) {
      if (this.terrainTimer) {
        clearTimeout(this.terrainTimer)
        this.flushTerrain()
      }
      this.host.terrains?.settle()
    }
    return null
  }

  /** A slider is being dragged in the editor (costly rebuilds wait for the end). */
  private live = false

  /** A scene started: sliders moved during the run (or not saved yet) apply to it. */
  sceneStarted(): void {
    this.runtimeBases.clear()
    for (const slider of this.doc?.sliders ?? []) {
      const key = driveKey(slider)
      if (this.saved.get(slider.id) !== key) this.apply(slider)
      else this.applied.set(slider.id, key)
    }
  }

  // --- game code ----------------------------------------------------------------------------

  get<T extends SliderValue = number>(id: string, fallback?: T): T {
    const slider = this.find(id)
    if (!slider) {
      if (fallback === undefined && !this.warned.has(id)) {
        this.warned.add(id)
        this.host.warn(`game.sliders.get("${id}"): there is no slider "${id}". Sliders: ${this.ids().join(', ') || 'none yet'}.`)
      }
      return fallback as T
    }
    return slider.value as T
  }

  has(id: string): boolean {
    return !!this.find(id)
  }

  list(): SliderInfo[] {
    return (this.doc?.sliders ?? []).map((s) => ({
      id: s.id,
      label: s.label,
      group: s.group ?? null,
      kind: s.kind,
      min: s.kind === 'number' ? (s.min ?? 0) : null,
      max: s.kind === 'number' ? (s.max ?? 1) : null,
      options: s.options ?? null,
      value: s.value,
    }))
  }

  on(id: string, fn: (value: SliderValue, id: string) => void, options?: { immediate?: boolean }): () => void {
    if (typeof fn !== 'function') throw new TypeError('game.sliders.on(id, fn): fn must be a function.')
    let set = this.listeners.get(id)
    if (!set) this.listeners.set(id, (set = new Set()))
    set.add(fn)
    const off = () => void set!.delete(fn)
    this.host.own(off)
    if (options?.immediate) {
      const slider = this.find(id)
      if (slider) fn(slider.value, id)
    }
    return off
  }

  set(id: string, value: SliderValue): void {
    const slider = this.find(id)
    if (!slider) throw new Error(`game.sliders.set("${id}"): there is no slider "${id}". Sliders: ${this.ids().join(', ') || 'none'}.`)
    const v = coerceSliderValue(slider, value)
    if (v === null) throw new TypeError(`game.sliders.set("${id}", ${JSON.stringify(value)}): not a value for this ${slider.kind} slider.`)
    if (v === slider.value) return
    const next = { ...slider, value: v }
    this.doc = { ...this.doc!, sliders: this.doc!.sliders.map((s) => (s.id === id ? next : s)) }
    this.live = false
    this.apply(next, true)
    this.emit(id, v)
  }

  private find(id: string): Slider | undefined {
    return this.doc?.sliders.find((s) => s.id === id)
  }

  private ids(): string[] {
    return (this.doc?.sliders ?? []).map((s) => s.id)
  }

  private emit(id: string, value: SliderValue): void {
    for (const key of [id, '*']) {
      for (const fn of [...(this.listeners.get(key) ?? [])]) {
        try {
          fn(value, id)
        } catch (error) {
          this.host.warn(`A game.sliders.on("${key}") handler failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    this.followers(id, value)
  }

  // --- parameters that follow a slider ----------------------------------------------------------

  /** Behaviors whose parameters declare `slider: '<id>'` get the value in place. */
  private followers(id: string, value: SliderValue): void {
    for (const entity of this.host.world.entities.values()) {
      for (const instance of entity.instances) {
        const info = instance.behavior.info as BehaviorInfo
        for (const [key, spec] of Object.entries(info.params)) {
          if ((spec as { slider?: string }).slider !== id) continue
          const values = instance.params.values as Record<string, unknown>
          if (spec.type === 'number' && typeof value === 'number') values[key] = value
          else if (spec.type === 'boolean' && typeof value === 'boolean') values[key] = value
          else if ((spec.type === 'color' || spec.type === 'select' || spec.type === 'string') && typeof value === 'string') values[key] = value
        }
      }
    }
  }

  /** The value a parameter declared with `slider` starts with (null: no such slider, use the stored one). */
  followed(id: string): SliderValue | null {
    return this.find(id)?.value ?? null
  }

  // --- applying targets live -----------------------------------------------------------------

  private apply(slider: Slider, fromCode = false): void {
    this.applied.set(slider.id, driveKey(slider))
    const scene = this.host.scenePath()
    const envWrites: TargetWrite[] = []
    for (const target of slider.targets) {
      const parsed = parseOn(target.on)
      if (!parsed.ok) continue
      const on = parsed.on
      if (isSceneTarget(on) && target.scene && target.scene !== scene) continue
      try {
        if (on.type === 'environment') this.applyEnvironment(slider, target, on, envWrites)
        else if (on.type === 'terrain') this.applyTerrain(slider, target, on)
        else if (on.type === 'layer') this.applyLayer(slider, target, on)
        else if (on.type === 'material') {
          // The editor rewrites the material file (the game reloads it); game code cannot change files.
          if (fromCode) this.warnOnce(`Slider "${slider.id}" drives a material file; moving it from game code leaves that material as it is.`)
        } else this.applyEntities(slider, target, on)
      } catch (error) {
        this.warnOnce(`Slider "${slider.id}" could not change ${target.on} ${target.field}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (envWrites.length) {
      const env = this.host.environment()
      if (env) {
        const time = envWrites.find((w) => w.segs[0] === 'sky' && w.segs[1] === 'timeOfDay')
        const rest = envWrites.filter((w) => w !== time)
        const next = applyToScene({ environment: env, entities: [] } as unknown as SceneDoc, rest).environment
        if (time && typeof time.value === 'number') {
          const withTime = { ...next, sky: { ...(next.sky ?? env.sky!), timeOfDay: time.value } } as Environment
          if (withTime !== env) this.host.setEnvironment(withTime)
          this.host.setTimeOfDay(time.value)
        } else if (next !== env) this.host.setEnvironment(next)
      }
    }
    this.host.changed()
  }

  private warnOnce(message: string): void {
    if (this.warned.has(message)) return
    this.warned.add(message)
    this.host.warn(message)
  }

  private value(slider: Slider, target: Slider['targets'][number], on: ParsedOn, key: string, current: TargetValue, info: ReturnType<typeof fieldInfo>): TargetValue | null {
    const stored = baseOf(target, on, key)
    let base: TargetValue
    if (stored.has && stored.value !== null) base = stored.value
    else {
      const k = `${target.on}|${target.field}|${key}`
      if (!this.runtimeBases.has(k)) this.runtimeBases.set(k, current)
      base = this.runtimeBases.get(k)!
    }
    const mapped = mapTargetValue(slider, slider.value, target, base)
    return mapped === null ? null : fitValue(info, tidyValue(mapped))
  }

  private applyLayer(slider: Slider, target: Slider['targets'][number], on: Extract<ParsedOn, { type: 'layer' }>): void {
    const spec = this.host.layers?.()?.find((l) => l.id === on.id)
    if (!spec) return
    const segs = splitField(target.field)
    const info = fieldInfo('layer', segs)
    const { value: current } = layerValue(spec, segs)
    if (current === undefined) return
    const value = this.value(slider, target, on, spec.id, current, info)
    if (value === null) return
    // In place: the compositor reads the spec every frame (like game.layers does).
    const next = withLayerValue(spec, segs, value)
    if (segs[0] === 'fill') spec.fill = next.fill
    else (spec as Record<string, unknown>)[segs[0]!] = (next as Record<string, unknown>)[segs[0]!]
  }

  private applyEnvironment(slider: Slider, target: Slider['targets'][number], on: ParsedOn, writes: TargetWrite[]): void {
    const env = this.host.environment()
    if (!env) return
    let segs = splitField(target.field)
    if (segs.length === 1 && segs[0] === 'timeOfDay') segs = ['sky', 'timeOfDay']
    const info = fieldInfo('environment', segs)
    const { value: current } = environmentValue(env, segs)
    if (current === undefined) return
    const value = this.value(slider, target, on, '', current, info)
    if (value !== null) writes.push({ kind: 'environment', key: '', segs, value })
  }

  private applyTerrain(slider: Slider, target: Slider['targets'][number], on: Extract<ParsedOn, { type: 'terrain' }>): void {
    let path = on.path
    if (!path) {
      for (const e of this.host.world.entities.values()) {
        const file = (e.components.terrain as { file?: string } | undefined)?.file
        if (file) {
          path = file
          break
        }
      }
    }
    if (!path) return
    const loaded = this.host.terrains.get(path)
    if (!loaded) return
    const segs = splitField(target.field)
    const info = fieldInfo('terrain', segs)
    const { value: current } = terrainValue(loaded.doc, segs)
    if (current === undefined) return
    const value = this.value(slider, target, on, path, current, info)
    if (value === null) return
    this.terrainWrite(path, segs, value)
  }

  /** Terrain descriptions change at most every TERRAIN_EVERY_MS while a slider is dragged (grass regrows around the camera); the last value always lands. */
  private readonly terrainPending = new Map<string, { segs: string[]; value: TargetValue }[]>()
  private terrainTimer: ReturnType<typeof setTimeout> | null = null
  private terrainLast = 0

  private terrainWrite(path: string, segs: string[], value: TargetValue): void {
    const list = this.terrainPending.get(path) ?? []
    const i = list.findIndex((w) => w.segs.join('.') === segs.join('.'))
    if (i >= 0) list[i] = { segs, value }
    else list.push({ segs, value })
    this.terrainPending.set(path, list)
    const wait = TERRAIN_EVERY_MS - (performance.now() - this.terrainLast)
    if (wait <= 0 && !this.terrainTimer) this.flushTerrain()
    else this.terrainTimer ??= setTimeout(() => this.flushTerrain(), Math.max(0, wait))
  }

  private flushTerrain(): void {
    this.terrainTimer = null
    this.terrainLast = performance.now()
    for (const [p, writes] of this.terrainPending) {
      const loaded = this.host.terrains.get(p)
      if (!loaded) continue
      const doc = applyToTerrain(loaded.doc, p, writes.map((w) => ({ kind: 'terrain' as const, key: p, segs: w.segs, value: w.value })))
      if (doc !== loaded.doc) this.host.terrains.setDescription(p, doc, this.live)
    }
    this.terrainPending.clear()
    this.host.changed()
  }

  private matches(on: ParsedOn): EntityImpl[] {
    const world = this.host.world
    switch (on.type) {
      case 'object': {
        const e = world.getEntity(on.id)
        return e ? [e] : []
      }
      case 'tag':
        return world.findByTag(on.tag)
      case 'behavior':
        return world.findByBehavior(on.name)
      case 'all':
        return [...world.entities.values()].filter((e) => !e.destroyed && (e.components as Record<string, unknown>)[on.component] !== undefined)
      default:
        return []
    }
  }

  private applyEntities(slider: Slider, target: Slider['targets'][number], on: ParsedOn): void {
    const segs = entityFieldSegments(on, target.field)
    const [root, behavior, param] = segs
    for (const entity of this.matches(on)) {
      let spec = null
      if (root === 'behaviors' && behavior && param) {
        const instance = entity.instances.find((i) => i.name === behavior)
        if (!instance) continue
        spec = (instance.behavior.info as BehaviorInfo).params[param] ?? null
        if (!spec) continue
      }
      const info = fieldInfo('entity', segs, spec)
      const current = this.currentOf(entity, segs, spec)
      if (current === undefined) continue
      const value = this.value(slider, target, on, entity.id, current, info)
      if (value === null) continue
      this.setOn(entity, segs, value)
    }
  }

  private currentOf(entity: EntityImpl, segs: string[], spec: { default?: unknown } | null): TargetValue | undefined {
    const [root, ...rest] = segs
    if (root === 'enabled') return entity.enabled
    if (root === 'transform') {
      const o = entity.object3D
      const [part, axis] = rest
      const vec = part === 'position' ? o.position.toArray() : part === 'scale' ? o.scale.toArray() : part === 'rotation' ? [o.rotation.x, o.rotation.y, o.rotation.z].map((r) => MathUtils.radToDeg(r)) : null
      if (!vec) return undefined
      if (axis === undefined) return vec as number[]
      const i = { x: 0, y: 1, z: 2 }[axis as 'x'] ?? Number(axis)
      return vec[i]
    }
    const direct = getPath(entity.components, segs)
    if (direct !== undefined) return direct as TargetValue
    if (root === 'behaviors' && spec && 'default' in spec) return spec.default as TargetValue
    return undefined
  }

  /** Sets one field on a live entity: the three.js objects, physics and the entity's data follow. */
  private setOn(entity: EntityImpl, segs: string[], value: TargetValue): void {
    const [root, ...rest] = segs
    if (root === 'enabled') {
      if (typeof value === 'boolean') entity.enabled = value
      return
    }
    if (root === 'transform') {
      const [part, axis] = rest
      const o = entity.object3D
      const target = part === 'position' ? o.position : part === 'scale' ? o.scale : null
      if (part === 'rotation') {
        const deg = [MathUtils.radToDeg(o.rotation.x), MathUtils.radToDeg(o.rotation.y), MathUtils.radToDeg(o.rotation.z)]
        const next = axis === undefined && Array.isArray(value) ? value : deg.map((v, i) => (i === ({ x: 0, y: 1, z: 2 }[axis as 'x'] ?? Number(axis)) ? Number(value) : v))
        o.rotation.set(MathUtils.degToRad(next[0]!), MathUtils.degToRad(next[1]!), MathUtils.degToRad(next[2]!))
      } else if (target) {
        if (axis === undefined && Array.isArray(value)) target.set(value[0]!, value[1]!, value[2]!)
        else target.setComponent({ x: 0, y: 1, z: 2 }[axis as 'x'] ?? Number(axis), Number(value))
      }
      o.updateMatrixWorld(true)
      return
    }
    if (root === 'behaviors') {
      const [behavior, param] = rest
      const stored = ((entity.components.behaviors as Record<string, Record<string, unknown>> | undefined)?.[behavior!] ?? {})
      this.host.world.setParams(entity.id, behavior!, { ...stored, [param!]: value })
      return
    }
    const components = entity.components as Record<string, unknown>
    const component = components[root!]
    if (component === undefined) return
    const next = setPath(component, rest, value) as Record<string, unknown>
    // Built-in parts keep their loaded data in step (spawned clones copy it).
    if (component && typeof component === 'object') Object.assign(component as object, next)
    else components[root!] = next
    const field = rest[0]
    switch (root) {
      case 'light':
        if (entity.light) applyLightComponent(entity.light, components.light as LightComponent)
        return
      case 'mesh':
        if (entity.mesh) applyMeshComponent(entity.mesh, entity.mesh.material, components.mesh as MeshComponent)
        return
      case 'camera': {
        const camera = entity.camera
        if (!camera || !field) return
        if (camera instanceof PerspectiveCamera && (field === 'fov' || field === 'near' || field === 'far')) camera[field] = Number(value)
        if (camera instanceof OrthographicCamera && (field === 'near' || field === 'far')) camera[field] = Number(value)
        camera.updateProjectionMatrix()
        return
      }
      case 'sprite':
      case 'model':
      case 'body':
      case 'collider': {
        const part = (entity as unknown as Record<string, Record<string, unknown> | null>)[root]
        if (part && field && rest.length === 1 && field in part) part[field] = value
        return
      }
      default:
        // Custom data: the game reads it with entity.data / components.
        if (typeof entity.setData === 'function') entity.setData(root!, next)
    }
  }
}
