/**
 * Drawing sprite frames in editor UI: one frame of a decoded image fitted
 * into a box (crisp when enlarged), with optional flip, tint and opacity,
 * and a real-time clock for playing animations.
 */
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { cn } from '@/lib/cn'
import { fitInBox } from './sheet-geometry'
import type { Rect } from './sheet-analysis'
import './sprites.css'

let scratch: OffscreenCanvas | null = null

export interface DrawOptions {
  pixelArt?: boolean
  flipX?: boolean
  flipY?: boolean
  /** Hex tint multiplied with the image; white or empty leaves it unchanged. */
  tint?: string
  opacity?: number
  /** Largest enlargement (default 8). */
  maxUpscale?: number
}

/**
 * Draws `rect` of `image` centered in a canvas of `width` × `height` CSS
 * pixels. Returns the drawn area in CSS pixels.
 */
export function drawFrame(
  canvas: HTMLCanvasElement,
  image: CanvasImageSource & { width: number; height: number },
  rect: Rect | null,
  width: number,
  height: number,
  options: DrawOptions = {},
): Rect {
  const dpr = window.devicePixelRatio || 1
  const pw = Math.max(1, Math.round(width * dpr))
  const ph = Math.max(1, Math.round(height * dpr))
  if (canvas.width !== pw) canvas.width = pw
  if (canvas.height !== ph) canvas.height = ph
  const ctx = canvas.getContext('2d')
  if (!ctx) return { x: 0, y: 0, width: 0, height: 0 }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, pw, ph)
  const src = rect ?? { x: 0, y: 0, width: image.width, height: image.height }
  if (src.width <= 0 || src.height <= 0) return { x: 0, y: 0, width: 0, height: 0 }
  // Fit in device pixels so whole-number enlargements stay exact on HiDPI screens.
  const fit = fitInBox(src.width, src.height, pw, ph, { pixelArt: options.pixelArt ?? true, maxUpscale: (options.maxUpscale ?? 8) * dpr })
  const dx = Math.round((pw - fit.width) / 2)
  const dy = Math.round((ph - fit.height) / 2)
  const crisp = fit.magnified && (options.pixelArt ?? true)
  ctx.imageSmoothingEnabled = !crisp
  ctx.imageSmoothingQuality = 'high'
  ctx.globalAlpha = options.opacity ?? 1
  ctx.translate(dx + (options.flipX ? fit.width : 0), dy + (options.flipY ? fit.height : 0))
  ctx.scale(options.flipX ? -1 : 1, options.flipY ? -1 : 1)
  const tint = options.tint && options.tint.toLowerCase() !== '#ffffff' && options.tint.toLowerCase() !== '#fff' ? options.tint : null
  if (tint) {
    scratch ??= new OffscreenCanvas(1, 1)
    scratch.width = fit.width
    scratch.height = fit.height
    const s = scratch.getContext('2d')!
    s.imageSmoothingEnabled = !crisp
    s.clearRect(0, 0, fit.width, fit.height)
    s.globalCompositeOperation = 'source-over'
    s.drawImage(image, src.x, src.y, src.width, src.height, 0, 0, fit.width, fit.height)
    s.globalCompositeOperation = 'multiply'
    s.fillStyle = tint
    s.fillRect(0, 0, fit.width, fit.height)
    s.globalCompositeOperation = 'destination-in'
    s.drawImage(image, src.x, src.y, src.width, src.height, 0, 0, fit.width, fit.height)
    ctx.drawImage(scratch, 0, 0)
  } else {
    ctx.drawImage(image, src.x, src.y, src.width, src.height, 0, 0, fit.width, fit.height)
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  return { x: dx / dpr, y: dy / dpr, width: fit.width / dpr, height: fit.height / dpr }
}

/** A frame drawn into a box of fixed CSS size. */
export const FrameView = memo(function FrameView({
  image,
  rect,
  width,
  height,
  className,
  style,
  checker,
  ...options
}: {
  image: ImageBitmap | null
  rect: Rect | null
  width: number
  height: number
  className?: string
  style?: CSSProperties
  /** Draw the transparency checkerboard behind the frame. */
  checker?: boolean
} & DrawOptions) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { pixelArt, flipX, flipY, tint, opacity, maxUpscale } = options
  useLayoutEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    if (!image) {
      canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
      return
    }
    drawFrame(canvas, image, rect, width, height, { pixelArt, flipX, flipY, tint, opacity, maxUpscale })
  }, [image, rect?.x, rect?.y, rect?.width, rect?.height, width, height, pixelArt, flipX, flipY, tint, opacity, maxUpscale]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <canvas
      ref={ref}
      aria-hidden
      style={{ width, height, ...style }}
      className={cn('block shrink-0', checker && 'sprite-checker sprite-checker-sm', className)}
    />
  )
})

/**
 * Position in an animation playing in real time: returns the index into
 * `length` frames. `fps` frames per second; loops or stops on the last one.
 * Restarts when `resetKey` changes.
 */
export function useAnimationClock(length: number, fps: number, playing: boolean, loop: boolean, resetKey?: unknown): [number, (index: number) => void] {
  const [index, setIndex] = useState(0)
  const start = useRef<{ time: number; from: number }>({ time: 0, from: 0 })
  const indexRef = useRef(0)
  indexRef.current = index

  useEffect(() => {
    setIndex(0)
    start.current = { time: performance.now(), from: 0 }
  }, [resetKey])

  useEffect(() => {
    if (!playing || length <= 1 || !(fps > 0)) return
    start.current = { time: performance.now(), from: indexRef.current >= length - 1 && !loop ? 0 : indexRef.current }
    let raf = 0
    const tick = (now: number) => {
      const steps = Math.floor(((now - start.current.time) / 1000) * fps)
      const raw = start.current.from + steps
      const next = loop ? raw % length : Math.min(length - 1, raw)
      if (next !== indexRef.current) setIndex(next)
      if (loop || raw < length - 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, length, fps, loop])

  const safe = length > 0 ? Math.min(index, length - 1) : 0
  return [safe, setIndex]
}
