/**
 * The waveform of a sound: what has been heard in the accent color, the rest quiet. Give `onSeek`
 * to make it a place to click or drag to; sections of a song are drawn under it.
 */
import { useEffect, useRef } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { cn } from '@/lib/cn'
import { lengthText } from './facts'

export interface WaveProps {
  peaks: ArrayLike<number> | null
  seconds: number
  /** Seconds heard now, asked for every frame while `playing`. */
  position?: () => number | null
  playing?: boolean
  onSeek?: (seconds: number) => void
  className?: string
}

export function Wave({ peaks, seconds, position, playing = false, onSeek, className }: WaveProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const slider = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)

  useEffect(() => {
    const c = canvas.current
    if (!c) return
    let frame = 0
    let width = 0
    let height = 0
    let bars: number[] = []
    const measure = (): void => {
      const ratio = window.devicePixelRatio || 1
      width = Math.max(1, Math.round(c.clientWidth * ratio))
      height = Math.max(1, Math.round(c.clientHeight * ratio))
      c.width = width
      c.height = height
      const slices = (peaks?.length ?? 0) / 2
      const count = Math.max(1, Math.floor(width / (3 * ratio)))
      let loudest = 1e-6
      for (let i = 0; i < slices * 2; i++) loudest = Math.max(loudest, Math.abs(peaks![i]!))
      bars = Array.from({ length: count }, (_, i) => {
        const from = Math.floor((i * slices) / count)
        const to = Math.max(from + 1, Math.ceil(((i + 1) * slices) / count))
        let most = 0
        for (let k = from; k < Math.min(to, slices); k++) most = Math.max(most, Math.abs(peaks![k * 2]!), Math.abs(peaks![k * 2 + 1]!))
        return most / loudest
      })
    }
    const draw = (): void => {
      const g = c.getContext('2d')
      if (!g) return
      const style = getComputedStyle(c)
      const heard = playing && seconds > 0 ? Math.min(1, (position?.() ?? 0) / seconds) : 0
      slider.current?.setAttribute('aria-valuenow', String(Math.round(heard * seconds)))
      g.clearRect(0, 0, width, height)
      const step = width / bars.length
      const accent = style.getPropertyValue('--color-accent')
      bars.forEach((bar, i) => {
        const tall = Math.max(step * 0.34, bar * height)
        g.fillStyle = (i + 0.5) / bars.length <= heard ? accent : style.color
        g.beginPath()
        g.roundRect(i * step, (height - tall) / 2, step * 0.66, tall, step * 0.33)
        g.fill()
      })
      if (playing) frame = requestAnimationFrame(draw)
    }
    measure()
    draw()
    const resized = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      measure()
      draw()
    })
    resized.observe(c)
    return () => {
      cancelAnimationFrame(frame)
      resized.disconnect()
    }
  }, [peaks, seconds, position, playing])

  const picture = <canvas ref={canvas} aria-hidden className="block size-full text-fg-faint" />
  if (!onSeek) return <div className={className}>{picture}</div>

  const seekTo = (event: PointerEvent<HTMLDivElement>): void => {
    const box = event.currentTarget.getBoundingClientRect()
    onSeek(Math.min(0.999, Math.max(0, (event.clientX - box.left) / box.width)) * seconds)
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!by) return
    event.preventDefault()
    onSeek(Math.min(seconds * 0.999, Math.max(0, (position?.() ?? 0) + by * Math.max(0.1, seconds / 40))))
  }
  return (
    <div
      ref={slider}
      role="slider"
      tabIndex={0}
      aria-label="Place in the sound"
      aria-valuemin={0}
      aria-valuemax={Math.round(seconds)}
      aria-valuenow={0}
      aria-valuetext={`of ${lengthText(seconds)}`}
      title="Click to hear it from here"
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        dragging.current = true
        seekTo(event)
      }}
      onPointerMove={(event) => dragging.current && seekTo(event)}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
      className={cn('cursor-pointer touch-none rounded-sm', className)}
    >
      {picture}
    </div>
  )
}
