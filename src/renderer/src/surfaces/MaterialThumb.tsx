/**
 * A material file's picture in Assets: a lit ball drawn by the engine
 * (material-preview.ts), redrawn when the file or its images change.
 * Until it is drawn the tile shows the material icon.
 */
import { memo, useEffect, useState } from 'react'
import { Palette } from 'lucide-react'
import { cn } from '@/lib/cn'
import { bridge } from '@/lib/bridge'
import { renderMaterialPreview } from './material-preview'
import { isMaterialPath, isTextureImagePath } from '@shared/material'

const cache = new Map<string, string>()
const versions = new Map<string, number>()
let watching = false

function watch(): void {
  if (watching || typeof window === 'undefined' || !window.bridge) return
  watching = true
  // Any project file can be a material's image: drop every picture that may show it.
  bridge.on('project:fileChanged', (event) => {
    const image = isTextureImagePath(event.path) && !event.path.endsWith('.paint.png')
    if (!image && !isMaterialPath(event.path)) return
    for (const key of [...cache.keys()]) if (image || key.startsWith(`${event.path}|`)) cache.delete(key)
    versions.set(event.path, (versions.get(event.path) ?? 0) + 1)
  })
}

export const MaterialThumb = memo(function MaterialThumb({ path, box, className }: { path: string; box: number; className?: string }) {
  watch()
  const size = box <= 24 ? 32 : 128
  const key = `${path}|${size}|${versions.get(path) ?? 0}`
  const [url, setUrl] = useState<string | null>(() => cache.get(key) ?? null)
  useEffect(() => {
    const hit = cache.get(key)
    if (hit) {
      setUrl(hit)
      return
    }
    let live = true
    void renderMaterialPreview(path, { view: 'sphere', width: size, height: size }).then((r) => {
      if (!r) return
      cache.set(key, r.url)
      if (live) setUrl(r.url)
    })
    return () => {
      live = false
    }
  }, [key, path, size])
  if (!url) {
    return (
      <span className={cn('flex shrink-0 items-center justify-center', className)} style={{ width: box, height: box }}>
        <Palette size={box <= 24 ? 14 : 20} strokeWidth={1.5} aria-hidden className="text-fg-subtle" />
      </span>
    )
  }
  return <img src={url} alt="" draggable={false} className={cn('shrink-0 object-cover', className)} style={{ width: box, height: box }} />
})
