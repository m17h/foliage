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
  Vector3,
  WebGLRenderer,
  type WebGLRenderTarget,
} from 'three'
import type { Environment, SceneMode } from '@shared/scene'
import { configureRenderer, createEnvironment, ENVIRONMENT_INTENSITY, fitDirectionalShadow, MAX_PIXEL_RATIO } from './look'
import { findSunLight, WorldLook } from './world/world-look'
import { advanceMaterialTime } from './materials/library'

export interface GameRendererOptions {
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

export class GameRenderer {
  readonly canvas: HTMLCanvasElement
  readonly renderer: WebGLRenderer
  readonly scene = new Scene()
  readonly ambient = new AmbientLight(0xffffff, 0.35)
  readonly background = new Color('#15171c')
  width = 1
  height = 1
  private envTarget: WebGLRenderTarget | null = null
  private contextLost = false
  private readonly resizeObserver: ResizeObserver | null
  private dprQuery: MediaQueryList | null = null
  /** Quantize and texel-snap directional shadows so they do not shimmer while things move. */
  stableShadows = true
  private readonly directional: DirectionalLight[] = []
  private readonly meshes: Mesh[] = []
  /** Sky, fog, sun, shadows and post-processing (shared with the editor). */
  readonly look: WorldLook
  private environment: Environment | null = null
  /** Radius of everything that casts shadows (true size; cascades take over past a threshold). */
  private casterRadius = 0
  private lastRender = 0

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

    const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' })
    configureRenderer(renderer)
    // Things move while playing, so shadow maps update every frame.
    renderer.shadowMap.autoUpdate = true
    renderer.autoClear = false
    this.renderer = renderer
    this.look = new WorldLook(renderer, this.scene, {
      url: options.url ?? ((path) => path),
      onChange: () => options.onChange?.(),
      onError: options.onError,
    })
    // The sun may move every frame (a day cycle): refresh its light from the sky at most 10 times a second.
    this.look.captureInterval = 0.1
    this.buildEnvironment()
    this.scene.add(this.ambient)
    this.scene.environmentIntensity = ENVIRONMENT_INTENSITY

    canvas.addEventListener('webglcontextlost', this.handleContextLost, false)
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false)
    this.resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this.resize()) : null
    this.resizeObserver?.observe(container)
    window.addEventListener('resize', this.resize)
    this.watchPixelRatio()
    this.resize()
  }

  private buildEnvironment(): void {
    this.envTarget?.dispose()
    this.envTarget = createEnvironment(this.renderer)
    this.scene.environment = this.envTarget.texture
    this.look?.setLegacyEnvironment(this.envTarget.texture)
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

  readonly resize = (): void => {
    const rect = this.container.getBoundingClientRect()
    const width = Math.max(1, Math.floor(rect.width || window.innerWidth))
    const height = Math.max(1, Math.floor(rect.height || window.innerHeight))
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO)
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
    this.environment = environment
    this.background.set(environment.background)
    this.ambient.color.set(environment.ambientColor)
    this.ambient.intensity = environment.ambientIntensity
    this.scene.environmentIntensity = ENVIRONMENT_INTENSITY
    this.look.setEnvironment(environment, mode)
  }

  /**
   * Fits directional shadows around what casts them. Small scenes are covered
   * entirely (like the editor); large ones around the camera.
   */
  private fitShadows(camera: PerspectiveCamera | OrthographicCamera): void {
    const lights = this.directional
    const meshes = this.meshes
    lights.length = 0
    meshes.length = 0
    this.scene.traverseVisible((object: Object3D) => {
      if ((object as DirectionalLight).isDirectionalLight && (object as DirectionalLight).castShadow) lights.push(object as DirectionalLight)
      else if ((object as Mesh).isMesh) meshes.push(object as Mesh)
    })
    if (lights.length === 0) return
    let hasCasters = false
    _box.makeEmpty()
    for (const mesh of meshes) {
      if (!mesh.castShadow) continue
      const geometry = mesh.geometry
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      _meshBox.copy(geometry.boundingBox!).applyMatrix4(mesh.matrixWorld)
      _box.union(_meshBox)
      hasCasters = true
    }
    if (hasCasters) _box.getBoundingSphere(_casters)
    else _casters.set(_v.set(0, 0, 0), 1)
    this.casterRadius = hasCasters ? _casters.radius : 0
    for (const mesh of meshes) {
      const geometry = mesh.geometry
      if (!geometry.boundingBox) geometry.computeBoundingBox()
      _meshBox.copy(geometry.boundingBox!).applyMatrix4(mesh.matrixWorld)
      _box.union(_meshBox)
    }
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
  render(camera: PerspectiveCamera | OrthographicCamera, prepare?: (camera: PerspectiveCamera | OrthographicCamera) => void): void {
    if (this.contextLost) return
    const renderer = this.renderer
    this.scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    prepare?.(camera)
    this.fitShadows(camera)
    const now = performance.now()
    if (this.lastRender) {
      const seconds = Math.min(0.1, (now - this.lastRender) / 1000)
      this.look.advance(seconds)
      advanceMaterialTime(seconds)
    }
    this.lastRender = now
    const sun = findSunLight(this.scene, this.environment?.sky?.sun)
    this.look.beginFrame(camera, sun, this.casterRadius, now)
    try {
      this.look.draw(camera, this.background)
    } finally {
      this.look.endFrame()
    }
  }

  private readonly handleContextLost = (event: Event) => {
    event.preventDefault()
    this.contextLost = true
  }

  private readonly handleContextRestored = () => {
    this.contextLost = false
    this.look.contextRestored()
    this.buildEnvironment()
  }

  dispose(): void {
    this.resizeObserver?.disconnect()
    window.removeEventListener('resize', this.resize)
    this.dprQuery?.removeEventListener('change', this.onDprChange)
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost, false)
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored, false)
    this.envTarget?.dispose()
    this.look.dispose()
    this.renderer.dispose()
    this.canvas.remove()
  }
}
