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
  Mesh,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Material,
  type Texture,
  type WebGLRenderTarget,
} from 'three'
import type { Environment, SceneMode } from '@shared/scene'
import { configureRenderer, createEnvironment, ENVIRONMENT_INTENSITY, fitDirectionalShadow, MAX_PIXEL_RATIO } from './look'
import { sunAmong, WorldLook } from './world/world-look'
import { advanceMaterialTime } from './materials/library'
import { CrowdRenderer } from './crowd'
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

  constructor(
    private readonly container: HTMLElement,
    private readonly onResize: (width: number, height: number) => void,
    options: GameRendererOptions = {},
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
    this.look = new WorldLook(renderer, this.scene, {
      url: options.url ?? ((path) => path),
      onChange: () => options.onChange?.(),
      onError: options.onError,
      meshes: () => this.scan.meshes,
    })
    // The sun may move every frame (a day cycle): refresh its light from the sky at most 10 times a second.
    this.look.captureInterval = 0.1
    // Things move while playing: indoor light's cover map is drawn again at most 4 times a second.
    this.look.indoor.redrawInterval = 0.25
    this.mark = options.mark
    this.scene.add(this.ambient)
    this.scene.environmentIntensity = ENVIRONMENT_INTENSITY
    this.crowd = new CrowdRenderer(this.scene, this.scene)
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

  private scanScene(): void {
    this.scan.update(this.scene, this.crowd.group)
    // A 2D scene can still show a lit model. Check before both shader warm-up
    // and drawing, including newly visible objects and material replacements.
    if (!this.envTarget && !this.look.active3d && this.scan.meshes.some(needsStudioLight)) {
      this.ensureStudioEnvironment()
    }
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
    const sun = sunAmong(this.scan.directional, this.environment?.sky?.sun)
    this.look.beginFrame(camera, sun, this.casterRadius, frozenAt ?? now)
    t = performance.now()
    profile.add(STAGE.look, t - now)
    this.crowd.begin(camera, this.scan)
    u = performance.now()
    profile.add(STAGE.instancing, u - t)
    // Matrices are current: the renderer need not walk the scene again for each pass.
    const auto = this.scene.matrixWorldAutoUpdate
    this.scene.matrixWorldAutoUpdate = false
    try {
      // Enabling a look while playing changes every visible material from
      // screen to HDR output. Submit those shaders together before drawing
      // the first object, just as at scene startup.
      if (this.compilePostScene) void this.compileScene(camera, false)
      this.look.draw(camera, this.background)
    } finally {
      this.scene.matrixWorldAutoUpdate = auto
      t = performance.now()
      profile.add(STAGE.draw, t - u)
      this.look.endFrame()
      this.crowd.end()
      profile.add(STAGE.instancing, performance.now() - t)
      endRendererFrame(renderer)
    }
  }

  /** Use the actual draw target so the program variants match the draw. */
  private compileScene(camera: PerspectiveCamera | OrthographicCamera, wait: boolean): Promise<unknown> | void {
    this.compilePostScene = false
    const renderer = this.renderer
    const saved = renderer.getRenderTarget()
    try {
      const target = this.look.frameTarget()
      if (target === undefined) return
      renderer.setRenderTarget(target)
      if (wait) return renderer.compileAsync(this.scene, camera)
      renderer.compile(this.scene, camera)
    } finally {
      renderer.setRenderTarget(saved)
    }
  }

  /**
   * Compiles every shader the next frame needs, in the background (several at once where the browser
   * can), before it is drawn: the frame is set up exactly as `render` sets it up (lights, cascades,
   * instanced copies, the look's target), so the programs made are the ones drawing uses. A big world
   * otherwise compiles them one by one on its first frame, freezing the page for seconds. Resolves
   * when they are ready (or after `timeoutMs`).
   */
  async precompile(camera: PerspectiveCamera | OrthographicCamera, prepare?: (camera: PerspectiveCamera | OrthographicCamera) => void, timeoutMs = 120_000): Promise<{ programs: number; ms: number }> {
    const started = performance.now()
    const renderer = this.renderer
    if (this.contextLost || typeof renderer.compileAsync !== 'function') return { programs: 0, ms: 0 }
    const before = renderer.info.programs?.length ?? 0
    updateWorldMatrices(this.scene)
    camera.updateMatrixWorld()
    prepare?.(camera)
    this.scanScene()
    this.fitShadows(camera)
    const sun = sunAmong(this.scan.directional, this.environment?.sky?.sun)
    this.look.beginFrame(camera, sun, this.casterRadius, performance.now())
    this.crowd.begin(camera, this.scan)
    let pending: Promise<unknown> | void
    try {
      pending = this.compileScene(camera, true)
    } finally {
      this.look.endFrame()
      this.crowd.end()
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([pending, new Promise((resolve) => (timer = setTimeout(resolve, timeoutMs)))])
    clearTimeout(timer)
    return { programs: (renderer.info.programs?.length ?? 0) - before, ms: performance.now() - started }
  }

  /**
   * Starts compiling one object's shaders the way a 2D scene with layers draws
   * them (the canvas and a layer's own picture), without waiting: effects warmed
   * at scene start, so the first coin's sparkle doesn't compile mid-game. The
   * scene start is not held up; 3D scenes compile them in `precompile`.
   */
  compileSoon(object: Object3D, camera: PerspectiveCamera | OrthographicCamera): void {
    const renderer = this.renderer
    if (this.contextLost) return
    // Their textures (the particle atlas) go to the GPU now too, in any scene, instead of on their first draw.
    const textures = new Set<Texture>()
    object.traverse((o) => {
      const material = (o as Mesh).material as (Material & { uniforms?: Record<string, { value: unknown }> }) | undefined
      for (const u of Object.values(material?.uniforms ?? {})) if ((u?.value as Texture | null)?.isTexture) textures.add(u.value as Texture)
    })
    for (const texture of textures) {
      try {
        renderer.initTexture(texture)
      } catch {
        // Uploaded on first draw instead.
      }
    }
    if (typeof renderer.compileAsync !== 'function' || !this.look.flat2d.active) return
    const saved = renderer.getRenderTarget()
    try {
      const size = renderer.getDrawingBufferSize(new Vector2())
      for (const target of this.look.flat2d.compileTargets(size.x, size.y)) {
        renderer.setRenderTarget(target)
        renderer.compileAsync(object, camera, this.scene).catch(() => undefined)
      }
    } catch {
      // A shader that fails here fails (and is reported) when it is drawn.
    } finally {
      renderer.setRenderTarget(saved)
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
