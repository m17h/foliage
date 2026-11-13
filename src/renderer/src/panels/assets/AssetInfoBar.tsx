/**
 * Slim strip under the file browser for the selected image or sprite sheet:
 * picture, size in pixels, file size, frames and animations, and a button
 * that opens the sprite sheet editor.
 */
import { GalleryThumbnails } from 'lucide-react'
import type { FileNode } from '@shared/project'
import { isSpriteSheetPath } from '@shared/sprite'
import { Button } from '@/components/ui'
import { AssetThumb, useImageSize, useSheetInfo } from '../sprites/AssetThumb'
import { openSpriteEditor } from '../sprites/editor-store'
import { formatSize } from './file-types'

export function AssetInfoBar({ node }: { node: FileNode }) {
  const sheet = isSpriteSheetPath(node.path)
  const info = useSheetInfo(sheet ? node.path : null)
  const size = useImageSize(sheet ? null : node.path)
  const parts: string[] = []
  if (sheet) {
    if (info === null) parts.push('Can’t be read')
    else if (info) {
      if (info.imageWidth && info.imageHeight) parts.push(`${info.imageWidth} × ${info.imageHeight} px`)
      if (info.frameCount !== null) parts.push(`${info.frameCount} ${info.frameCount === 1 ? 'frame' : 'frames'}`)
      parts.push(info.animationCount ? `${info.animationCount} ${info.animationCount === 1 ? 'animation' : 'animations'}` : 'no animations')
    }
  } else if (size) parts.push(`${size.width} × ${size.height} px`)
  parts.push(formatSize(node.size))

  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-t border-line px-2" aria-label="Selected file">
      <AssetThumb path={node.path} box={24} badge={false} />
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="max-w-[50%] shrink-0 truncate text-sm text-fg" title={node.path}>
          {node.name}
        </span>
        <span className="min-w-0 truncate text-xs text-fg-subtle tabular">
          {sheet ? 'Sprite sheet · ' : 'Image · '}
          {parts.join(' · ')}
        </span>
      </div>
      <Button size="sm" variant="ghost" icon={GalleryThumbnails} onClick={() => openSpriteEditor(node.path)}>
        Edit frames and animations…
      </Button>
    </div>
  )
}
