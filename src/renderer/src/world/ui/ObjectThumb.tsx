/** Picture of a reusable object (or kit piece); the Boxes icon until it is drawn. */
import { memo, useEffect, useState } from 'react'
import { Boxes } from 'lucide-react'
import { cn } from '@/lib/cn'
import { isKitPath } from '@shared/objects/kit'
import { parseKitObjectPath, type KitRef } from '@shared/kit2d/catalog'
import { KitThumb } from '@/kit2d/KitPicker'
import { useObjectLibrary } from '../library'
import { cachedObjectThumb, requestObjectThumb } from '../object-thumbs'

function renderSize(box: number): number {
  const px = box * Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)
  return [32, 64, 96, 128, 192, 256].find((s) => s >= px) ?? 256
}

export const ObjectThumb = memo(function ObjectThumb({ path, box, className }: { path: string; box: number; className?: string }) {
  const kit = kitRefOfObject(path)
  if (kit) return <KitThumb kitRef={kit} box={box} className={cn('rounded-sm', className)} />
  return <ModelObjectThumb path={path} box={box} className={className} />
})

/** A 2D kit object, virtual ("2D kit/rich/top/oak.object.json") or copied into the project (assets/objects/kit2d/rich-top/oak.object.json). */
function kitRefOfObject(path: string): KitRef | null {
  const direct = parseKitObjectPath(path)
  if (direct) return direct
  const m = path.match(/^assets\/objects\/kit2d\/(classic|rich)-(top|side)\/([a-z0-9-]+)\.object\.json$/)
  return m ? parseKitObjectPath(`2D kit/${m[1]}/${m[2]}/${m[3]}.object.json`) : null
}

const ModelObjectThumb = memo(function ModelObjectThumb({ path, box, className }: { path: string; box: number; className?: string }) {
  // Redraw when the object file changes (and once it is read: 0 before).
  const version = useObjectLibrary((s) => (isKitPath(path) ? 1 : s.docs[path] ? 1 + (s.fileVersions[path] ?? 0) : 0))
  const size = renderSize(box)
  const [url, setUrl] = useState<string | null | undefined>(() => cachedObjectThumb(path, version, size))
  useEffect(() => {
    if (!version) return
    const cached = cachedObjectThumb(path, version, size)
    if (cached !== undefined) {
      setUrl(cached)
      return
    }
    let live = true
    // A short delay batches library changes that come in a burst (a project opening).
    const timer = setTimeout(() => void requestObjectThumb(path, version, size).then((u) => live && setUrl(u)), 120)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [path, version, size])
  return (
    <span className={cn('relative flex shrink-0 items-center justify-center overflow-hidden rounded-sm', className)} style={{ width: box, height: box }}>
      {url ? <img src={url} alt="" draggable={false} style={{ width: box, height: box }} className="block" /> : <Boxes size={Math.min(20, box * 0.5)} strokeWidth={1.5} aria-hidden className="text-info opacity-70" />}
    </span>
  )
})
