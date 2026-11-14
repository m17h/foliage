/** A part's image, small and crisp, for lists. */
import { useEffect, useRef } from 'react'
import type { RigPart, RigSource } from '@shared/rig/format'
import { imageCanvas } from '../stage/draw'
import type { Session } from '../session'

export function PartThumb({ s, part, source, size = 16 }: { s: Pick<Session, 'lookup'>; part?: RigPart; source?: RigSource; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const src = source ?? part?.image ?? ''
  const image = src ? s.lookup(src) : null
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(size * dpr)
    canvas.height = Math.round(size * dpr)
    const ctx = canvas.getContext('2d')!
    ctx.imageSmoothingEnabled = false
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (!image) return
    const fit = Math.min(canvas.width / image.width, canvas.height / image.height)
    const scale = fit >= 1 ? Math.floor(fit) : fit
    const w = image.width * scale
    const h = image.height * scale
    ctx.drawImage(imageCanvas(image), Math.round((canvas.width - w) / 2), Math.round((canvas.height - h) / 2), w, h)
  }, [image, size])
  return (
    <span className="flex shrink-0 items-center justify-center rounded-sm bg-raised" style={{ width: size + 2, height: size + 2 }}>
      {image ? <canvas ref={ref} aria-hidden style={{ width: size, height: size }} /> : <span aria-hidden className="size-1.5 rounded-full border border-fg-faint" />}
    </span>
  )
}
