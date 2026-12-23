/**
 * Draws one moment of a scene transition onto a 2D canvas the size of the
 * view (device pixels). Used by the game's cover (player.ts), the editor's
 * "Try it" over the viewport and the picker's small moving pictures.
 *
 *   - Pixel art (`artPixel` > 0): every kind but fade is worked out per art
 *     pixel on a small grid and scaled up without smoothing, so edges are
 *     whole art pixels and soft edges are dithered, never see-through.
 *   - Elsewhere: smooth shapes (a circle, a gradient edge, stripes), and the
 *     dissolve as fine grain.
 *   - A picture transition covers a project image's dark parts first (its
 *     brightness read once per size); one drawn by game code draws itself.
 *   - Pixelate shrinks a picture of the view into blocks and tints it.
 */
import { covered, maskBrightness, maskFor, pictureCover, pixelateBlock, pixelateTint, SHUTTER_STRIPES, shutterCover, type TransitionPhase } from '@shared/transition/math'
import { OWN_TRANSITIONS, type TransitionKind, type TransitionSpec } from '@shared/transition/format'

export interface TransitionFrame {
  spec: TransitionSpec
  phase: TransitionPhase
  /** Coverage: 0 clear .. 1 the whole view is the color. */
  p: number
  /** The canvas size, device pixels. */
  width: number
  height: number
  /** Device pixels per art pixel in pixel art, else 0. */
  artPixel: number
  /** Device pixels per CSS pixel (the grain of a smooth dissolve). */
  scale: number
  /** Iris centre, device pixels; null: the middle. */
  point: { x: number; y: number } | null
  /** Pixelate: a picture of the view (null: the tint only). */
  picture?: CanvasImageSource | null
  /** A picture transition's image (null: not loaded or unreadable, so it fades). */
  mask?: ImageBitmap | null
  /** Pixelate: the view height its blocks are sized for (default the canvas height; small previews pass more so blocks read). */
  blockHeight?: number
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** "#rgb" / "#rrggbb" as [r, g, b]; black when it can't be read. */
export function rgbOf(color: string): [number, number, number] {
  const hex = color.trim().replace('#', '')
  const full = hex.length === 3 ? hex.replace(/./g, (c) => c + c) : hex
  const n = /^[0-9a-fA-F]{6}$/.test(full) ? parseInt(full, 16) : 0
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const rgba = ([r, g, b]: [number, number, number], a: number) => `rgba(${r},${g},${b},${a})`

/** Scratch canvases, reused (one per purpose). */
const scratch = new Map<string, { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; data?: ImageData }>()
function scratchOf(key: string, width: number, height: number) {
  let s = scratch.get(key)
  if (!s) {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: false })
    if (!context) return null
    s = { canvas, context }
    scratch.set(key, s)
  }
  if (s.canvas.width !== width || s.canvas.height !== height) {
    s.canvas.width = width
    s.canvas.height = height
    s.data = undefined
  }
  return s
}

/** Draws the moment (clearing the canvas first). */
export function drawTransition(context: CanvasRenderingContext2D, f: TransitionFrame): void {
  const W = Math.max(1, Math.round(f.width))
  const H = Math.max(1, Math.round(f.height))
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.globalAlpha = 1
  context.globalCompositeOperation = 'source-over'
  context.clearRect(0, 0, W, H)
  const p = clamp01(f.p)
  if (p <= 0) return
  const rgb = rgbOf(f.spec.color)
  if (p >= 1) {
    context.fillStyle = rgba(rgb, 1)
    context.fillRect(0, 0, W, H)
    return
  }
  const kind = f.spec.kind
  const fade = () => {
    context.fillStyle = rgba(rgb, p)
    context.fillRect(0, 0, W, H)
  }
  if (kind === 'fade') return fade()
  if (kind === 'own') return drawOwn(context, f, W, H, p) ? undefined : fade()
  if (kind === 'picture') return f.mask && drawPicture(context, f, f.mask, W, H, p, rgb) ? undefined : fade()
  if (kind === 'pixelate') return drawPixelate(context, f, W, H, p, rgb)
  if (f.artPixel > 0 || kind === 'dissolve') return drawCells(context, f, kind, W, H, p, rgb)
  drawSmooth(context, f, W, H, p, rgb)
}

/** Names already said to have failed (once each). */
const failed = new Set<string>()

/** A transition the game's code draws. False: there is none by that name, or it threw (then it fades). */
function drawOwn(context: CanvasRenderingContext2D, f: TransitionFrame, W: number, H: number, p: number): boolean {
  const name = f.spec.own ?? ''
  const draw = OWN_TRANSITIONS.get(name)
  if (!draw) return false
  context.save()
  try {
    draw(context, { phase: f.phase, p, width: W, height: H, scale: f.scale, artPixel: f.artPixel, color: f.spec.color, x: f.point?.x ?? W / 2, y: f.point?.y ?? H / 2, view: f.picture ?? null })
    return true
  } catch (error) {
    if (!failed.has(name)) console.error(`The transition "${name}" failed while drawing, so it fades:`, error)
    failed.add(name)
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, W, H)
    return false
  } finally {
    context.restore()
  }
}

/** Brightness of each cell of a mask picture that fills the view (cropped to its shape), 0..1; kept per picture. */
const brightness = new WeakMap<object, { w: number; h: number; values: Float32Array }>()
function brightnessOf(mask: ImageBitmap, w: number, h: number, smooth: boolean): Float32Array | null {
  const known = brightness.get(mask)
  if (known && known.w === w && known.h === h) return known.values
  const s = scratchOf('mask', w, h)
  if (!s) return null
  const fit = Math.max(w / mask.width, h / mask.height)
  s.context.imageSmoothingEnabled = smooth || fit < 1
  s.context.imageSmoothingQuality = 'high'
  // See-through parts count as white: covered last.
  s.context.fillStyle = '#fff'
  s.context.fillRect(0, 0, w, h)
  s.context.drawImage(mask, (w - mask.width * fit) / 2, (h - mask.height * fit) / 2, mask.width * fit, mask.height * fit)
  const values = maskBrightness(s.context.getImageData(0, 0, w, h).data)
  brightness.set(mask, { w, h, values })
  return values
}

/** The longest side a smooth picture transition is worked out at (scaled up smoothly to the view). */
const PICTURE_CELLS = 960

/** A picture's dark parts are covered first (and shown last coming in): in art pixels, or smoothly. */
function drawPicture(context: CanvasRenderingContext2D, f: TransitionFrame, image: ImageBitmap, W: number, H: number, p: number, rgb: [number, number, number]): boolean {
  const pixel = f.artPixel > 0
  const cell = pixel ? Math.max(1, Math.round(f.artPixel)) : Math.max(1, Math.max(W, H) / PICTURE_CELLS)
  const startX = pixel ? ((W / 2) % cell) - cell : 0
  const startY = pixel ? ((H / 2) % cell) - cell : 0
  const gw = Math.ceil((W - startX) / cell)
  const gh = Math.ceil((H - startY) / cell)
  const values = brightnessOf(image, gw, gh, !pixel)
  const s = scratchOf('picture', gw, gh)
  if (!values || !s) return false
  s.data ??= s.context.createImageData(gw, gh)
  const words = new Uint32Array(s.data.data.buffer)
  const color = (rgb[2] << 16) | (rgb[1] << 8) | rgb[0]
  const soft = f.spec.edge === 'soft'
  const cover = pictureCover(p, soft ? 0.12 : pixel ? 0 : 0.01)
  for (let y = 0; y < gh; y++) {
    const row = y * gw
    for (let x = 0; x < gw; x++) {
      const v = cover(values[row + x]!)
      words[row + x] = pixel ? (covered(v, x, y) ? ((255 << 24) | color) >>> 0 : 0) : ((Math.round(v * 255) << 24) | color) >>> 0
    }
  }
  s.context.putImageData(s.data, 0, 0)
  context.imageSmoothingEnabled = !pixel
  context.drawImage(s.canvas, 0, 0, gw, gh, startX, startY, gw * cell, gh * cell)
  return true
}

/** Every kind worked out per cell (an art pixel, or a few screen pixels for the dissolve), scaled up crisply. */
function drawCells(context: CanvasRenderingContext2D, f: TransitionFrame, kind: TransitionKind, W: number, H: number, p: number, rgb: [number, number, number]): void {
  const pixel = f.artPixel > 0
  const cell = pixel ? Math.max(1, Math.round(f.artPixel)) : Math.max(1, Math.round(2 * f.scale))
  // A cell boundary through the middle of the view (as the pixel-perfect camera has its art pixels).
  const startX = pixel ? ((W / 2) % cell) - cell : 0
  const startY = pixel ? ((H / 2) % cell) - cell : 0
  const gw = Math.ceil((W - startX) / cell)
  const gh = Math.ceil((H - startY) / cell)
  const s = scratchOf('cells', gw, gh)
  if (!s) return
  s.data ??= s.context.createImageData(gw, gh)
  const words = new Uint32Array(s.data.data.buffer)
  const on = (255 << 24) | (rgb[2] << 16) | (rgb[1] << 8) | rgb[0]
  const point = f.point ?? { x: W / 2, y: H / 2 }
  const mask = maskFor(kind, f.phase, p, {
    w: gw,
    h: gh,
    px: (point.x - startX) / cell,
    py: (point.y - startY) / cell,
    angle: f.spec.angle,
    soft: f.spec.edge === 'soft',
    pixel,
  })
  for (let y = 0; y < gh; y++) {
    const row = y * gw
    for (let x = 0; x < gw; x++) words[row + x] = covered(mask(x, y), x, y) ? on : 0
  }
  s.context.putImageData(s.data, 0, 0)
  context.imageSmoothingEnabled = false
  context.drawImage(s.canvas, 0, 0, gw, gh, startX, startY, gw * cell, gh * cell)
}

/** Iris, wipe and shutter as smooth shapes (views that aren't pixel art). */
function drawSmooth(context: CanvasRenderingContext2D, f: TransitionFrame, W: number, H: number, p: number, rgb: [number, number, number]): void {
  const soft = f.spec.edge === 'soft'
  if (f.spec.kind === 'iris') {
    const px = f.point?.x ?? W / 2
    const py = f.point?.y ?? H / 2
    const band = soft ? Math.max(2, Math.min(W, H) * 0.06) : 0
    const far = Math.max(Math.hypot(px, py), Math.hypot(W - px, py), Math.hypot(px, H - py), Math.hypot(W - px, H - py))
    const r = (1 - p) * (far + band + 1) - band
    if (band > 0) {
      const inner = Math.max(0, r)
      const gradient = context.createRadialGradient(px, py, inner, px, py, Math.max(inner + 0.01, r + band))
      gradient.addColorStop(0, rgba(rgb, clamp01(-r / band)))
      gradient.addColorStop(1, rgba(rgb, 1))
      context.fillStyle = gradient
      context.fillRect(0, 0, W, H)
    } else {
      context.fillStyle = rgba(rgb, 1)
      context.beginPath()
      context.rect(0, 0, W, H)
      if (r > 0) {
        context.moveTo(px + r, py)
        context.arc(px, py, r, 0, Math.PI * 2)
      }
      context.fill('evenodd')
    }
    return
  }
  const a = (f.spec.angle * Math.PI) / 180
  const dx = Math.cos(a)
  const dy = Math.sin(a)
  const corners = [0, W * dx, H * dy, W * dx + H * dy]
  const min = Math.min(...corners)
  const extent = Math.max(1e-6, Math.max(...corners) - min)
  if (f.spec.kind === 'wipe') {
    // Along the way it moves: solid up to the edge, then the soft band (half a pixel when hard).
    const band = soft ? 0.2 : 0.5 / extent
    const e = f.phase === 'out' ? p * (1 + band) : (1 - p) * (1 + band) - band
    const at = (s: number) => min + s * extent
    const [from, to] = f.phase === 'out' ? [at(e - band), at(e)] : [at(e + band), at(e)]
    const gradient = context.createLinearGradient(from * dx, from * dy, to * dx, to * dy)
    gradient.addColorStop(0, rgba(rgb, 1))
    gradient.addColorStop(1, rgba(rgb, 0))
    context.fillStyle = gradient
    context.fillRect(0, 0, W, H)
    return
  }
  if (f.spec.kind === 'shutter') {
    // One stripe's profile, repeated across the view by a pattern turned the way it moves.
    const stripe = Math.max(2, Math.round(extent / SHUTTER_STRIPES))
    const s = scratchOf('stripe', stripe, 1)
    if (!s) return
    const profile = s.context.createImageData(stripe, 1)
    const cover = shutterCover(f.phase, p, soft)
    for (let x = 0; x < stripe; x++) {
      const v = cover((x + 0.5) / stripe)
      profile.data.set([rgb[0], rgb[1], rgb[2], Math.round(v * 255)], x * 4)
    }
    s.context.putImageData(profile, 0, 0)
    const pattern = context.createPattern(s.canvas, 'repeat')
    if (!pattern) return
    pattern.setTransform(new DOMMatrix().rotate(f.spec.angle).translate(min, 0))
    context.fillStyle = pattern
    context.fillRect(0, 0, W, H)
  }
}

/** Pixelate: the picture in blocks, the color over it as it closes. */
function drawPixelate(context: CanvasRenderingContext2D, f: TransitionFrame, W: number, H: number, p: number, rgb: [number, number, number]): void {
  const picture = f.picture
  if (picture) {
    const block = pixelateBlock(p, f.blockHeight ?? H, f.artPixel)
    const tw = Math.max(1, Math.ceil(W / block))
    const th = Math.max(1, Math.ceil(H / block))
    const s = scratchOf('blocks', tw, th)
    if (s) {
      s.context.imageSmoothingEnabled = true
      s.context.imageSmoothingQuality = 'medium'
      s.context.clearRect(0, 0, tw, th)
      try {
        s.context.drawImage(picture, 0, 0, (tw * block * pictureWidth(picture)) / W, (th * block * pictureHeight(picture)) / H, 0, 0, tw, th)
      } catch {
        // A picture that can't be drawn (not loaded yet): the tint only.
      }
      context.imageSmoothingEnabled = false
      // The blocks come in over the first moments, so what is drawn over the game (its HUD) goes smoothly.
      context.globalAlpha = Math.min(1, p / 0.2)
      context.drawImage(s.canvas, 0, 0, tw, th, 0, 0, tw * block, th * block)
      context.globalAlpha = 1
    }
  }
  const tint = picture ? pixelateTint(p) : p
  if (tint > 0) {
    context.fillStyle = rgba(rgb, tint)
    context.fillRect(0, 0, W, H)
  }
}

const pictureWidth = (p: CanvasImageSource) => ('naturalWidth' in p && p.naturalWidth ? p.naturalWidth : 'videoWidth' in p && p.videoWidth ? p.videoWidth : Number((p as { width?: unknown }).width) || 1)
const pictureHeight = (p: CanvasImageSource) => ('naturalHeight' in p && p.naturalHeight ? p.naturalHeight : 'videoHeight' in p && p.videoHeight ? p.videoHeight : Number((p as { height?: unknown }).height) || 1)
