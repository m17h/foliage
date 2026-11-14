/**
 * The large live preview of the pixel-art screen: the chosen animation
 * playing as pixels, enlarged by a whole number (crisp) with the real size
 * (1x and 2x) in a corner, on a background of the user's choice. With
 * "Light" on, a light that follows the pointer shades the frame through its
 * normal map, as lit sprites look in the game. In touch-up mode the frame
 * holds still and clicks paint pixels (right click or the eraser erases).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { cn } from '@/lib/cn'

export type PreviewBackground = 'checker' | 'dark' | 'light' | 'grass' | 'sky'

export const BACKGROUNDS: { value: PreviewBackground; label: string; color: string }[] = [
  { value: 'checker', label: 'Checkerboard', color: '#2a2d34' },
  { value: 'dark', label: 'Dark', color: '#181a20' },
  { value: 'light', label: 'Light', color: '#d9dde6' },
  { value: 'grass', label: 'Grass', color: '#5f9e4c' },
  { value: 'sky', label: 'Sky', color: '#7cb6e8' },
]

export interface PreviewFrames {
  width: number
  height: number
  /** RGBA per drawing. */
  rgba: readonly Uint8Array[]
  /** Normal map per drawing (RGBA). */
  normals: readonly Uint8Array[]
  /** Base frames per drawing and base rate. */
  repeats: readonly number[]
  fps: number
  loop: boolean
  /** Pivot (feet) pixel corner. */
  pivot: [number, number]
}

export interface PreviewProps {
  frames: PreviewFrames | null
  background: PreviewBackground
  light: boolean
  playing: boolean
  /** Shown drawing when not playing (touch-up, frame strip clicks). */
  drawing: number
  onDrawing?: (index: number) => void
  paint?: { color: string | null; onPaint(x: number, y: number, color: string | null): void } | null
  className?: string
}

export function Preview({ frames, background, light, playing, drawing, onDrawing, paint, className }: PreviewProps) {
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [pointer, setPointer] = useState<[number, number] | null>(null)
  const [tick, setTick] = useState(0)
  const painting = useRef<null | 'paint' | 'erase'>(null)

  useEffect(() => {
    const el = host.current
    if (!el) return
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    setSize({ width: el.clientWidth, height: el.clientHeight })
    return () => observer.disconnect()
  }, [])

  // Timeline of drawings at the base rate (holds repeat).
  const timeline = useMemo(() => {
    if (!frames) return [0]
    const out: number[] = []
    frames.repeats.forEach((r, i) => {
      for (let k = 0; k < Math.max(1, r); k++) out.push(i)
    })
    return out.length ? out : [0]
  }, [frames])

  useEffect(() => {
    if (!playing || !frames) return
    let raf = 0
    const start = performance.now()
    const step = () => {
      const t = (performance.now() - start) / 1000
      let k = Math.floor(t * frames.fps)
      // One-shots hold their last drawing for a moment, then play again.
      const total = timeline.length + (frames.loop ? 0 : Math.round(frames.fps * 0.8))
      k = k % total
      setTick(Math.min(k, timeline.length - 1))
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [playing, frames, timeline])

  const shown = frames ? (playing ? (timeline[tick] ?? 0) : Math.min(drawing, frames.rgba.length - 1)) : 0
  useEffect(() => {
    if (playing && onDrawing) onDrawing(shown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, playing])

  const zoom = frames ? Math.max(1, Math.floor(Math.min((size.width - 24) / frames.width, (size.height - 24) / frames.height))) : 1
  const ox = frames ? Math.floor((size.width - frames.width * zoom) / 2) : 0
  const oy = frames ? Math.floor((size.height - frames.height * zoom) / 2) : 0

  // Draw.
  useEffect(() => {
    const c = canvas.current
    if (!c || !size.width) return
    const dpr = 1
    c.width = size.width * dpr
    c.height = size.height * dpr
    const g = c.getContext('2d')!
    g.imageSmoothingEnabled = false
    const bg = BACKGROUNDS.find((b) => b.value === background)!
    g.fillStyle = bg.color
    g.fillRect(0, 0, c.width, c.height)
    if (background === 'checker') {
      g.fillStyle = '#32363e'
      const cell = 16
      for (let y = 0; y < c.height; y += cell) for (let x = (y / cell) % 2 ? cell : 0; x < c.width; x += cell * 2) g.fillRect(x, y, cell, cell)
    }
    if (!frames || !frames.rgba.length) return
    const rgba = frames.rgba[shown]!
    const normal = frames.normals[shown]
    const data = new Uint8ClampedArray(rgba)
    if (light && normal) {
      // Pointer position in sprite pixels, relative to the sprite's middle (x right, y up).
      const [px, py] = pointer ?? [ox + frames.width * zoom * 0.2, oy + frames.height * zoom * 0.15]
      const lx = (px - (ox + (frames.width * zoom) / 2)) / zoom
      const ly = -(py - (oy + (frames.height * zoom) / 2)) / zoom
      const lz = frames.height * 0.8
      const len = Math.hypot(lx, ly, lz) || 1
      const L = [lx / len, ly / len, lz / len]
      for (let i = 0; i < data.length; i += 4) {
        if (!data[i + 3]) continue
        const nx = normal[i]! / 127.5 - 1
        const ny = normal[i + 1]! / 127.5 - 1
        const nz = normal[i + 2]! / 127.5 - 1
        const d = Math.max(0, nx * L[0]! + ny * L[1]! + nz * L[2]!)
        // A relight of art that is already shaded: gentle, never darker than three quarters.
        const k = 0.74 + 0.5 * d
        data[i] = Math.min(255, data[i]! * k)
        data[i + 1] = Math.min(255, data[i + 1]! * k)
        data[i + 2] = Math.min(255, data[i + 2]! * k * 0.97)
      }
    }
    const sprite = new OffscreenCanvas(frames.width, frames.height)
    sprite.getContext('2d')!.putImageData(new ImageData(data, frames.width, frames.height), 0, 0)
    // Ground line under the feet.
    g.fillStyle = 'rgba(255,255,255,0.08)'
    g.fillRect(ox - 8, oy + frames.pivot[1] * zoom, frames.width * zoom + 16, 1)
    g.drawImage(sprite, ox, oy, frames.width * zoom, frames.height * zoom)
    if (paint) {
      // Pixel grid while touching up.
      g.strokeStyle = 'rgba(255,255,255,0.07)'
      g.lineWidth = 1
      g.beginPath()
      for (let x = 0; x <= frames.width; x++) {
        g.moveTo(ox + x * zoom + 0.5, oy)
        g.lineTo(ox + x * zoom + 0.5, oy + frames.height * zoom)
      }
      for (let y = 0; y <= frames.height; y++) {
        g.moveTo(ox, oy + y * zoom + 0.5)
        g.lineTo(ox + frames.width * zoom, oy + y * zoom + 0.5)
      }
      g.stroke()
    }
    // Real size: 1x and 2x in the bottom-left corner.
    const pad = 10
    const y1 = c.height - pad - frames.height * 2
    g.fillStyle = 'rgba(0,0,0,0.22)'
    g.fillRect(pad - 4, y1 - 4, frames.width * 3 + 16, frames.height * 2 + 8)
    g.drawImage(sprite, pad, y1 + frames.height, frames.width, frames.height)
    g.drawImage(sprite, pad + frames.width + 6, y1, frames.width * 2, frames.height * 2)
  }, [frames, shown, size, background, light, pointer, zoom, ox, oy, paint])

  const toPixel = (event: ReactPointerEvent): [number, number] | null => {
    if (!frames) return null
    const rect = canvas.current!.getBoundingClientRect()
    const x = Math.floor((event.clientX - rect.left - ox) / zoom)
    const y = Math.floor((event.clientY - rect.top - oy) / zoom)
    return x >= 0 && y >= 0 && x < frames.width && y < frames.height ? [x, y] : null
  }
  const paintAt = (event: ReactPointerEvent) => {
    if (!paint || !painting.current) return
    const p = toPixel(event)
    if (p) paint.onPaint(p[0], p[1], painting.current === 'erase' ? null : paint.color)
  }

  return (
    <div ref={host} className={cn('relative min-h-0 min-w-0 overflow-hidden', className)}>
      <canvas
        ref={canvas}
        className={cn('absolute inset-0 block', paint ? 'cursor-crosshair' : light ? 'cursor-none' : '')}
        aria-label="Pixel art preview"
        role="img"
        onPointerMove={(event) => {
          const rect = canvas.current!.getBoundingClientRect()
          if (light) setPointer([event.clientX - rect.left, event.clientY - rect.top])
          paintAt(event)
        }}
        onPointerDown={(event) => {
          if (!paint) return
          event.currentTarget.setPointerCapture(event.pointerId)
          painting.current = event.button === 2 || !paint.color ? 'erase' : 'paint'
          paintAt(event)
        }}
        onPointerUp={() => (painting.current = null)}
        onContextMenu={(event) => paint && event.preventDefault()}
      />
      {light && pointer && !paint ? (
        <div aria-hidden className="pointer-events-none absolute size-3 -translate-1/2 rounded-full bg-[#ffe9a8] shadow-[0_0_12px_4px_rgba(255,220,140,0.6)]" style={{ left: pointer[0], top: pointer[1] }} />
      ) : null}
    </div>
  )
}
