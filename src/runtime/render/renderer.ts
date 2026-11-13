/**
 * The game's renderer: canvas, WebGL renderer, environment lighting, sizing,
 * directional shadows that follow moving things, and context loss. Looks the
 * same as the editor viewport (see ./look).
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
import type { Environment } from '@shared/scene'
import { configureRenderer, createEnvironment, ENVIRONMENT_INTENSITY, fitDirectionalShadow, MAX_PIXEL_RATIO } from './look'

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

  constructor(
    private readonly container: HTMLElement,
    private readonly onResize: (width: number, height: number) => void,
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

  setEnvironment(environment: Environment): void {
    this.background.set(environment.background)
    this.ambient.color.set(environment.ambientColor)
    this.ambient.intensity = environment.ambientIntensity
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
    renderer.setRenderTarget(null)
    renderer.setClearColor(this.background, 1)
    renderer.clear(true, true, true)
    renderer.render(this.scene, camera)
  }

  private readonly handleContextLost = (event: Event) => {
    event.preventDefault()
    this.contextLost = true
  }

  private readonly handleContextRestored = () => {
    this.contextLost = false
    this.buildEnvironment()
  }

  dispose(): void {
    this.resizeObserver?.disconnect()
    window.removeEventListener('resize', this.resize)
    this.dprQuery?.removeEventListener('change', this.onDprChange)
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost, false)
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored, false)
    this.envTarget?.dispose()
    this.renderer.dispose()
    this.canvas.remove()
  }
}
