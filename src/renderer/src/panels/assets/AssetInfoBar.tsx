/**
 * Slim strip under the file browser for the selected image or sprite sheet:
 * picture, size in pixels, file size, frames and animations, and the next
 * steps: add it to the world, or open the sprite sheet editor.
 */
import { GalleryThumbnails, ImagePlus } from 'lucide-react'
import type { FileNode } from '@shared/project'
import { isSpriteSheetPath } from '@shared/sprite'
import { Button, IconButton } from '@/components/ui'
import type { IconSource } from '@/components/ui'
import { AssetThumb, useImageSize, useSheetInfo } from '../sprites/AssetThumb'
import { openSpriteEditor } from '../sprites/editor-store'
import { useSceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { formatSize } from './file-types'

/** A labelled button when the bar is wide, an icon with a tooltip when it is narrow. */
function BarAction({ label, icon, disabled, onClick }: { label: string; icon: IconSource; disabled?: boolean; onClick: () => void }) {
  return (
    <>
      <span className="hidden @min-[620px]/info:contents">
        <Button size="sm" variant="ghost" icon={icon} disabled={disabled} onClick={onClick}>
          {label}
        </Button>
      </span>
      <span className="contents @min-[620px]/info:hidden">
        <IconButton label={label} icon={icon} disabled={disabled} onClick={onClick} />
      </span>
    </>
  )
}

export function AssetInfoBar({ node }: { node: FileNode }) {
  const sheet = isSpriteSheetPath(node.path)
  const info = useSheetInfo(sheet ? node.path : null)
  const size = useImageSize(sheet ? null : node.path)
  const hasScene = useSceneStore((s) => s.doc !== null)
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
    <div className="@container/info flex h-9 shrink-0 items-center gap-2 border-t border-line px-2" aria-label="Selected file">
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
      <BarAction label="Add to the world" icon={ImagePlus} disabled={!hasScene} onClick={() => void getViewportHandle()?.placeAssets([node.path])} />
      <BarAction label="Edit frames and animations…" icon={GalleryThumbnails} onClick={() => openSpriteEditor(node.path)} />
    </div>
  )
}
