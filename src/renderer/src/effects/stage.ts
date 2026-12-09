/**
 * An off-screen stage for looking at one effect over time: contact sheets
 * (several moments on one image, on a neutral and a dark background; the
 * AI's view_effect tool and the scripted checks) and the picker's moving
 * thumbnails (a strip of frames played back by CSS, so a grid of 26 live
 * previews costs no GPU time after it is made).
 *
 * It uses the runtime's own EffectView, so what it shows is what the game
 * draws (minus the scene's post-processing).
 */
import {
  AmbientLight,
  Color,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
  type Camera,
} from 'three'
import type { EffectDoc } from '@shared/effects/format'
import { configureRenderer } from '@runtime/render/look'
import { EffectView } from '@runtime/effects/view'
import { updateEffectLighting } from '@runtime/effects/host'
import type { EffectPictures } from '@runtime/effects/pictures'
import { editorPictures } from './pictures'

export type StageBackground = 'neutral' | 'dark' | 'dusk'

const BACKGROUNDS: Record<StageBackground, { sky: string; ground: string; ambient: number; sun: number }> = {
  neutral: { sky: '#9fb4cc', ground: '#6f7768', ambient: 0.9, sun: 1.8 },
  dark: { sky: '#0b0d12', ground: '#1a1d23', ambient: 0.12, sun: 0.18 },
  /** Thumbnails: dark enough for glows, light enough for smoke and water. */
  dusk: { sky: '#2b3240', ground: '#22262e', ambient: 0.75, sun: 1.1 },
}

export interface StageOptions {
  /** Pixel art (2D, front view, snapped to `pixelsPerUnit`). */
  pixel?: boolean
  pixelsPerUnit?: number
  size?: number
  color?: string
  amount?: number
  seed?: number
  /** Draw particles bigger (thumbnails of wide effects with tiny particles). */
  particleScale?: number
  /** Where the effect's own pictures come from (default the editor's; load them first: `loadEffectFresh`). */
  pictures?: EffectPictures
}

let shared: { renderer: WebGLRenderer; canvas: HTMLCanvasElement } | null = null

function stageRenderer(): WebGLRenderer {
  if (shared) return shared.renderer
  const canvas = document.createElement('canvas')
  canvas.width = 2
  canvas.height = 2
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true })
  configureRenderer(renderer)
  renderer.setPixelRatio(1)
  shared = { renderer, canvas }
  return renderer
}

/** One effect on a small set: ground, light, camera framing its extent. */
export class EffectStage {
  readonly scene = new Scene()
  private readonly ground: Mesh<PlaneGeometry, MeshStandardMaterial>
  private readonly ambient = new AmbientLight(0xffffff, 1)
  private readonly sun = new DirectionalLight(0xffffff, 1)
  private readonly holder = new Group()
  private camera: Camera
  readonly view: EffectView

  constructor(readonly doc: EffectDoc, readonly options: StageOptions = {}) {
    const extent = doc.extent * (options.size ?? 1)
    this.ground = new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial({ color: '#7c7f85', roughness: 1 }))
    this.ground.rotation.x = -Math.PI / 2
    this.ground.scale.setScalar(Math.max(60, extent * 40))
    this.sun.position.set(3, 6, 4)
    this.scene.add(this.ground, this.ambient, this.sun, this.holder)
    const pixel = options.pixel ? (options.pixelsPerUnit ?? 16) : 0
    this.view = new EffectView(doc, { seed: options.seed ?? 7, size: options.size, color: options.color, amount: options.amount, pixelsPerUnit: pixel, particleScale: options.particleScale, pictures: options.pictures ?? editorPictures })
    this.holder.add(this.view.object)
    // Tall effects (fireworks, smoke columns) are framed by their height.
    const tall = /firework|column|chimney|waterfall/.test(doc.name.toLowerCase())
    // Effects held up by their scenery (a torch on its stick) stand above the floor.
    if (doc.props.includes('torch') || doc.props.includes('brazier')) this.holder.position.y = 0.8 * (options.size ?? 1)
    const center = new Vector3(0, extent * (tall ? 0.85 : 0.28) + this.holder.position.y * 0.6, 0)
    if (pixel) {
      const half = extent * (tall ? 0.7 : 0.55)
      const cam = new OrthographicCamera(-half, half, half, -half, 0.1, 100)
      cam.position.set(0, center.y, 20)
      cam.lookAt(center.x, center.y, 0)
      this.camera = cam
      // 2D: the effect stands on a floor line seen from the front.
      this.ground.rotation.x = 0
      this.ground.position.set(0, -50, -1)
      this.ground.scale.set(200, 100, 1)
    } else {
      const cam = new PerspectiveCamera(40, 1, 0.05, 2000)
      const distance = extent * (tall ? 1.9 : 1.5) + 0.35
      cam.position.set(distance * 0.62, center.y + distance * 0.34, distance * 0.78)
      cam.lookAt(center)
      this.camera = cam
    }
    this.camera.updateMatrixWorld()
    this.holder.updateMatrixWorld(true)
  }

  setBackground(kind: StageBackground): void {
    const b = BACKGROUNDS[kind]
    this.scene.background = new Color(b.sky)
    this.ground.material.color.set(b.ground)
    this.ambient.intensity = b.ambient
    this.sun.intensity = b.sun
  }

  /** Advances the effect to `seconds` after the start (from where it is now). */
  advanceTo(seconds: number, from: number): void {
    const env = { windX: 0, windZ: 0, ground: (_x: number, _z: number) => 0 }
    this.view.lastGround = this.options.pixel ? null : env.ground
    let t = from
    while (t < seconds - 1e-6) {
      const dt = Math.min(1 / 45, seconds - t)
      this.view.step(dt, env)
      t += dt
    }
  }

  /** Draws a width x height picture into ctx at (x, y). */
  renderTo(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number): void {
    const renderer = stageRenderer()
    const cam = this.camera as PerspectiveCamera
    if (cam.isPerspectiveCamera) {
      cam.aspect = width / height
      cam.updateProjectionMatrix()
    } else {
      const o = this.camera as OrthographicCamera
      const half = (o.top - o.bottom) / 2
      o.left = -half * (width / height)
      o.right = half * (width / height)
      o.updateProjectionMatrix()
    }
    this.view.prepare(this.camera)
    updateEffectLighting(this.scene)
    // Drawn to the stage's own canvas so tone mapping applies, as in the editor's plain look.
    renderer.setSize(width, height, false)
    renderer.setRenderTarget(null)
    renderer.setClearColor(this.scene.background as Color, 1)
    renderer.clear(true, true, true)
    renderer.render(this.scene, this.camera)
    ctx.drawImage(renderer.domElement, 0, 0, width, height, x, y, width, height)
  }

  dispose(): void {
    this.view.dispose()
    this.ground.geometry.dispose()
    this.ground.material.dispose()
  }
}

export interface ContactSheetOptions extends StageOptions {
  /** Moments to show, seconds after the start (default spread over the effect). */
  times?: number[]
  cell?: number
  backgrounds?: StageBackground[]
}

/** Default moments: across one cycle (or the whole of a one-shot). */
export function defaultTimes(doc: EffectDoc, count = 6): number[] {
  let life = 0
  for (const e of doc.emitters) life = Math.max(life, typeof e.lifetime === 'number' ? e.lifetime : Math.max(...e.lifetime))
  const span = doc.loop ? Math.max(doc.duration, Math.min(6, life)) * (doc.prewarm ? 1 : 1.4) : Math.min(doc.duration, life + 0.6)
  const start = doc.loop ? 0.15 : 0.04
  return Array.from({ length: count }, (_, i) => Math.round((start + (span - start) * (i / (count - 1)) ** 1.3) * 100) / 100)
}

/** Several moments of an effect on one canvas: a row per background, labeled with the time. */
export function renderContactSheet(doc: EffectDoc, options: ContactSheetOptions = {}): HTMLCanvasElement {
  const times = [...(options.times ?? defaultTimes(doc))].sort((a, b) => a - b).slice(0, 10)
  const cell = options.cell ?? 220
  const backgrounds = options.backgrounds ?? ['neutral', 'dark']
  const label = 18
  const canvas = document.createElement('canvas')
  canvas.width = cell * times.length
  canvas.height = (cell + label) * backgrounds.length
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#16181d'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  backgrounds.forEach((bg, row) => {
    const stage = new EffectStage(doc, options)
    stage.setBackground(bg)
    if (doc.prewarm && doc.loop) stage.advanceTo(Math.min(6, doc.duration * 2), 0)
    let at = 0
    times.forEach((t, col) => {
      stage.advanceTo(t, at)
      at = t
      stage.renderTo(ctx, col * cell, row * (cell + label) + label, cell, cell)
      ctx.fillStyle = '#c9ced8'
      ctx.font = '12px system-ui, sans-serif'
      ctx.fillText(`${t.toFixed(2)} s${col === 0 ? ` · ${bg}${options.pixel ? ' · pixel art' : ''}` : ''}`, col * cell + 6, row * (cell + label) + 13)
    })
    stage.dispose()
  })
  return canvas
}

/**
 * A strip of `frames` frames (one loop of the effect) for a moving
 * thumbnail: played by CSS `steps()` over `seconds`.
 */
/** A background the effect reads against: glowing effects at dusk, fireflies at night, smoke, water and dust by day. */
export function thumbnailBackground(doc: EffectDoc): StageBackground {
  if (doc.category === 'fire' || doc.category === 'magic') return 'dusk'
  if (/firefl/i.test(doc.name)) return 'dark'
  const glowing = doc.emitters.filter((e) => e.render.blend === 'add' && e.brightness >= 2).length
  return glowing > doc.emitters.length / 2 ? 'dusk' : 'neutral'
}

export function renderThumbnailStrip(doc: EffectDoc, width: number, height: number, frames = 16, options: StageOptions & { background?: StageBackground } = {}): { url: string; seconds: number } {
  // Wide effects made of tiny particles (embers, fireflies, motes) would be specks in a thumbnail.
  let biggest = 0
  for (const e of doc.emitters) biggest = Math.max(biggest, typeof e.size === 'number' ? e.size : Math.max(...e.size))
  const particleScale = options.particleScale ?? Math.min(4, Math.max(1, (doc.extent * 0.05) / Math.max(0.005, biggest)))
  const stage = new EffectStage(doc, { ...options, particleScale })
  stage.setBackground(options.background ?? thumbnailBackground(doc))
  let life = 0
  for (const e of doc.emitters) life = Math.max(life, typeof e.lifetime === 'number' ? e.lifetime : Math.max(...e.lifetime))
  const seconds = doc.loop ? Math.max(1.2, Math.min(3, doc.duration)) : Math.min(2.5, Math.max(1, life + 0.4))
  // Loops start warmed so the strip repeats seamlessly enough; one-shots just after they fire.
  let at = 0
  if (!doc.loop) {
    stage.advanceTo(0.05, 0)
    at = 0.05
  }
  if (doc.loop) {
    const warm = Math.min(6, Math.max(doc.duration * 2, life))
    stage.advanceTo(warm, 0)
    at = warm
  }
  const canvas = document.createElement('canvas')
  canvas.width = width * frames
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const start = at
  for (let i = 0; i < frames; i++) {
    // One-shots: more frames early, where the action is.
    const k = i / frames
    const t = doc.loop ? start + seconds * k : 0.05 + seconds * k * k
    stage.advanceTo(t, at)
    at = t
    stage.renderTo(ctx, i * width, 0, width, height)
  }
  stage.dispose()
  return { url: canvas.toDataURL('image/png'), seconds }
}
