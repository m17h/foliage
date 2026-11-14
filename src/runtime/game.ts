/**
 * The running game: owns the renderer, physics, input, the scene world and
 * the game loop, and implements the `Game` object handed to game code.
 *
 * Frame order:
 *   1. input for this frame (keyboard/mouse/gamepad/synthetic)
 *   2. 0..5 fixed steps: fixedUpdate hooks -> physics step -> collision hooks
 *   3. timers (after/every)
 *   4. update hooks
 *   5. lateUpdate hooks (cameras)
 *   6. render
 */
import { Box3, OrthographicCamera, PerspectiveCamera, Sphere, Vector2, Vector3, type Mesh } from 'three'
import type { ErrorOrigin, HostMessage } from '@shared/play'
import { parseScene, type CameraComponent, type Components, type Environment, type SceneDoc, type SceneMode } from '@shared/scene'
import type { Behavior, Entity, EntitySpec, Game, GameSetup, SpawnOptions } from './api'
import type { Registry } from './behaviors'
import { GameClock } from './clock'
import { runFrame } from './frame'
import { errorParts, type Host } from './host'
import type { LoadedControls } from './controls'
import { bindDomInput, InputState, pollGamepads } from './input'
import { PhysicsWorld } from './physics/world'
import { PrimitiveLibrary } from './render/primitives'
import { GameRenderer } from './render/renderer'
import { SkyControlImpl } from './sky-control'
import { MaterialLibrary } from './render/materials/library'
import { setSpritePixelSnap, SpriteAssets } from './render/sprites'
import { createModelDecoders, ModelAssets, type DisposableModelDecoders } from './render/models'
import { currentOwner, EventBus, Scope, setFallbackOwner, Timers, withOwner } from './scope'
import { EntityImpl, fitCameraToView, SceneWorld } from './world'
import { TerrainAssets } from './terrain/runtime'
import type { Terrain } from './terrain/api'

const STATS_INTERVAL_MS = 500
/**
 * The browser stops (or slows to about one a second) animation frames in
 * the game's frame while the editor window is minimized, even with the
 * editor kept at full speed. A game that is playing must not stall then (the
 * agent may be play-testing it): when no animation frame came for this
 * long, frames come from a timer instead, until animation frames return.
 */
const FRAME_FALLBACK_MS = 50
/** Frame interval while frames come from the timer (about 60 per second; Windows rounds timers to ~15.6 ms). */
const TIMER_FRAME_MS = 15

/** Project-relative path -> URL of the file served next to the game page. */
export function projectUrl(path: string): string {
  if (typeof path !== 'string' || !path) throw new TypeError('game.url(path) needs a project-relative path like "assets/hero.glb".')
  const clean = path.replace(/\\/g, '/').replace(/^\.?\//, '')
  if (clean.startsWith('/') || clean.split('/').includes('..')) {
    throw new Error(`game.url("${path}"): use a path inside the project, relative to its folder (e.g. "assets/hero.glb").`)
  }
  return new URL(`project/${clean.split('/').map(encodeURIComponent).join('/')}`, document.baseURI).href
}

/** The engine's decoder folder on the game origin (meshopt needs none; without a page URL only meshopt works). */
function decoderBaseUrl(): string | null {
  try {
    return new URL('engine/decoders/', document.baseURI).href
  } catch {
    return null
  }
}

export interface GameRuntimeOptions {
  projectName: string
  registry: Registry
  host: Host
  container: HTMLElement
  /** Prints to the real console without forwarding (errors are already sent as `error` messages). */
  printError: (...args: unknown[]) => void
}

export class GameRuntime implements Game {
  readonly projectName: string
  readonly clock = new GameClock()
  readonly input = new InputState()
  readonly events = new EventBus()
  readonly timers = new Timers()
  readonly ui: HTMLDivElement
  readonly physics: PhysicsWorld
  readonly world: SceneWorld
  readonly view: GameRenderer
  /** Time of day and quality for game code (`game.sky`). */
  readonly sky: SkyControlImpl
  private environment: Environment | null = null
  scenePath = ''
  sceneMode: SceneMode = '3d'
  /** Images and sprite sheets of sprites, shared by every scene of the game. */
  readonly sprites: SpriteAssets
  /** glTF models of model components, shared by every scene of the game. */
  readonly models: ModelAssets
  /** Terrain files of the game's terrains, kept in step with the project while playing in the editor. */
  readonly terrains: TerrainAssets
  /** Materials named by mesh components (built-ins, material files, images). */
  readonly materials: MaterialLibrary
  /** meshopt, Draco and KTX2 decoders (from the engine's files on the game origin). */
  private readonly decoders: DisposableModelDecoders
  private readonly host: Host
  private readonly persistent: Scope
  private readonly primitives = new PrimitiveLibrary()
  private readonly defaultCamera = new PerspectiveCamera(50, 1, 0.1, 2000)
  /** 2D scenes without a camera are framed from the front by this one. */
  private readonly defaultCamera2d = new OrthographicCamera(-5, 5, 5, -5, 0.1, 2000)
  private readonly _pointerRay = { origin: new Vector3(), direction: new Vector3() }
  private active: PerspectiveCamera | OrthographicCamera = this.defaultCamera
  private activeComponent: CameraComponent | undefined
  private activeEntity: EntityImpl | null = null
  private rafId = 0
  private timerId: ReturnType<typeof setTimeout> | undefined
  /** Frames come from the fallback timer (animation frames stopped). */
  private timerFrames = false
  private running = false
  private loading = false
  private stepRequested = false
  private needsRender = true
  private loadChain: Promise<void> = Promise.resolve()
  private readonly reported = new Set<string>()
  private statsStart = 0
  private statsFrames = 0
  private totalFrames = 0
  private statsWork = 0
  private disposers: (() => void)[] = []

  constructor(private readonly options: GameRuntimeOptions) {
    this.projectName = options.projectName
    this.host = options.host
    this.persistent = new Scope((error, origin) => this.report(error, origin))
    setFallbackOwner(this.persistent)

    const container = options.container
    this.view = new GameRenderer(container, (width, height) => this.onResize(width, height), {
      url: projectUrl,
      onChange: () => (this.needsRender = true),
      onError: (message) => this.warn(message),
    })
    this.sky = new SkyControlImpl(this.view, () => this.environment)
    this.ui = document.createElement('div')
    this.ui.dataset.engineUi = ''
    Object.assign(this.ui.style, {
      position: 'absolute',
      inset: '0',
      overflow: 'hidden',
      pointerEvents: 'none',
      userSelect: 'none',
      fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
      color: '#fff',
    })
    container.appendChild(this.ui)

    this.physics = new PhysicsWorld({
      warn: (entity, message) => this.warn(`Entity "${entity.name}": ${message}`),
      geometry: (shape) => this.primitives.get(shape),
    })
    this.sprites = new SpriteAssets({
      url: projectUrl,
      onError: (asset) => this.report(new Error(asset.error ?? `Sprite image "${asset.path}" could not be loaded.`), { hook: 'sprite' }),
      onProblems: (asset, problems) => this.warn(`Sprite sheet "${asset.path}": ${problems.join('; ')}.`),
      onChange: () => (this.needsRender = true),
    })
    this.decoders = createModelDecoders({ baseUrl: decoderBaseUrl(), renderer: this.view.renderer })
    this.models = new ModelAssets({
      url: projectUrl,
      decoders: this.decoders,
      onError: (asset) => this.report(new Error(asset.error ?? `Model "${asset.path}" could not be loaded.`), { hook: 'model' }),
      onProblems: (asset, problems) => this.warn(`Model "${asset.path}": ${problems.join('; ')}.`),
      onChange: () => (this.needsRender = true),
    })
    this.materials = new MaterialLibrary({
      url: projectUrl,
      anisotropy: Math.min(8, this.view.renderer.capabilities?.getMaxAnisotropy?.() ?? 8),
      onChange: () => (this.needsRender = true),
      onError: (message) => this.warn(message),
    })
    this.terrains = new TerrainAssets({ url: projectUrl, onChange: () => (this.needsRender = true), warn: (message) => this.warn(message) })
    this.world = new SceneWorld({
      terrains: this.terrains,
      url: projectUrl,
      physics: this.physics,
      registry: options.registry,
      primitives: this.primitives,
      sprites: this.sprites,
      models: this.models,
      materials: this.materials,
      game: this,
      report: (error, origin) => this.report(error, origin),
      warn: (message) => this.warn(message),
    })
    this.view.scene.add(this.world.root)

    this.input.warn = (message) => this.warn(message)
    this.disposers.push(bindDomInput(this.input, this.view.canvas, (locked) => this.host.post({ type: 'pointer-lock', locked })))
    this.disposers.push(this.host.listen((message) => this.onHostMessage(message)))
    const onVisibility = () => {
      this.clock.resetFrameTime()
      if (document.hidden) this.input.releaseReal()
    }
    document.addEventListener('visibilitychange', onVisibility)
    this.disposers.push(() => document.removeEventListener('visibilitychange', onVisibility))
  }

  // --- errors ---------------------------------------------------------------------------

  /** Reports an error to the host (and the real console). Identical errors outside behaviors are reported once. */
  report(error: unknown, origin?: ErrorOrigin, fatal = false): void {
    const { message, stack } = errorParts(error)
    if (!origin?.behavior || !origin.entityId) {
      const key = `${message}\n${origin?.hook ?? ''}`
      if (this.reported.has(key) && !fatal) return
      if (this.reported.size < 500) this.reported.add(key)
    }
    const where = origin?.behavior
      ? ` (behavior "${origin.behavior}"${origin.hook ? `, ${origin.hook}` : ''}${origin.entityName ? `, entity "${origin.entityName}"` : ''})`
      : ''
    this.options.printError(`[game] ${message}${where}`, error)
    this.host.error(message, stack, origin, fatal)
    if (fatal) this.showFatal(message)
  }

  warn(message: string): void {
    console.warn(message)
  }

  private showFatal(message: string): void {
    const box = document.createElement('div')
    Object.assign(box.style, {
      position: 'absolute',
      left: '16px',
      right: '16px',
      bottom: '16px',
      padding: '12px 14px',
      borderRadius: '8px',
      background: 'rgba(120, 20, 30, 0.85)',
      font: '13px/1.45 ui-monospace, Consolas, monospace',
      whiteSpace: 'pre-wrap',
    })
    box.textContent = `The game could not continue:\n${message}`
    this.ui.appendChild(box)
  }

  // --- Game API -----------------------------------------------------------------------------

  get scene() {
    return this.view.scene
  }
  get renderer() {
    return this.view.renderer
  }
  get camera(): PerspectiveCamera | OrthographicCamera {
    return this.active
  }
  get time() {
    return this.clock
  }
  /** The scene's terrain (the first one), or null. */
  get terrain(): Terrain | null {
    return this.world.firstTerrain()
  }
  get entities(): readonly Entity[] {
    return [...this.world.list]
  }

  setCamera(camera: Entity | PerspectiveCamera | OrthographicCamera): void {
    if (camera instanceof EntityImpl) {
      if (!camera.camera) throw new Error(`game.setCamera: entity "${camera.name}" has no camera component.`)
      this.useCamera(camera.camera, (camera.components as Components).camera, camera)
    } else if (camera instanceof PerspectiveCamera || camera instanceof OrthographicCamera) {
      this.useCamera(camera, undefined, null)
    } else {
      throw new TypeError('game.setCamera(camera) needs an entity with a camera component or a THREE.PerspectiveCamera / OrthographicCamera.')
    }
  }

  private useCamera(camera: PerspectiveCamera | OrthographicCamera, component: CameraComponent | undefined, entity: EntityImpl | null): void {
    this.active = camera
    this.activeComponent = component
    this.activeEntity = entity
    this.fitActiveCamera()
    this.needsRender = true
  }

  /** Fits the active camera to the view (pixel-perfect cameras work in device pixels). */
  private fitActiveCamera(): void {
    const ratio = this.view.renderer.getPixelRatio()
    fitCameraToView(this.active, Math.floor(this.view.width * ratio), Math.floor(this.view.height * ratio), this.activeComponent)
  }

  pointerToWorld(target = new Vector3(), planeZ = 0): Vector3 {
    const camera = this.active
    const ndc = this.input.pointerNdc
    const { origin, direction } = this._pointerRay
    camera.updateMatrixWorld()
    if (camera instanceof OrthographicCamera) {
      origin.set(ndc.x, ndc.y, -1).unproject(camera)
      direction.set(0, 0, -1).transformDirection(camera.matrixWorld)
    } else {
      origin.setFromMatrixPosition(camera.matrixWorld)
      direction.set(ndc.x, ndc.y, 0.5).unproject(camera).sub(origin).normalize()
    }
    // Where the pointer's ray crosses the plane z = planeZ (or the point on the near plane when parallel).
    if (Math.abs(direction.z) < 1e-9) return target.copy(origin)
    const t = (planeZ - origin.z) / direction.z
    return target.copy(origin).addScaledVector(direction, t)
  }

  getEntity(id: string): Entity | null {
    return this.world.getEntity(id)
  }
  findByName(name: string): Entity | null {
    return this.world.findByName(name)
  }
  findByTag(tag: string): Entity[] {
    return this.world.findByTag(tag)
  }
  findByBehavior(behavior: Behavior<any, any> | string): Entity[] {
    return this.world.findByBehavior(behavior)
  }
  spawn(source: EntitySpec | Entity, options?: SpawnOptions): Entity {
    return this.world.spawn(source, options)
  }
  after(seconds: number, fn: () => void): () => void {
    return this.timers.after(seconds, fn)
  }
  every(seconds: number, fn: () => void): () => void {
    return this.timers.every(seconds, fn)
  }
  url(path: string): string {
    return projectUrl(path)
  }

  addUI(content: string | HTMLElement): HTMLElement {
    let element: HTMLElement
    if (typeof content === 'string') {
      const template = document.createElement('template')
      template.innerHTML = content.trim()
      const first = template.content.firstElementChild
      if (template.content.childElementCount === 1 && first instanceof HTMLElement) element = first
      else {
        element = document.createElement('div')
        element.append(template.content)
      }
    } else if (content instanceof HTMLElement) {
      element = content
    } else {
      throw new TypeError('game.addUI(content) needs an HTML string or an HTMLElement.')
    }
    this.ui.appendChild(element)
    currentOwner()?.own(() => element.remove())
    return element
  }

  // --- scenes -------------------------------------------------------------------------------

  loadScene(path: string): Promise<void> {
    if (typeof path !== 'string' || !path.endsWith('.scene.json')) {
      return Promise.reject(new Error(`game.loadScene(path) needs a scene file path like "scenes/level2.scene.json" (got ${JSON.stringify(path)}).`))
    }
    this.loading = true
    const run = this.loadChain.then(() => this.doLoad(path))
    this.loadChain = run.catch(() => {})
    return run
  }

  private async doLoad(path: string): Promise<void> {
    // Let the current frame finish before tearing the scene down.
    await Promise.resolve()
    this.loading = true
    try {
      this.world.destroyAll()
      this.activeEntity = null
      let text: string
      try {
        const response = await fetch(projectUrl(path))
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        text = await response.text()
      } catch (error) {
        throw new Error(`Could not read scene "${path}": ${errorParts(error).message}. Check that the file exists.`)
      }
      const parsed = parseScene(text)
      if (!parsed.ok) throw new Error(`Scene "${path}" is not valid:\n${parsed.error}`)
      // Sprites show (and `auto` colliders fit them) from the first frame.
      await this.world.preload(parsed.doc)
      this.startScene(path, parsed.doc)
    } catch (error) {
      this.report(error, undefined, true)
      throw error
    } finally {
      this.loading = false
    }
  }

  /** Builds a parsed scene and starts it. */
  startScene(path: string, doc: SceneDoc): void {
    this.scenePath = path
    this.sceneMode = doc.mode
    this.physics.planar = doc.mode === '2d'
    this.physics.gravity.set(doc.gravity[0], doc.gravity[1], doc.gravity[2])
    this.environment = doc.environment
    this.sky.reset()
    this.view.setEnvironment(doc.environment, doc.mode)
    this.clock.reset()
    this.timers.rebase(0)
    this.world.load(doc)
    this.pickCamera()
    this.needsRender = true
    this.host.post({ type: 'started', scene: path })
  }

  /** First enabled camera entity in document order, else a default camera framing the scene. */
  private pickCamera(): void {
    const entity = this.world.cameraEntities.find((e) => e.active && e.camera)
    if (entity?.camera) {
      this.useCamera(entity.camera, (entity.components as Components).camera, entity)
      return
    }
    if (this.sceneMode === '2d') {
      this.frameDefaultCamera2d()
      this.useCamera(this.defaultCamera2d, undefined, null)
      return
    }
    this.frameDefaultCamera()
    this.useCamera(this.defaultCamera, undefined, null)
  }

  private frameDefaultCamera(): void {
    const box = new Box3()
    const all = new Box3()
    this.world.root.updateMatrixWorld(true)
    this.world.root.traverseVisible((object) => {
      const mesh = object as Mesh
      if (!mesh.isMesh) return
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
      const b = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld)
      all.union(b)
      const entity = this.world.getEntity(mesh.userData.entityId as string)
      if ((entity?.components as Components | undefined)?.mesh?.shape !== 'plane') box.union(b)
    })
    const bounds = box.isEmpty() ? all : box
    const sphere = bounds.isEmpty() ? new Sphere(new Vector3(), 5) : bounds.getBoundingSphere(new Sphere())
    const radius = Math.max(1, sphere.radius)
    const distance = radius / Math.sin((this.defaultCamera.fov * Math.PI) / 360) + 1
    const direction = new Vector3(0.6, 0.5, 1).normalize()
    this.defaultCamera.position.copy(sphere.center).addScaledVector(direction, distance)
    this.defaultCamera.lookAt(sphere.center)
    this.defaultCamera.far = Math.max(2000, distance * 4)
  }

  /** 2D without a camera entity: look along -Z at everything, from the front. */
  private frameDefaultCamera2d(): void {
    const bounds = new Box3().setFromObject(this.world.root)
    const center = bounds.isEmpty() ? new Vector3() : bounds.getCenter(new Vector3())
    const size = bounds.isEmpty() ? new Vector3(10, 10, 0) : bounds.getSize(new Vector3())
    const camera = this.defaultCamera2d
    camera.position.set(center.x, center.y, Math.max(bounds.isEmpty() ? 0 : bounds.max.z, 0) + 100)
    camera.quaternion.identity()
    const half = Math.max(1, size.y / 2 + 0.5, (size.x / 2 + 0.5) / Math.max(0.1, this.view.aspect))
    camera.top = half
    camera.bottom = -half
    camera.zoom = 1
    camera.updateProjectionMatrix()
  }

  private onResize(_width: number, _height: number): void {
    // GameRenderer reports its first size from inside its constructor, before `this.view` is set;
    // cameras are fitted when they become active anyway.
    if (!this.view) return
    this.fitActiveCamera()
    this.needsRender = true
    if (this.running && !this.loading) this.render()
  }

  // --- host -------------------------------------------------------------------------------

  private onHostMessage(message: HostMessage): void {
    switch (message.type) {
      case 'pause':
        this.clock.paused = true
        break
      case 'resume':
        this.clock.paused = false
        this.clock.resetFrameTime()
        break
      case 'step':
        if (this.clock.paused) this.stepRequested = true
        break
      case 'set-params':
        if (typeof message.entityId === 'string' && typeof message.behavior === 'string') {
          this.world.setParams(message.entityId, message.behavior, message.params ?? {})
        }
        break
      case 'set-controls':
        this.applyHostControls(message.controls)
        break
      case 'input':
        if (Array.isArray(message.events)) this.input.applySynthetic(message.events)
        break
      case 'files-changed':
        if (Array.isArray(message.paths)) {
          for (const path of message.paths.slice(0, 200)) {
            if (typeof path !== 'string') continue
            this.sprites.invalidate(path)
            this.view.look.invalidateFile(path)
            if (this.terrains.concerns(path)) void this.terrains.invalidate(path).then(() => this.world.flushTerrainPhysics())
            else this.world.terrainFileChanged(path)
            this.materials.invalidate(path)
          }
        }
        break
      case 'snapshot':
        this.host.post({
          type: 'snapshot',
          requestId: message.requestId,
          snapshot: this.world.snapshot(this.scenePath, this.clock.elapsed, this.clock.frame, this.clock.paused),
        })
        break
    }
  }

  // --- loop -------------------------------------------------------------------------------

  /** Runs the project's game.ts default export under the persistent owner. */
  /** True once the editor sent the controls; they win over the copy of controls.json read at boot. */
  private controlsFromHost = false

  /** Controls sent by the editor (the Controls screen changed, or the game just started). */
  applyHostControls(controls: unknown): void {
    const error = this.input.setControlsFrom(controls)
    if (error) {
      this.warn(`The editor sent controls that are not valid; the previous controls stay in effect:
${error}`)
      return
    }
    this.controlsFromHost = true
  }

  /** Controls read from controls.json at boot, unless the editor already sent newer ones. */
  useControlsFile(loaded: LoadedControls): void {
    if (loaded.error) this.report(new Error(loaded.error), { hook: 'controls.json' })
    if (!this.controlsFromHost) this.input.setControls(loaded.doc)
  }

  async runEntry(entry: Record<string, unknown> | null): Promise<void> {
    const setup = entry?.default
    if (setup === undefined) return
    if (typeof setup !== 'function') {
      this.report(new TypeError('game.ts must export a default function: export default defineGame((game) => { ... }).'), { hook: 'game.ts' })
      return
    }
    try {
      const cleanup = await withOwner(this.persistent, () => (setup as GameSetup)(this))
      if (typeof cleanup === 'function') this.persistent.own(cleanup as () => void)
    } catch (error) {
      this.report(error, { hook: 'game.ts' })
    }
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.statsStart = performance.now()
    this.schedule()
  }

  /** Asks for the next frame: an animation frame, or the timer when those stop coming. */
  private schedule(): void {
    this.rafId = requestAnimationFrame(this.frame)
    clearTimeout(this.timerId)
    this.timerId = setTimeout(this.timerFrame, this.timerFrames ? TIMER_FRAME_MS : FRAME_FALLBACK_MS)
  }

  private readonly frame = (now: number): void => {
    this.timerFrames = false
    this.runFrame(now)
  }

  private readonly timerFrame = (): void => {
    if (!this.running) return
    cancelAnimationFrame(this.rafId)
    this.timerFrames = true
    this.runFrame(performance.now())
  }

  private runFrame(now: number): void {
    this.schedule()
    const started = performance.now()
    try {
      this.tick(now)
    } catch (error) {
      // Engine bug or an error outside any behavior: report once, keep going.
      this.report(error, { hook: 'frame' })
    }
    this.statsWork += performance.now() - started
    this.statsFrames++
    this.totalFrames++
    if (started - this.statsStart >= STATS_INTERVAL_MS) this.sendStats(started)
  }

  private sendStats(now: number): void {
    const seconds = (now - this.statsStart) / 1000
    this.host.post({
      type: 'stats',
      stats: {
        fps: Math.round((this.statsFrames / seconds) * 10) / 10,
        frameMs: Math.round((this.statsWork / Math.max(1, this.statsFrames)) * 100) / 100,
        entities: this.world.entities.size,
        bodies: this.physics.bodies.size,
        frames: this.totalFrames,
      },
    })
    this.statsStart = now
    this.statsFrames = 0
    this.statsWork = 0
  }

  private readonly isLoading = () => this.loading

  /** One frame of the game loop. Public for tests and tools. */
  tick(now: number): void {
    if (this.loading) return
    const clock = this.clock
    let plan = clock.advance(now)
    if (clock.paused) {
      if (!this.stepRequested) {
        this.input.endFrame()
        if (this.needsRender) this.render()
        return
      }
      this.stepRequested = false
      plan = clock.singleStep()
    }
    this.input.updateGamepads(pollGamepads())
    if (!runFrame(this, plan, this.isLoading)) return
    this.render()
  }

  private readonly _drawingBuffer = new Vector2()
  /** Runs after world matrices are updated, right before drawing. */
  private readonly prepareRender = (camera: PerspectiveCamera | OrthographicCamera) => {
    this.world.faceCamera(camera)
    this.world.prepareTerrains(camera, this.view.renderer, this.clock.elapsed)
  }

  private render(): void {
    this.needsRender = false
    // The active camera's entity may be gone or disabled: fall back to another camera.
    if (this.activeEntity && (this.activeEntity.destroyed || !this.activeEntity.active)) this.pickCamera()
    try {
      const component = this.activeComponent
      const snap = !!component && component.projection === 'orthographic' && component.pixelPerfect && this.active instanceof OrthographicCamera
      const size = this.view.renderer.getDrawingBufferSize(this._drawingBuffer)
      setSpritePixelSnap(snap, size.x, size.y)
      this.view.render(this.active, this.prepareRender)
    } catch (error) {
      this.report(error, { hook: 'render' })
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId)
    clearTimeout(this.timerId)
    this.running = false
    this.world.destroyAll()
    this.persistent.disposeAll()
    setFallbackOwner(null)
    for (const dispose of this.disposers) dispose()
    this.disposers = []
    this.physics.dispose()
    this.primitives.dispose()
    this.sprites.dispose()
    this.models.dispose()
    this.materials.dispose()
    this.decoders.dispose()
    this.view.dispose()
    this.ui.remove()
  }
}

