/**
 * Render backend: owns the WebGLRenderer, its canvas, sizing and context loss.
 * Everything renderer-specific that the rest of the engine needs goes through
 * here, so a WebGPU backend could replace it later.
 */
import { WebGLRenderer, type Texture, type WebGLRenderTarget } from 'three'
import { configureRenderer, createEnvironment } from '@runtime/render/look'
import { MAX_DPR } from './constants'

export interface BackendCallbacks {
  onContextLost(): void
  onContextRestored(): void
}

export class RenderBackend {
  readonly canvas: HTMLCanvasElement
  readonly renderer: WebGLRenderer
  /** Neutral studio-like environment for PBR reflections. */
  environment: Texture | null = null
  private envTarget: WebGLRenderTarget | null = null
  contextLost = false
  width = 1
  height = 1
  pixelRatio = 1

  constructor(private readonly callbacks: BackendCallbacks) {
    const canvas = document.createElement('canvas')
    canvas.style.display = 'block'
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.outline = 'none'
    canvas.style.touchAction = 'none'
    canvas.tabIndex = 0
    this.canvas = canvas

    const renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    })
    // Same look as the running game (color space, tone mapping, shadow filter).
    configureRenderer(renderer)
    // Shadows only depend on the scene, not the editor camera: update them explicitly.
    renderer.shadowMap.autoUpdate = false
    renderer.autoClear = false
    this.renderer = renderer
    // Registered after the renderer so three restores its GL state before we rebuild ours.
    canvas.addEventListener('webglcontextlost', this.handleContextLost, false)
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false)
    this.buildEnvironment()
  }

  private buildEnvironment(): void {
    this.envTarget?.dispose()
    this.envTarget = createEnvironment(this.renderer)
    this.environment = this.envTarget.texture
  }

  /** Sizes the drawing buffer to the CSS size of the canvas' container. */
  setSize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width))
    const h = Math.max(1, Math.floor(height))
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR)
    if (w === this.width && h === this.height && dpr === this.pixelRatio) return
    this.width = w
    this.height = h
    this.pixelRatio = dpr
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(w, h, false)
  }

  /** Drawing buffer size in device pixels. */
  get bufferWidth(): number {
    return this.canvas.width
  }
  get bufferHeight(): number {
    return this.canvas.height
  }

  private handleContextLost = (event: Event) => {
    event.preventDefault()
    this.contextLost = true
    this.callbacks.onContextLost()
  }

  private handleContextRestored = () => {
    this.contextLost = false
    // three re-initializes its GL state itself; GPU-generated content must be rebuilt.
    this.buildEnvironment()
    this.renderer.shadowMap.needsUpdate = true
    this.callbacks.onContextRestored()
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost, false)
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored, false)
    this.envTarget?.dispose()
    this.envTarget = null
    this.environment = null
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.canvas.remove()
  }
}
