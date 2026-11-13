/**
 * Large animation preview of the sheet editor: plays at the real frame
 * rate, frames are lined up on their anchor (as the game draws them), with
 * play / pause, stepping, onion skin and a choice of background.
 */
import { useLayoutEffect, useRef, useState } from 'react'
import { Ghost, Pause, Play, StepBack, StepForward } from 'lucide-react'
import type { FrameRect } from '@shared/sprite'
import { IconButton, SegmentedControl } from '@/components/ui'
import { cn } from '@/lib/cn'
import { useAnimationClock } from '../FrameView'

type Backdrop = 'checker' | 'dark' | 'light'

const BACKDROPS: Record<Exclude<Backdrop, 'checker'>, string> = { dark: '#0c0d10', light: '#d9dce3' }

export function AnimationPreview({
  image,
  frames,
  sequence,
  fps,
  loop,
  pixelArt,
  title,
  height = 196,
}: {
  image: ImageBitmap
  frames: readonly FrameRect[]
  /** Frame indices to play; a single frame shows still. */
  sequence: readonly number[]
  fps: number
  loop: boolean
  pixelArt: boolean
  title: string
  height?: number
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [onion, setOnion] = useState(false)
  const [backdrop, setBackdrop] = useState<Backdrop>('checker')
  const valid = sequence.filter((i) => frames[i])
  const [step, setStep] = useAnimationClock(valid.length, fps, playing, loop, valid.join(','))

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    setWidth(el.clientWidth)
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !width) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (!valid.length) return
    // Extents of all frames around their anchors, so the motion is judged against a fixed point.
    let left = 0
    let right = 0
    let top = 0
    let bottom = 0
    for (const i of valid) {
      const f = frames[i]!
      left = Math.min(left, -f.pivot[0] * f.width)
      right = Math.max(right, (1 - f.pivot[0]) * f.width)
      top = Math.min(top, -(1 - f.pivot[1]) * f.height)
      bottom = Math.max(bottom, f.pivot[1] * f.height)
    }
    const pad = 12 * dpr
    const boxW = canvas.width - pad * 2
    const boxH = canvas.height - pad * 2
    let scale = Math.min(boxW / (right - left), boxH / (bottom - top))
    if (scale > 1 && pixelArt) scale = Math.floor(scale)
    scale = Math.min(scale, 24 * dpr)
    const ax = Math.round(pad + (boxW - (right - left) * scale) / 2 - left * scale)
    const ay = Math.round(pad + (boxH - (bottom - top) * scale) / 2 - top * scale)
    ctx.imageSmoothingEnabled = !(pixelArt && scale >= 1)
    ctx.imageSmoothingQuality = 'high'
    const draw = (index: number, alpha: number) => {
      const f = frames[index]
      if (!f) return
      ctx.globalAlpha = alpha
      const x = Math.round(ax - f.pivot[0] * f.width * scale)
      const y = Math.round(ay - (1 - f.pivot[1]) * f.height * scale)
      ctx.drawImage(image, f.x, f.y, f.width, f.height, x, y, Math.round(f.width * scale), Math.round(f.height * scale))
    }
    if (onion && valid.length > 1) {
      const prev = valid[(step - 1 + valid.length) % valid.length]!
      if (loop || step > 0) draw(prev, 0.3)
    }
    draw(valid[step]!, 1)
    ctx.globalAlpha = 1
    // Anchor point.
    ctx.strokeStyle = 'rgba(242,180,65,0.7)'
    ctx.lineWidth = dpr
    ctx.beginPath()
    ctx.moveTo(ax - 5 * dpr, ay + 0.5)
    ctx.lineTo(ax + 5 * dpr, ay + 0.5)
    ctx.moveTo(ax + 0.5, ay - 5 * dpr)
    ctx.lineTo(ax + 0.5, ay + 5 * dpr)
    ctx.stroke()
  })

  const many = valid.length > 1
  const go = (delta: number) => {
    setPlaying(false)
    setStep(((step + delta) % valid.length + valid.length) % valid.length)
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div
        ref={wrapRef}
        className={cn('relative overflow-hidden rounded-md border border-line', backdrop === 'checker' && 'sprite-checker')}
        style={{ height, background: backdrop === 'checker' ? undefined : BACKDROPS[backdrop] }}
      >
        <canvas ref={canvasRef} aria-label={`Preview of ${title}`} role="img" style={{ width, height }} className="block" />
        <span className="pointer-events-none absolute top-1.5 left-1.5 max-w-[70%] truncate rounded-sm bg-black/55 px-1.5 text-2xs leading-4 text-fg-muted">
          {title}
        </span>
        {many ? (
          <span className="pointer-events-none absolute top-1.5 right-1.5 rounded-sm bg-black/55 px-1.5 text-2xs leading-4 text-fg-muted tabular">
            {step + 1} / {valid.length} · {fps} fps
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-0.5">
        <IconButton label="Previous frame" icon={StepBack} disabled={!many} onClick={() => go(-1)} />
        <IconButton label={playing ? 'Pause' : 'Play'} icon={playing ? Pause : Play} disabled={!many} onClick={() => setPlaying((p) => !p)} />
        <IconButton label="Next frame" icon={StepForward} disabled={!many} onClick={() => go(1)} />
        <IconButton label="Onion skin: show the previous frame faintly" icon={Ghost} pressed={onion} disabled={!many} onClick={() => setOnion((o) => !o)} />
        <span className="flex-1" />
        <SegmentedControl<Backdrop>
          value={backdrop}
          onValueChange={setBackdrop}
          aria-label="Preview background"
          options={[
            { value: 'checker', label: 'Clear', tooltip: 'Checkerboard shows transparent areas' },
            { value: 'dark', label: 'Dark', tooltip: 'Dark background' },
            { value: 'light', label: 'Light', tooltip: 'Light background' },
          ]}
        />
      </div>
    </div>
  )
}
