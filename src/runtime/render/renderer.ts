/**
 * The game's renderer: canvas, WebGL renderer, environment lighting, sizing,
 * directional shadows that follow moving things, and context loss. Looks the
 * same as the editor viewport (see ./look). Sky, fog, cascaded sun shadows
 * and post-processing come from ./world (WorldLook), shared with the editor.
 */
import {
  AmbientLight,
  Box3,
  Color,
  DirectionalLight,
  DoubleSide,
  InstancedMesh,
  Mesh,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Light,
  type Material,
  type Texture,
  type WebGLRenderTarget,
} from 'three'
import type { Environment, SceneMode } from '@shared/scene'
import { configureRenderer, createEnvironment, prepareEnvironment, ENVIRONMENT_INTENSITY, fitDirectionalShadow, MAX_PIXEL_RATIO } from './look'
import { sunAmong, WorldLook } from './world/world-look'
import { advanceMaterialTime } from './materials/library'
import { CrowdRenderer } from './crowd'
import { emptyRoom, fits, lightKind, LightRoom, type LightKind, type Room } from './light-room'
import { AT_ONCE, materialLoading, ProgramGate, programSignature, uploadTextures } from './warmup'
import { matrixVersion, SceneScan, updateWorldMatrices, useFastMatrices } from './scan'
import { frameProfile, STAGE } from '../perf/profile'
import { beginRendererFrame, endRendererFrame, profileRenderer } from '../perf/renderer'

export interface GameRendererOptions {
  /** Editor startup timings. Studio lighting may be built later, or skipped. */
  mark?(phase: string): void
  /** URL of a project file (sky images). */
  url?(path: string): string
  /** Something the look needs finished loading. */
  onChange?(): void
  onError?(message: string): void
}

/** Past this caster radius, directional shadows cover the area around the camera instead of everything. */
const SHADOW_FOCUS_RADIUS = 40

/** A scene start waits this long for a material's file and pictures, then starts without them. */
const SETTLE_MS = 20_000
/** Things made ready while the game runs whose shaders are asked for with one frame. */
const SOON_AT_ONCE = 8

const _box = new Box3()
const _meshBox = new Box3()
const _casters = new Sphere()
const _sceneSphere = new Sphere()
const _v = new Vector3()

/** A mesh's world bounds, kept while its matrix version and geometry bounds stay the same (shadow fitting). */
type BoxedMesh = Mesh & { __shadowBox?: Float64Array; __shadowGeometry?: unknown }

function worldBox(mesh: Mesh, out: Box3): Box3 {
  const geometry = mesh.geometry
  if (!geometry.boundingBox) geometry.computeBoundingBox()
  const g = geometry.boundingBox!
  const m = mesh as BoxedMesh
  const version = matrixVersion(mesh)
  let c = m.__shadowBox
  if (c && version >= 0 && c[0] === version && m.__shadowGeometry === geometry && c[1] === g.min.x && c[2] === g.min.y && c[3] === g.min.z && c[4] === g.max.x && c[5] === g.max.y && c[6] === g.max.z) {
    out.min.set(c[7]!, c[8]!, c[9]!)
    out.max.set(c[10]!, c[11]!, c[12]!)
    return out
  }
  out.copy(g).applyMatrix4(mesh.matrixWorld)
  c ??= m.__shadowBox = new Float64Array(13)
  m.__shadowGeometry = geometry
  c[0] = version
  c[1] = g.min.x; c[2] = g.min.y; c[3] = g.min.z; c[4] = g.max.x; c[5] = g.max.y; c[6] = g.max.z
  c[7] = out.min.x; c[8] = out.min.y; c[9] = out.min.z; c[10] = out.max.x; c[11] = out.max.y; c[12] = out.max.z
  return out
}

// Match the materials that sample scene.environment in WebGLRenderer.
// Physical materials also set isMeshStandardMaterial.
function usesEnvironment(material: Material): boolean {
  const m = material as Material & { isMeshStandardMaterial?: boolean; isMeshLambertMaterial?: boolean; isMeshPhongMaterial?: boolean }
  return !!(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)
}

export function needsStudioLight(mesh: Mesh): boolean {
  return Array.isArray(mesh.material) ? mesh.material.some(usesEnvironment) : usesEnvironment(mesh.material)
}

/** Resolves after `count` animation frames, or `ms` (a page that is not shown has none). */
function nextFrames(count: number, ms: number): Promise<void> {
  if (typeof requestAnimationFrame !== 'function') return Promise.resolve()
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    const step = () => {
      if (--count > 0) requestAnimationFrame(step)
      else {
        clearTimeout(timer)
        resolve()
      }
    }
    requestAnimationFrame(step)
  })
}

export class GameRenderer {
  readonly canvas: HTMLCanvasElement
  readonly renderer: WebGLRenderer
  readonly scene = new Scene()
  readonly ambient = new AmbientLight(0xffffff, 0.35)
  readonly background = new Color('#15171c')
  width = 1
  height = 1
  private envTarget: WebGLRenderTarget | null = null
  private mark?: GameRendererOptions['mark']
  private contextLost = false
  private disposed = false
  private readonly resizeObserver: ResizeObserver | null
  private dprQuery: MediaQueryList | null = null
  /** Quantize and texel-snap directional shadows so they do not shimmer while things move. */
  stableShadows = true
  private readonly directional: DirectionalLight[] = []
  /** One walk of the scene per frame: matrices, visible meshes and lights (scan.ts). */
  readonly scan = new SceneScan()
  /** Sky, fog, sun, shadows and post-processing (shared with the editor). */
  readonly look: WorldLook
  private environment: Environment | null = null
  /** Radius of everything that casts shadows (true size; cascades take over past a threshold). */
  private casterRadius = 0
  /** Alike meshes drawn instanced and a point-light budget, as in the editor (crowd.ts). */
  readonly crowd: CrowdRenderer
  private lastRender = 0
  private compilePostScene = false
  /** Shaders are made in the background; new things wait for theirs without freezing the game (warmup.ts). */
  readonly gate: ProgramGate
  /** Lights come and go without new shaders (light-room.ts). */
  readonly lights: LightRoom
  /** Point lights that effects may bring later (runtime/effects/host.ts): the scene's shaders have places for them from the start. */
  effectLights: () => number = () => 0
  private readonly frameLights: Light[] = []

  constructor(
    private readonly container: HTMLElement,
    private readonly onResize: (width: number, height: number) => void,
    private readonly options: GameRendererOptions = {},
  ) {
    const canvas = document.createElement('canvas')
    canvas.style.display = 'block'
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.outline = 'none'
    canvas.style.touchAction = 'none'
    canvas.tabIndex = 0
    container.appendChild(canvas)
    this.canvas = canvas

    options.mark?.('webgl')
    const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' })
    options.mark?.('webglReady')
    configureRenderer(renderer)
    // Things move while playing, so shadow maps update every frame.
    renderer.shadowMap.autoUpdate = true
    renderer.autoClear = false
    this.renderer = renderer
    profileRenderer(renderer)
    this.gate = ProgramGate.of(renderer)
    this.look = new WorldLook(renderer, this.scene, {
      url: options.url ?? ((path) => path),
      onChange: () => options.onChange?.(),
      onError: options.onError,
      meshes: () => this.scan.meshes,
      allows: (light) => this.lights.allows(light),
    })
    // The sun may move every frame (a day cycle): refresh its light from the sky at most 10 times a second.
    this.look.captureInterval = 0.1
    // Things move while playing: indoor light's cover map is drawn again at most 4 times a second.
    this.look.indoor.redrawInterval = 0.25
    this.mark = options.mark
    this.scene.add(this.ambient)
    this.scene.environmentIntensity = ENVIRONMENT_INTENSITY
    this.crowd = new CrowdRenderer(this.scene, this.scene)
    this.lights = new LightRoom({
      scene: this.scene,
      gate: this.gate,
      objects: () => this.drawable(),
      compile: (objects, from, stage) => {
        const saved = renderer.getRenderTarget()
        try {
          this.look.compile(objects, from, stage)
        } finally {
          renderer.setRenderTarget(saved)
        }
      },
      signature: () => this.scan.signature,
      budget: () => this.crowd.lightBudget,
    })
    // WebGLRenderer updates the scene's matrices in every render(): only what moved is recomputed.
    useFastMatrices(this.scene)

    canvas.addEventListener('webglcontextlost', this.handleContextLost, false)
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false)
    this.resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null
    this.resizeObserver?.observe(container)
    window.addEventListener('resize', this.resize)
    this.watchPixelRatio()
    this.resize()
  }

  /** Also called before exposing the Three.js scene to custom game code. */
  ensureStudioEnvironment(): void {
    if (this.envTarget || this.contextLost) return
    this.mark?.('studio')
    this.envTarget = createEnvironment(this.renderer)
    this.look.setLegacyEnvironment(this.envTarget.texture)
    this.mark?.('studioReady')
    this.mark = undefined
  }

  /** Studio light for a scene that will ask for it as it starts, without freezing the loading screen while its shaders compile. */
  async prepareStudio(environment: Environment, mode: SceneMode): Promise<void> {
    if (mode !== '3d' || environment.sky || environment.fog || environment.look || this.envTarget || this.contextLost) return
    await this.makeStudio()
  }

  private async makeStudio(): Promise<void> {
    this.mark?.('studio')
    const target = await prepareEnvironment(this.renderer)
    if (this.envTarget || this.contextLost) return target.dispose()
    this.envTarget = target
    this.look.setLegacyEnvironment(target.texture)
    this.mark?.('studioReady')
    this.mark = undefined
  }

  private scanScene(): void {
    this.scan.update(this.scene, this.crowd.group)
    // A 2D scene can still show a lit model. Check before both shader warm-up
    // and drawing, including newly visible objects and material replacements.
    if (this.wantsStudio()) this.ensureStudioEnvironment()
  }

  private wantsStudio(): boolean {
    return !this.envTarget && !this.look.active3d && this.scan.meshes.some(needsStudioLight)
  }

  private watchPixelRatio(): void {
    this.dprQuery?.removeEventListener('change', this.onDprChange)
    this.dprQuery = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`) ?? null
    this.dprQuery?.addEventListener('change', this.onDprChange)
  }

  private readonly onDprChange = () => {
    this.watchPixelRatio()
    this.resize()
  }

  /** Draws at this size whatever the page's (a picture of a window that is not shown); null: the page's again. */
  forceSize(size: { width: number; height: number } | null): void {
    this.forced = size
    this.resize()
  }
  private forced: { width: number; height: number } | null = null

  readonly resize = (): void => {
    const rect = this.forced ?? this.container.getBoundingClientRect()
    const width = Math.max(1, Math.floor(rect.width || window.innerWidth))
    const height = Math.max(1, Math.floor(rect.height || window.innerHeight))
    // Low quality draws one pixel per CSS pixel on high-DPI screens (a quarter of the pixels at 2x).
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO, this.look?.qualitySettings.maxPixelRatio ?? MAX_PIXEL_RATIO)
    if (width === this.width && height === this.height && dpr === this.renderer.getPixelRatio()) return
    this.width = width
    this.height = height
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(width, height, false)
    this.onResize(width, height)
  }

  get aspect(): number {
    return this.width / Math.max(1, this.height)
  }

  setEnvironment(environment: Environment, mode: SceneMode = '3d'): void {
    const direct = !this.look.usesPost
    this.environment = environment
    this.background.set(environment.background)
    this.ambient.color.set(environment.ambientColor)
    this.ambient.intensity = environment.ambientIntensity
    this.scene.environmentIntensity = ENVIRONMENT_INTENSITY
    this.look.setEnvironment(environment, mode)
    this.compilePostScene = mode === '3d' && this.look.usesPost && (this.compilePostScene || direct)
    if (mode === '3d' && !this.look.active3d) this.ensureStudioEnvironment()
    this.crowd.paused = mode === '2d'
    this.applyQuality()
  }

  /** What the quality level sets outside the look itself: drawing resolution and the light budget. */
  applyQuality(): void {
    this.crowd.lightBudget = this.look.qualitySettings.lightBudget
    this.resize()
  }

  /**
   * Fits directional shadows around what casts them. Small scenes are covered
   * entirely (like the editor); large ones around the camera.
   */
  private fitShadows(camera: PerspectiveCamera | OrthographicCamera): void {
    // What the frame's scan found (scan.ts): no walk of the scene here, and world bounds of meshes that did not move are kept.
    const lights = this.directional
    lights.length = 0
    for (const light of this.scan.directional) if (light.castShadow) lights.push(light)
    if (lights.length === 0) return
    const meshes = this.scan.meshes
    let hasCasters = false
    _box.makeEmpty()
    for (const mesh of meshes) {
      if (!mesh.castShadow) continue
      _box.union(worldBox(mesh, _meshBox))
      hasCasters = true
    }
    if (hasCasters) _box.getBoundingSphere(_casters)
    else _casters.set(_v.set(0, 0, 0), 1)
    this.casterRadius = hasCasters ? _casters.radius : 0
    for (const mesh of meshes) _box.union(worldBox(mesh, _meshBox))
    if (_box.isEmpty()) _sceneSphere.copy(_casters)
    else _box.getBoundingSphere(_sceneSphere)
    if (_casters.radius > SHADOW_FOCUS_RADIUS) {
      // Cover the area in front of the camera.
      camera.getWorldDirection(_v)
      camera.getWorldPosition(_casters.center).addScaledVector(_v, SHADOW_FOCUS_RADIUS * 0.5)
      _casters.radius = SHADOW_FOCUS_RADIUS
    }
    for (const light of lights) fitDirectionalShadow(light, _casters, _sceneSphere, this.stableShadows)
  }

  /** Draws the scene. `prepare` runs once world matrices are up to date (billboards turn to the camera there). */
  render(camera: PerspectiveCamera | OrthographicCamera, prepare?: (camera: PerspectiveCamera | OrthographicCamera) => void, frozenAt?: number): void {
    if (this.contextLost) return
    const renderer = this.renderer
    const profile = frameProfile
    beginRendererFrame(renderer)
    let t = performance.now()
    updateWorldMatrices(this.scene)
    camera.updateMatrixWorld()
    let u = performance.now()
    profile.add(STAGE.matrices, u - t)
    prepare?.(camera)
    t = performance.now()
    profile.add(STAGE.prepare, t - u)
    // Again after prepare (it may move or show things), gathering what is visible for everything below.
    this.scanScene()
    u = performance.now()
    profile.add(STAGE.matrices, u - t)
    t = u
    this.fitShadows(camera)
    const now = performance.now()
    profile.add(STAGE.shadowFit, now - t)
    if (frozenAt === undefined && this.lastRender) {
      const seconds = Math.min(0.1, (now - this.lastRender) / 1000)
      this.look.advance(seconds)
      advanceMaterialTime(seconds)
    }
    this.lastRender = now
    // Something new (not in a comparison's still pictures) waits for its shader without holding up the frame.
    const live = frozenAt === undefined
    this.lights.live = live
    const sun = sunAmong(this.scan.directional, this.environment?.sky?.sun)
    this.look.beginFrame(camera, sun, this.casterRadius, frozenAt ?? now)
    t = performance.now()
    profile.add(STAGE.look, t - now)
    this.crowd.gentle = live
    this.crowd.begin(camera, this.scan)
    u = performance.now()
    profile.add(STAGE.instancing, u - t)
    // Matrices are current: the renderer need not walk the scene again for each pass.
    const auto = this.scene.matrixWorldAutoUpdate
    this.scene.matrixWorldAutoUpdate = false
    try {
      this.gate.held = 0
      this.gate.heldShadows = 0
      this.lights.begin(this.lightsNow(), camera)
      // Enabling a look while playing changes every visible material from
      // screen to HDR output. Submit those shaders together before drawing
      // the first object, just as at scene startup.
      if (this.compilePostScene) this.compileScene(camera)
      this.gate.holding = live ? this.scene : null
      this.look.draw(camera, this.background)
      this.gate.holding = null
      if (this.gate.heldShadows) this.redrawStillShadows()
      if (live) {
        this.lights.advance(camera)
        this.askSoon(camera)
      }
    } finally {
      this.gate.holding = null
      this.lights.end()
      if (this.gate.held) this.options.onChange?.()
      this.scene.matrixWorldAutoUpdate = auto
      t = performance.now()
      profile.add(STAGE.draw, t - u)
      this.look.endFrame()
      this.crowd.end()
      profile.add(STAGE.instancing, performance.now() - t)
      endRendererFrame(renderer)
    }
  }

  /** Every light of the frame, the look's own included, as they are now (some step back for others: crowd.ts). */
  private lightsNow(): readonly Light[] {
    const list = this.frameLights
    list.length = 0
    for (const light of this.scan.lights) list.push(light)
    for (const light of this.look.ownLights) if (!list.includes(light)) list.push(light)
    return list
  }

  /** Shadow maps that are drawn once and kept, when something in them still waited for its shader: once more. */
  private redrawStillShadows(): void {
    for (const light of this.scan.lights) {
      const shadow = light.castShadow ? (light as Light & { shadow?: { autoUpdate: boolean; needsUpdate: boolean } }).shadow : undefined
      if (shadow && !shadow.autoUpdate) shadow.needsUpdate = true
    }
  }

  /** Everything that can be drawn, shown or not. */
  private drawable(): Object3D[] {
    const list: Object3D[] = []
    this.scene.traverse((o) => {
      const mesh = o as Mesh & { isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean }
      if ((mesh.isMesh || mesh.isPoints || mesh.isLine || mesh.isSprite) && mesh.material) list.push(o)
    })
    return list
  }

  /** Places for every light the scene has, lit or not, as many of them as may shine at once, and for those of its effects. */
  private expectedLights(): Room {
    const room = emptyRoom()
    this.scene.traverse((o) => {
      const kind = (o as Light).isLight && o !== this.look.replacedSun ? lightKind(o as Light) : null
      if (kind) room[kind]++
    })
    room.point += this.effectLights()
    // Past the budget the nearest shine (crowd.ts); those with shadows always do.
    const left = Math.max(0, this.crowd.lightBudget - room.pointShadow - room.spotShadow - room.spotMapShadow)
    for (const kind of ['point', 'spot', 'spotMap'] as const satisfies readonly LightKind[]) room[kind] = Math.min(room[kind], left)
    return room
  }

  /** Enabling a look: every visible material's program for the new target, asked for together (the actual draw target, so they match the draw). */
  private compileScene(camera: PerspectiveCamera | OrthographicCamera): void {
    this.compilePostScene = false
    const renderer = this.renderer
    const target = this.look.frameTarget()
    if (target === undefined) return
    const saved = renderer.getRenderTarget()
    try {
      renderer.setRenderTarget(target)
      renderer.compile(this.scene, camera)
    } finally {
      renderer.setRenderTarget(saved)
    }
  }

  /**
   * Makes every shader the next frame needs in the background (several at once where the browser can)
   * before it is drawn, each once and in its final form. A big world otherwise compiles them one by one
   * on its first frames, freezing the page for a minute on a computer that has not seen them before.
   *
   * `settle` waits for what decides the shaders (material files and their pictures). Then the frame runs
   * as `render` runs it, with nothing drawn (warmup.ts), and what is hidden or out of view is asked for
   * too. What only turned up meanwhile gets another round. Resolves when the programs are ready, or
   * after `timeoutMs`; anything still missing then is left out until it is ready instead of freezing the game.
   * `again`: the scene was made ready before, and changed since (`changedSince`).
   */
  async precompile(
    camera: PerspectiveCamera | OrthographicCamera,
    prepare?: (camera: PerspectiveCamera | OrthographicCamera) => void,
    settle?: (timeoutMs: number) => Promise<unknown>,
    { timeoutMs = 120_000, again = false, onProgress }: { timeoutMs?: number; again?: boolean; onProgress?: (ready: number, asked: number) => void } = {},
  ): Promise<{ programs: number; ms: number }> {
    const started = performance.now()
    const renderer = this.renderer
    const stopped = () => this.contextLost
    if (stopped()) return { programs: 0, ms: 0 }
    const left = () => Math.max(0, timeoutMs - (performance.now() - started))
    this.lights.live = false
    if (!again) this.lights.reset(this.expectedLights())
    this.gate.count(onProgress ?? null)
    this.laterOther = []
    let programs = 0
    const until = started + Math.min(timeoutMs, SETTLE_MS)
    for (let round = 0; round < 4 && left() > 0; round++) {
      // Preparing a frame can itself give things other materials (decals, painted objects): look again until nothing waits.
      for (;;) {
        await settle?.(Math.max(0, until - performance.now()))
        if (stopped()) return { programs, ms: performance.now() - started }
        updateWorldMatrices(this.scene)
        camera.updateMatrixWorld()
        prepare?.(camera)
        if (!this.stillLoading() || performance.now() > until) break
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      // The page draws once more first: what it shows meanwhile (the loading screen) needs the same compilers.
      if (!round && !again) await nextFrames(3, 250)
      if (stopped()) break
      // A lit model in a 2D scene: its studio light in the background as well.
      this.scan.update(this.scene, this.crowd.group)
      if (this.wantsStudio()) await this.makeStudio()
      if (stopped()) break
      let made = 0
      do {
        // The camera and lights are as they were: the frame only has more left to ask for.
        made += this.dryFrame(camera)
        await this.gate.whenReady(left(), stopped, { few: this.gate.more ? Math.floor(AT_ONCE * 0.75) : 0, quiet: false })
      } while (this.gate.more && left() > 0 && !stopped())
      programs += made
      if (!made) break
      if (!round) {
        const drawn: Object3D[] = []
        this.scene.traverse((o) => { if ((o as Mesh).material) drawn.push(o) })
        await uploadTextures(renderer, drawn, stopped)
      }
    }
    this.gate.count(null)
    this.readyFor = this.signature()
    if (this.look.flat2d?.active) this.laterOther = this.unseen()
    return { programs, ms: performance.now() - started }
  }

  /** What was in the scene when its shaders were last made ready. */
  private readyFor = 0
  private signature(): number {
    updateWorldMatrices(this.scene)
    this.scan.update(this.scene, this.crowd.group)
    return programSignature(this.scan)
  }

  /** Whether things came, went or changed since `precompile`, so that the next frame may need more shaders. */
  changedSince(): boolean {
    return !this.contextLost && this.signature() !== this.readyFor
  }

  /**
   * The first frame of a scene (`draw` calls `render`), with every shader that is ready. Resolves once a driver
   * that is slow with new shaders has really drawn it, so that this happens before the scene is shown and its
   * time runs. Null when there is nothing to wait for.
   */
  drawFirst(draw: () => void, timeoutMs: number): Promise<void> | null {
    const { gate } = this
    const behind = gate.behind
    gate.eager = true
    try {
      draw()
    } finally {
      gate.eager = false
    }
    return behind && !this.contextLost ? gate.drawn(timeoutMs) : null
  }

  /** Something in the scene waits for its material's file or pictures, or the sky for its picture. */
  private stillLoading(): boolean {
    let loading = this.look.imagesLoading
    this.scene.traverse((o) => { loading ||= materialLoading((o as Mesh).material) })
    return loading
  }

  /** The next frame (prepared already) with nothing drawn: asks for its programs. Returns how many were new. */
  private dryFrame(camera: PerspectiveCamera | OrthographicCamera): number {
    const renderer = this.renderer
    const saved = renderer.getRenderTarget()
    this.scanScene()
    this.fitShadows(camera)
    const auto = this.scene.matrixWorldAutoUpdate
    this.scene.matrixWorldAutoUpdate = false
    let made = 0
    try {
      made = this.gate.dryRun(() => {
        const sun = sunAmong(this.scan.directional, this.environment?.sky?.sun)
        this.look.beginFrame(camera, sun, this.casterRadius, performance.now())
        this.crowd.begin(camera, this.scan)
        // More lights since the last round (an effect's, the sun's cascades): their places too.
        const expected = this.expectedLights()
        if (!fits(expected, this.lights.room)) this.lights.reset(expected)
        this.lights.begin(this.lightsNow(), camera)
        const unseen = this.unseen()
        const undo = this.showCastersInShadows()
        try {
          // Three makes shadow shaders for the lights of whatever was drawn last: the indoor cover (none)
          // on frames that draw it again, the scene itself on the others.
          // How 2D layers are drawn is known once they were.
          const flat = this.look.flat2d?.active === true
          if (this.look.indoor?.on || flat) this.look.draw(camera, this.background)
          // Hidden things and what is out of view: the same frame, had they been in it.
          this.look.compile(unseen, camera)
          if (!flat) this.look.draw(camera, this.background)
        } finally {
          undo()
          this.lights.end()
          this.look.endFrame()
          this.crowd.end()
          renderer.setRenderTarget(saved)
        }
      }, AT_ONCE)
    } catch {
      // A frame that fails here fails (and is reported) when it is drawn.
    } finally {
      this.scene.matrixWorldAutoUpdate = auto
      // Nothing was drawn into them either.
      this.look.forgetCaptures()
    }
    this.compilePostScene = false
    return made
  }

  /** Everything that can be drawn, shown or not, as the frame would draw it: single, or as one of many alike. */
  private unseen(): Object3D[] {
    const replaced = new Set<Object3D>(this.crowd.replaced)
    const list: Object3D[] = []
    this.scene.traverse((o) => {
      const mesh = o as Mesh & { isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean }
      if (!(mesh.isMesh || mesh.isPoints || mesh.isLine || mesh.isSprite) || !mesh.material || replaced.has(o)) return
      // Never drawn (what clicks find where a thing has no picture).
      if (!(Array.isArray(mesh.material) ? mesh.material : [mesh.material]).some((m) => m.visible)) return
      list.push(mesh.isMesh && this.crowd.wouldInstance(mesh) ? new InstancedMesh(mesh.geometry, mesh.material, 1) : o)
    })
    return list
  }

  /** While a dry frame runs, shadow passes see casters that are hidden or far away too. Returns how to undo it. */
  private showCastersInShadows(): () => void {
    const shadowMap = this.renderer.shadowMap as typeof this.renderer.shadowMap & { render?: (...args: unknown[]) => void }
    const render = shadowMap.render
    if (typeof render !== 'function') return () => {}
    const replaced = new Set<Object3D>(this.crowd.replaced)
    shadowMap.render = (...args: unknown[]) => {
      const changed: { o: Object3D; visible: boolean; culled: boolean }[] = []
      if (args[1] === this.scene) this.scene.traverse((o) => {
        if (replaced.has(o) || (o.visible && !o.frustumCulled)) return
        changed.push({ o, visible: o.visible, culled: o.frustumCulled })
        o.visible = true
        o.frustumCulled = false
      })
      try {
        render.apply(shadowMap, args)
      } finally {
        for (const c of changed) {
          c.o.visible = c.visible
          c.o.frustumCulled = c.culled
        }
      }
    }
    return () => { shadowMap.render = render }
  }

  /**
   * Asks for the shaders of something that will be drawn later (effects made ready while the game runs), in the
   * background: a few with each frame. Its textures (the particle atlas) go to the GPU now.
   */
  compileSoon(object: Object3D): void {
    if (this.contextLost) return
    const textures = new Set<Texture>()
    object.traverse((o) => {
      const material = (o as Mesh).material as (Material & { uniforms?: Record<string, { value: unknown }> }) | undefined
      if (!material) return
      this.soon.push(o)
      for (const u of Object.values(material.uniforms ?? {})) if ((u?.value as Texture | null)?.isTexture) textures.add(u.value as Texture)
    })
    for (const texture of textures) {
      try {
        this.renderer.initTexture(texture)
      } catch {
        // Uploaded on first draw instead.
      }
    }
    this.options.onChange?.()
  }

  private soon: Object3D[] = []
  /** What a 2D scene draws, to be asked for the other way too (a layer that is faded or tinted later). */
  private laterOther: Object3D[] = []
  private readonly askedOther = new Set<string>()

  /** After a frame of the game, between `lights.begin` and `end`: asks for what is needed later, a little at a time and only while nothing waits. */
  private askSoon(camera: PerspectiveCamera | OrthographicCamera): void {
    const { gate } = this
    if (!this.soon?.length && !this.laterOther?.length) return
    const saved = this.renderer.getRenderTarget()
    gate.ahead = true
    try {
      if (this.soon.length) this.look.compile(this.soon.splice(0, SOON_AT_ONCE), camera)
      else if (!gate.held && gate.settle(1) === 0) {
        const end = performance.now() + 1
        while (this.laterOther.length && performance.now() < end) {
          const object = this.laterOther.pop() as Mesh
          const materials = Array.isArray(object.material) ? object.material : [object.material]
          const key = `${object.type}${materials.map((m) => `${m.id}.${m.side === DoubleSide ? '' : m.version}`).join()}`
          if (this.askedOther.has(key)) continue
          this.askedOther.add(key)
          this.look.compile([object], camera, undefined, 'other')
          break
        }
        if (!this.laterOther.length) this.askedOther.clear()
      }
    } catch {
      // A shader that fails here fails (and is reported) when it is drawn.
    } finally {
      gate.ahead = false
      this.renderer.setRenderTarget(saved)
    }
  }

  private readonly handleContextLost = (event: Event) => {
    event.preventDefault()
    this.contextLost = true
  }

  private readonly handleContextRestored = () => {
    this.contextLost = false
    this.look.contextRestored()
    if (this.envTarget) {
      this.envTarget.dispose()
      this.envTarget = null
      this.ensureStudioEnvironment()
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.resizeObserver?.disconnect()
    window.removeEventListener('resize', this.resize)
    this.dprQuery?.removeEventListener('change', this.onDprChange)
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost, false)
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored, false)
    this.envTarget?.dispose()
    this.lights.dispose()
    this.crowd.dispose()
    this.look.dispose()
    this.renderer.dispose()
    // The canvas belongs to this game alone. Chromium can reuse the game
    // process for many Plays. Don't wait for the old document to be collected
    // before releasing the drawing buffer and driver-owned shader resources.
    this.contextLost = true
    try {
      const gl = this.renderer.getContext()
      if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext()
    } finally {
      this.canvas.remove()
    }
  }
}
