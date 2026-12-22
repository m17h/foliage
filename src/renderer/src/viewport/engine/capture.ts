/**
 * Viewport capture: renders one clean frame (the caller hides gizmos,
 * outlines and hover effects) straight into the canvas at the capture size,
 * reads it back as PNG in the same task, then restores the normal size.
 *
 * Rendering at the target size (instead of scaling a screenshot down) keeps
 * the image sharp and anti-aliased, and it works even when no frame has been
 * drawn recently: the frame is produced on demand.
 */
import type { ViewportCapture } from '../handle'
import type { RenderBackend } from './backend'

export interface CaptureHooks {
  /** Renders a clean frame; `pixelRatio` is the effective device pixel ratio of the capture. */
  render(pixelRatio: number): void
  /** Renders the normal view again after the backend has been restored. */
  restore(): void
}

/** Size of the drawing buffer used when the viewport is collapsed or hidden. */
const FALLBACK_WIDTH = 1280
const FALLBACK_HEIGHT = 720

/** `size`: the view's size in the picture (CSS pixels), instead of the panel's; the hooks fit the camera to it. */
export function captureView(backend: RenderBackend, maxSize: number, hooks: CaptureHooks, size?: { width: number; height: number }): ViewportCapture {
  const renderer = backend.renderer
  const limit = Math.max(16, Math.floor(maxSize))
  const cssW = size ? size.width : backend.width > 1 ? backend.width : FALLBACK_WIDTH
  const cssH = size ? size.height : backend.height > 1 ? backend.height : FALLBACK_HEIGHT
  const dpr = backend.pixelRatio
  const scale = Math.min(1, limit / Math.max(cssW * dpr, cssH * dpr))
  const width = Math.max(1, Math.round(cssW * dpr * scale))
  const height = Math.max(1, Math.round(cssH * dpr * scale))

  let dataUrl: string
  try {
    renderer.setPixelRatio(1)
    renderer.setSize(width, height, false)
    hooks.render(dpr * scale)
    // The drawing buffer is still intact within this task, even without preserveDrawingBuffer.
    dataUrl = backend.canvas.toDataURL('image/png')
  } finally {
    renderer.setPixelRatio(dpr)
    renderer.setSize(backend.width, backend.height, false)
    hooks.restore()
  }
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
  return { mimeType: 'image/png', base64, width, height }
}
