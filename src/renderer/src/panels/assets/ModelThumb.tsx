/**
 * Rendered picture of a 3D model (Assets tiles and rows, pickers, the info
 * bar). Pictures are made in the background, one at a time (see
 * model-thumbs); until then the tile shows the 3D model icon.
 */
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Box, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/cn'
import { useModelAsset } from '@/lib/model-assets'
import { cachedModelThumb, cancelModelThumb, requestModelThumb, thumbFile, thumbPath } from './model-thumbs'

/** Render sizes in device pixels (few sizes, so tiles and pickers share pictures). */
function renderSize(box: number): number {
  const px = box * Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)
  return [32, 64, 96, 128, 192, 256].find((s) => s >= px) ?? 256
}

/** `part`: only that part of the file (`model.part`). */
export const ModelThumb = memo(function ModelThumb({ path: file, part, box, className, icon = true }: { path: string; part?: string; box: number; className?: string; icon?: boolean }) {
  const path = thumbPath(file, part)
  const { state, version } = useModelAsset(thumbFile(path))
  const size = renderSize(box)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [bitmap, setBitmap] = useState<ImageBitmap | null | undefined>(() => cachedModelThumb(path, version, size))

  useEffect(() => {
    if (state === 'loading' || state === 'empty') return
    const cached = cachedModelThumb(path, version, size)
    if (cached !== undefined) {
      setBitmap(cached)
      return
    }
    let live = true
    void requestModelThumb(path, version, size).then((b) => live && setBitmap(b))
    return () => {
      live = false
      cancelModelThumb(path, version, size)
    }
  }, [path, version, size, state])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !bitmap) return
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0)
  }, [bitmap])

  const broken = state === 'error' || bitmap === null
  return (
    <span className={cn('relative flex shrink-0 items-center justify-center overflow-hidden rounded-sm', className)} style={{ width: box, height: box }}>
      {bitmap ? (
        <canvas ref={canvasRef} aria-hidden style={{ width: box, height: box }} className="block" />
      ) : icon ? (
        broken ? (
          <TriangleAlert size={Math.min(18, box * 0.45)} strokeWidth={1.75} aria-hidden className="text-warning" />
        ) : (
          <Box size={Math.min(20, box * 0.5)} strokeWidth={1.5} aria-hidden className={cn('text-warning', state === 'loading' && 'opacity-50')} />
        )
      ) : null}
    </span>
  )
})
