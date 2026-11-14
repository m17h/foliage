/**
 * The live editor viewport, as the 2D layer tools need it: its look (the
 * compositor's parallax preview), a redraw, and layer thumbnails. The
 * viewport registers itself while mounted.
 */
import { Color, WebGLRenderTarget, type Light, type OrthographicCamera, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three'
import { applyMood2d } from '@shared/layers2d/moods'
import { layerSceneInfo, THREE_LIGHT_UNITS, uses2dLightUnits } from '@shared/layers2d/ops'
import { sceneStore } from '@/store/scene'
import type { WorldLook } from '@runtime/render/world/world-look'

export interface LayersView {
  renderer: WebGLRenderer
  scene: Scene
  look: WorldLook
  camera(): PerspectiveCamera | OrthographicCamera
  background(): Color
  requestRender(): void
}

let current: LayersView | null = null
const listeners = new Set<() => void>()

export function registerLayersView(view: LayersView): () => void {
  current = view
  for (const fn of listeners) fn()
  return () => {
    if (current === view) current = null
  }
}

export function layersView(): LayersView | null {
  return current
}

/** Called when a viewport registers (to push the parallax preview setting). */
export function onLayersView(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/**
 * Small pictures of each layer alone, as the editor view shows it now
 * (data URLs; null for a layer that cannot be drawn). Drawn by the same
 * compositor, so they show fills, parallax and light.
 */
export function layerThumbnails(ids: readonly string[], width: number, height: number): Map<string, string | null> {
  const out = new Map<string, string | null>()
  const view = current
  const flat2d = view?.look.flat2d
  if (!view || !flat2d?.active) return out
  const target = new WebGLRenderTarget(width, height)
  const pixels = new Uint8Array(width * height * 4)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(width, height)
  const camera = view.camera()
  const clear = new Color(0, 0, 0)
  try {
    for (const id of ids) {
      flat2d.solo = id
      flat2d.draw(camera, clear, { output: target })
      view.renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
      // Rows come bottom first.
      for (let y = 0; y < height; y++) image.data.set(pixels.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4)
      ctx.putImageData(image, 0, 0)
      out.set(id, canvas.toDataURL('image/png'))
    }
  } finally {
    flat2d.solo = null
    target.dispose()
    view.renderer.setRenderTarget(null)
    view.requestRender()
  }
  return out
}

/**
 * Small pictures of the scene as the editor view frames it now, with each 2D
 * mood applied (JPEG data URLs; null when the view cannot draw). Drawn by
 * the same compositor with the mood's layers and environment for a moment.
 */
export function renderMood2dPreviews(ids: readonly string[], width: number, height: number): (string | null)[] {
  const view = current
  const doc = sceneStore.getState().doc
  const flat2d = view?.look.flat2d
  if (!view || !doc || doc.mode !== '2d' || !flat2d) return ids.map(() => null)
  const base = view.camera()
  const camera = base.clone() as typeof base
  if ((camera as OrthographicCamera).isOrthographicCamera) {
    const c = camera as OrthographicCamera
    const half = (c.top - c.bottom) / 2
    const mid = (c.left + c.right) / 2
    c.left = mid - half * (width / height)
    c.right = mid + half * (width / height)
  } else (camera as PerspectiveCamera).aspect = width / height
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  const target = new WebGLRenderTarget(width, height)
  const pixels = new Uint8Array(width * height * 4)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(width, height)
  const lights: Light[] = []
  view.scene.traverse((o) => {
    if ((o as Light).isLight) lights.push(o as Light)
  })
  const out: (string | null)[] = []
  const animate = flat2d.animate
  try {
    flat2d.animate = false
    for (const id of ids) {
      const mood = applyMood2d(doc, id)
      // The scene's lights hold the file's values; a mood moves an older scene to 2D units (divided by pi).
      const k = uses2dLightUnits(doc) ? 1 : 1 / THREE_LIGHT_UNITS
      for (const light of lights) light.intensity *= k
      flat2d.setEnvironment(mood.environment, '2d')
      flat2d.setScene(layerSceneInfo(mood))
      flat2d.draw(camera, view.background(), { output: target })
      for (const light of lights) light.intensity /= k
      view.renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
      for (let y = 0; y < height; y++) image.data.set(pixels.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4)
      ctx.putImageData(image, 0, 0)
      out.push(canvas.toDataURL('image/jpeg', 0.85))
    }
  } catch (error) {
    console.warn('2D mood previews could not be drawn:', error)
    while (out.length < ids.length) out.push(null)
  } finally {
    flat2d.animate = animate
    flat2d.setEnvironment(doc.environment, doc.mode)
    flat2d.setScene(layerSceneInfo(doc))
    target.dispose()
    view.renderer.setRenderTarget(null)
    view.requestRender()
  }
  return out
}

const renderedListeners = new Set<() => void>()

/** The viewport drew a frame (overlays that follow the view listen). */
export function viewRendered(): void {
  for (const fn of renderedListeners) fn()
}

export function onViewRendered(fn: () => void): () => void {
  renderedListeners.add(fn)
  return () => renderedListeners.delete(fn)
}
