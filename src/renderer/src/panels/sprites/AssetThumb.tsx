/**
 * Picture thumbnails of project images and sprite sheets (asset tiles,
 * pickers). Decoding happens off the main thread at thumbnail size; small
 * pixel art is enlarged crisply; transparency sits on a checkerboard.
 * A sprite sheet shows its image with a small frame-count badge.
 */
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ImageOff } from 'lucide-react'
import { isSpriteSheetPath, sheetFrames } from '@shared/sprite'
import { isRigPath } from '@shared/rig/format'
import { rigThumbnail } from '@/lib/rig-source'
import { cn } from '@/lib/cn'
import { drawFrame } from './FrameView'
import { HEADER_BYTES, readImageSize } from './image-header'
import { projectFileUrl } from '@/lib/project-files'
import { cachedThumbnail, fileVersion, loadThumbnail, readSheet, useFileVersion } from './sprite-assets'
import type { Thumbnail } from './sprite-assets'
import { resolveFrom } from './sheet-model'
import type { Rect } from './sheet-analysis'
import './sprites.css'

export interface SheetInfo {
  imagePath: string
  frameCount: number | null
  animationCount: number
  imageWidth: number | null
  imageHeight: number | null
  filter: 'pixel' | 'smooth'
  /** First frame when the sheet has several: thumbnails show it instead of the whole sheet. */
  firstFrame: Rect | null
}

const sheetInfoCache = new Map<string, Promise<SheetInfo | null>>()

async function imageSizeOf(path: string, version: string): Promise<{ width: number; height: number } | null> {
  try {
    const response = await fetch(projectFileUrl(path, version), { cache: 'no-store' })
    if (!response.ok) return null
    const blob = await response.blob()
    return readImageSize(new Uint8Array(await blob.slice(0, HEADER_BYTES).arrayBuffer()))
  } catch {
    return null
  }
}

/** Image, frame and animation counts of a sprite sheet file; null when it cannot be read. */
export function loadSheetInfo(path: string, version: string): Promise<SheetInfo | null> {
  const key = `${path}|${version}`
  let promise = sheetInfoCache.get(key)
  if (!promise) {
    promise = (async () => {
      const read = await readSheet(path)
      if (!read.ok) return null
      const imagePath = resolveFrom(path, read.sheet.image)
      const size = await imageSizeOf(imagePath, fileVersion(imagePath))
      const frames = size ? sheetFrames(read.sheet, size.width, size.height) : []
      const first = frames.length > 1 ? frames[0]! : null
      return {
        imagePath,
        frameCount: size ? frames.length : null,
        animationCount: Object.keys(read.sheet.animations).length,
        imageWidth: size?.width ?? null,
        imageHeight: size?.height ?? null,
        filter: read.sheet.filter,
        firstFrame: first ? { x: first.x, y: first.y, width: first.width, height: first.height } : null,
      }
    })()
    if (sheetInfoCache.size > 500) sheetInfoCache.clear()
    sheetInfoCache.set(key, promise)
  }
  return promise
}

/** Pixel size of an image file (read from its header), undefined while loading, null if unreadable. */
export function useImageSize(path: string | null): { width: number; height: number } | null | undefined {
  const version = useFileVersion(path)
  const [state, setState] = useState<{ key: string; value: { width: number; height: number } | null } | null>(null)
  const key = `${path}|${version}`
  useEffect(() => {
    if (!path) return
    let live = true
    void imageSizeOf(path, version).then((value) => live && setState({ key, value }))
    return () => {
      live = false
    }
  }, [path, version, key])
  if (!path) return null
  return state?.key === key ? state.value : undefined
}

export function useSheetInfo(path: string | null): SheetInfo | null | undefined {
  const version = useFileVersion(path)
  const [info, setInfo] = useState<{ key: string; value: SheetInfo | null } | null>(null)
  const key = `${path}|${version}`
  useEffect(() => {
    if (!path || !isSpriteSheetPath(path)) return
    let live = true
    void loadSheetInfo(path, version).then((value) => live && setInfo({ key, value }))
    return () => {
      live = false
    }
  }, [path, version, key])
  if (!path || !isSpriteSheetPath(path)) return null
  return info?.key === key ? info.value : info ? info.value : undefined
}

/** Thumbnail of one image file in a square box. */
const ImageThumb = memo(function ImageThumb({
  path,
  box,
  pixelArt,
  rect,
  imageSize,
}: {
  path: string
  box: number
  pixelArt?: boolean
  /** Part of the image to show (a sheet's first frame); the image is decoded large enough for it to fill the box. */
  rect?: Rect | null
  imageSize?: { width: number; height: number } | null
}) {
  const version = useFileVersion(path)
  const box0 = box
  box = rect && imageSize ? Math.min(2048, Math.round((box0 * Math.max(imageSize.width, imageSize.height)) / Math.max(1, rect.width, rect.height))) : box0
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [thumb, setThumb] = useState<Thumbnail | null>(() => cachedThumbnail(path, version, box))
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const cached = cachedThumbnail(path, version, box)
    if (cached) {
      setThumb(cached)
      setFailed(false)
      return
    }
    const controller = new AbortController()
    loadThumbnail(path, version, box, controller.signal).then(
      (t) => {
        setThumb(t)
        setFailed(false)
      },
      (err: unknown) => {
        if ((err as Error)?.name !== 'AbortError') setFailed(true)
      },
    )
    return () => controller.abort()
  }, [path, version, box])

  useLayoutEffect(() => {
    if (!thumb || !canvasRef.current) return
    const k = thumb.bitmap.width / thumb.width
    const part = rect ? { x: rect.x * k, y: rect.y * k, width: rect.width * k, height: rect.height * k } : null
    drawFrame(canvasRef.current, thumb.bitmap, part, box0, box0, { pixelArt: pixelArt ?? true })
  }, [thumb, box0, pixelArt, rect?.x, rect?.y, rect?.width, rect?.height]) // eslint-disable-line react-hooks/exhaustive-deps

  if (failed)
    return (
      <span className="flex items-center justify-center text-fg-faint" style={{ width: box0, height: box0 }}>
        <ImageOff size={Math.min(20, box0 * 0.5)} strokeWidth={1.5} aria-hidden />
      </span>
    )
  return <canvas ref={canvasRef} aria-hidden style={{ width: box0, height: box0 }} className={cn('block', !thumb && 'opacity-0')} />
})

/** A layered character at rest, fitted crisply in the box. */
const RigThumb = memo(function RigThumb({ path, box }: { path: string; box: number }) {
  const version = useFileVersion(path)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [state, setState] = useState<{ key: string; bitmap: ImageBitmap | null } | null>(null)
  const key = `${path}|${version}`
  useEffect(() => {
    let live = true
    rigThumbnail(path, version).then(
      (bitmap) => live && setState({ key, bitmap }),
      () => live && setState({ key, bitmap: null }),
    )
    return () => {
      live = false
    }
  }, [path, version, key])
  const bitmap = state?.key === key ? state.bitmap : undefined
  useLayoutEffect(() => {
    if (bitmap && canvasRef.current) drawFrame(canvasRef.current, bitmap, null, box, box, { pixelArt: true })
  }, [bitmap, box])
  if (bitmap === null)
    return (
      <span className="flex items-center justify-center text-fg-faint" style={{ width: box, height: box }}>
        <ImageOff size={Math.min(20, box * 0.5)} strokeWidth={1.5} aria-hidden />
      </span>
    )
  return <canvas ref={canvasRef} aria-hidden style={{ width: box, height: box }} className={cn('block', !bitmap && 'opacity-0')} />
})

/**
 * Thumbnail for an image or sprite sheet path. Sheets with several frames
 * show their first frame; `badge` shows the frame count in the corner.
 */
export const AssetThumb = memo(function AssetThumb({
  path,
  box,
  badge = true,
  className,
  checker = true,
}: {
  path: string
  box: number
  badge?: boolean
  className?: string
  checker?: boolean
}) {
  const sheet = isSpriteSheetPath(path)
  const rig = isRigPath(path)
  const info = useSheetInfo(sheet ? path : null)
  const imagePath = sheet ? (info?.imagePath ?? null) : rig ? null : path
  return (
    <span
      className={cn('relative flex shrink-0 items-center justify-center overflow-hidden rounded-sm', checker && 'sprite-checker sprite-checker-sm', className)}
      style={{ width: box, height: box }}
    >
      {rig ? (
        <RigThumb path={path} box={box} />
      ) : imagePath ? (
        <ImageThumb
          path={imagePath}
          box={box}
          pixelArt={info ? info.filter === 'pixel' || (info.imageWidth ?? 0) <= box : true}
          rect={info?.firstFrame ?? null}
          imageSize={info?.imageWidth && info.imageHeight ? { width: info.imageWidth, height: info.imageHeight } : null}
        />
      ) : sheet && info === null ? (
        <ImageOff size={Math.min(20, box * 0.5)} strokeWidth={1.5} aria-hidden className="text-fg-faint" />
      ) : null}
      {sheet && badge && box >= 32 && info?.frameCount ? (
        <span className="absolute right-0.5 bottom-0.5 rounded-sm bg-black/70 px-1 text-2xs leading-3.5 font-medium text-fg tabular">
          {info.frameCount}
        </span>
      ) : null}
    </span>
  )
})
