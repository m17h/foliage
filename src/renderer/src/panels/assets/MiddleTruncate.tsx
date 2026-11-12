/**
 * Single-line text truncated in the middle ("very_long_te…ture.png") so the
 * end of file names (and their extension) stays readable. Uses canvas text
 * measurement against the caller-provided width (rows and tiles have uniform
 * widths, so no per-item observers are needed).
 */
import { memo, useMemo } from 'react'
import { cn } from '@/lib/cn'

let canvas: HTMLCanvasElement | null = null
let fontFamily: string | null = null
const cache = new Map<string, number>()

export function measureText(text: string, fontSize: number, weight = 400): number {
  fontFamily ??= getComputedStyle(document.body).fontFamily || 'system-ui'
  const font = `${weight} ${fontSize}px ${fontFamily}`
  const key = `${font}|${text}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  canvas ??= document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return text.length * fontSize * 0.55
  ctx.font = font
  const width = ctx.measureText(text).width
  if (cache.size > 20000) cache.clear()
  cache.set(key, width)
  return width
}

export function middleTruncate(text: string, maxWidth: number, fontSize: number, weight = 400): string {
  if (maxWidth <= 0 || measureText(text, fontSize, weight) <= maxWidth) return text
  const dot = text.lastIndexOf('.')
  // Keep at least the extension plus a few characters at the end.
  const minTail = dot > 0 ? Math.min(text.length - dot + 3, 12) : 4
  let lo = 1
  let hi = text.length - 1
  let best = '…'
  while (lo <= hi) {
    const keep = (lo + hi) >> 1
    const tail = Math.min(Math.max(minTail, Math.floor(keep * 0.45)), keep)
    const head = keep - tail
    const candidate = `${text.slice(0, head)}…${text.slice(text.length - tail)}`
    if (measureText(candidate, fontSize, weight) <= maxWidth) {
      best = candidate
      lo = keep + 1
    } else {
      hi = keep - 1
    }
  }
  return best
}

export const MiddleTruncate = memo(function MiddleTruncate({
  text,
  width,
  fontSize,
  weight = 400,
  className,
}: {
  text: string
  /** Available width in CSS pixels. */
  width: number
  fontSize: number
  weight?: number
  className?: string
}) {
  const shown = useMemo(() => middleTruncate(text, width, fontSize, weight), [text, width, fontSize, weight])
  return <span className={cn('block overflow-hidden whitespace-nowrap', className)}>{shown}</span>
})
