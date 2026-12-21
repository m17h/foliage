/**
 * `editor.capture`: a picture of any part of the editor interface (the whole
 * window, the screen in front, a panel, an open dialog or menu, or the part
 * headed by some text), so the agent can see what the user sees and check
 * interface work. The renderer says where the part is (`editor.region`); the
 * window's own compositor takes the picture.
 */
import { nativeImage, type WebContents } from 'electron'
import type { EngineCapture } from '@shared/engine-rpc'
import type { EditorArea } from '@shared/editor-rpc'
import { getMainWindow, handle } from './context'
import { invokeEngine, registerLocalEngineMethod } from './engine-rpc'

const MAX_CAPTURE = 4096

/**
 * capturePage, but a window that is not drawn (minimized, covered) can leave it waiting for a frame that never
 * comes: after `ms` it counts as empty.
 */
export async function capturePageWithin(contents: WebContents, area: Electron.Rectangle | undefined, ms = 2500): Promise<Electron.NativeImage> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<Electron.NativeImage>((resolve) => { timer = setTimeout(() => resolve(nativeImage.createEmpty()), ms) })
  try {
    return await Promise.race([contents.capturePage(area), late])
  } finally {
    clearTimeout(timer)
  }
}

/** True when every sampled pixel is (nearly) black: nothing was composited. */
export function looksBlank(image: Electron.NativeImage): boolean {
  const { width, height } = image.getSize()
  const bitmap = image.toBitmap()
  const pixels = width * height
  const stride = Math.max(1, Math.floor(pixels / 4096))
  for (let p = 0; p < pixels; p += stride) {
    const i = p * 4
    if (bitmap[i]! > 6 || bitmap[i + 1]! > 6 || bitmap[i + 2]! > 6) return false
  }
  return true
}

async function captureEditor(params: { area?: EditorArea; find?: string; maxSize?: number }): Promise<EngineCapture> {
  const window = getMainWindow()
  if (!window) throw new Error('The editor window is not available.')
  const contents = window.webContents
  let area: Electron.Rectangle | undefined
  let label = 'the editor window'
  if ((params.area && params.area !== 'window') || params.find) {
    const rect = await invokeEngine('editor.region', { area: params.area, find: params.find })
    const zoom = contents.getZoomFactor()
    area = { x: Math.round(rect.x * zoom), y: Math.round(rect.y * zoom), width: Math.max(1, Math.round(rect.width * zoom)), height: Math.max(1, Math.round(rect.height * zoom)) }
    label = rect.label
  }
  // A hidden page (window minimized, or covered by another window) is not drawn: a picture would show the last
  // frame it drew, which may be stale. Let it draw while the picture is taken (as a playing game does).
  const hidden = await contents.executeJavaScript('document.visibilityState', true).then((v) => v === 'hidden', () => false)
  const throttled = contents.getBackgroundThrottling()
  if (hidden && throttled) contents.setBackgroundThrottling(false)
  try {
    return await pictureOf(contents, area, label, params.maxSize, hidden)
  } finally {
    if (hidden && throttled && !contents.isDestroyed()) contents.setBackgroundThrottling(true)
  }
}

async function pictureOf(contents: WebContents, area: Electron.Rectangle | undefined, label: string, maxSize: number | undefined, hidden: boolean): Promise<EngineCapture> {
  // Let a part just scrolled into view, a screen just opened or a menu just shown paint first.
  // (No frames come while the window is hidden: never wait longer than a moment.)
  await contents.executeJavaScript('new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r(true))); setTimeout(() => r(false), 400) })', true).catch(() => false)
  const unseen = `Could not picture ${label}: the editor window is minimized or covered, so the interface is not drawn right now (a picture would be out of date). capture_viewport and play_game capture still work; ask the user to bring the editor to the front for pictures of the interface.`
  if (hidden && !(await drawsNow(contents))) throw new Error(unseen)
  let image = await capturePageWithin(contents, area)
  if (image.isEmpty() || looksBlank(image)) {
    // A covered or minimized window is not drawn; one more try after it was asked to paint.
    contents.invalidate()
    await new Promise((r) => setTimeout(r, 120))
    image = await capturePageWithin(contents, area)
  }
  if (image.isEmpty() || looksBlank(image)) throw new Error(unseen)
  const limit = Math.max(16, Math.min(MAX_CAPTURE, Math.floor(maxSize ?? 1600)))
  const size = image.getSize()
  const scale = Math.min(1, limit / Math.max(size.width, size.height))
  if (scale < 1) image = image.resize({ width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)), quality: 'good' })
  const final = image.getSize()
  return { mimeType: 'image/png', base64: image.toPNG().toString('base64'), width: final.width, height: final.height }
}

/** Whether the window draws new frames now: a dot of a fresh color in the corner must show up in a picture. */
export async function drawsNow(contents: WebContents): Promise<boolean> {
  const [r, g, b] = [40 + Math.floor(Math.random() * 180), 40 + Math.floor(Math.random() * 180), 40 + Math.floor(Math.random() * 180)]
  const probe = `(() => { let d = document.getElementById('foliage-capture-probe'); if (!d) { d = document.createElement('div'); d.id = 'foliage-capture-probe'; d.style.cssText = 'position:fixed;left:0;top:0;width:4px;height:4px;z-index:2147483647;pointer-events:none'; document.body.appendChild(d) } d.style.background = 'rgb(${r},${g},${b})'; return new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done(true))); setTimeout(() => done(false), 400) }) })()`
  try {
    await contents.executeJavaScript(probe, true)
    const zoom = contents.getZoomFactor()
    const image = await capturePageWithin(contents, { x: 0, y: 0, width: Math.max(1, Math.round(2 * zoom)), height: Math.max(1, Math.round(2 * zoom)) }, 1500)
    if (image.isEmpty()) return false
    const px = image.toBitmap()
    // BGRA; color management may move a value a little.
    return Math.abs(px[2]! - r) < 12 && Math.abs(px[1]! - g) < 12 && Math.abs(px[0]! - b) < 12
  } catch {
    return false
  } finally {
    await contents.executeJavaScript(`document.getElementById('foliage-capture-probe')?.remove()`, true).catch(() => undefined)
  }
}

/** A part of the window as drawn now, for a tag's picture (renderer/src/tags/picture.ts marks and shrinks it). */
async function pictureArea(area: { x: number; y: number; width: number; height: number }): Promise<{ base64: string; width: number; height: number } | null> {
  const contents = getMainWindow()?.webContents
  if (!contents || ![area?.x, area?.y, area?.width, area?.height].every(Number.isFinite) || area.width < 1 || area.height < 1) return null
  const zoom = contents.getZoomFactor()
  const image = await capturePageWithin(contents, {
    x: Math.max(0, Math.round(area.x * zoom)), y: Math.max(0, Math.round(area.y * zoom)),
    width: Math.max(1, Math.round(area.width * zoom)), height: Math.max(1, Math.round(area.height * zoom)),
  }, 1200)
  if (image.isEmpty()) return null
  const { width, height } = image.getSize()
  return { base64: image.toPNG().toString('base64'), width, height }
}

export function registerEditorCapture(): void {
  handle('app:pictureArea', pictureArea)
  registerLocalEngineMethod('editor.capture', (params) => captureEditor(params))
}
