/**
 * Rendered picture of a splat file (Assets, the Splat section's file
 * picker). Made in the background one at a time (splat-thumbs.ts); until then
 * a quiet splat icon.
 */
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Sparkle } from 'lucide-react'
import { cn } from '@/lib/cn'
import { cachedSplatThumb, cancelSplatThumb, requestSplatThumb } from './splat-thumbs'

function renderSize(box: number): number {
  const px = box * Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)
  return [32, 64, 128, 256].find((s) => s >= px) ?? 256
}

export const SplatThumb = memo(function SplatThumb({ file, box = 32, version = 0, className }: { file: string; box?: number; version?: number | string; className?: string }) {
  const size = renderSize(box)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [bitmap, setBitmap] = useState<ImageBitmap | null | undefined>(() => (file ? cachedSplatThumb(file, version, size) : null))

  useEffect(() => {
    if (!file) return
    const cached = cachedSplatThumb(file, version, size)
    if (cached !== undefined) {
      setBitmap(cached)
      return
    }
    let live = true
    void requestSplatThumb(file, version, size).then((b) => live && setBitmap(b))
    return () => {
      live = false
      cancelSplatThumb(file, version, size)
    }
  }, [file, version, size])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !bitmap) return
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
  }, [bitmap])

  return (
    <span aria-hidden className={cn('relative flex shrink-0 items-center justify-center overflow-hidden rounded-sm bg-raised', className)}>
      {bitmap ? <canvas ref={canvasRef} className="size-full object-contain" /> : <Sparkle size={Math.max(10, Math.min(24, box / 2))} strokeWidth={1.75} className="text-fg-subtle" />}
    </span>
  )
})
