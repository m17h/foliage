/**
 * Slim strip under the file browser for the selected 3D model: picture,
 * triangles, bones and animations, file size, why it can't be shown when it
 * can't, and the next step: add it to the world.
 */
import { Cuboid, Library, Sparkles } from 'lucide-react'
import type { FileNode } from '@shared/project'
import { gltfSummary } from '@runtime/render/models'
import { Button, IconButton } from '@/components/ui'
import { useModelAsset } from '@/lib/model-assets'
import { useSceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { formatSize } from './file-types'
import { ModelThumb } from './ModelThumb'
import { openBakeScreen } from '../bake/session'
import { useMotionBrowser } from '../motion/motion-store'

export function ModelInfoBar({ node }: { node: FileNode }) {
  const { asset, state } = useModelAsset(node.path)
  const hasScene = useSceneStore((s) => s.doc !== null)
  const info = asset?.info ?? null
  const parts: string[] = []
  if (state === 'loading') parts.push('Loading…')
  else if (state === 'error') parts.push('Can’t be shown')
  else if (info) parts.push(gltfSummary(info))
  parts.push(formatSize(node.size))
  const add = () => void getViewportHandle()?.placeAssets([node.path])
  const rigged = asset?.data?.skinned ?? false
  const animate = () => useMotionBrowser.getState().show({ ids: [], model: node.path })
  return (
    <div className="@container/info flex h-9 shrink-0 items-center gap-2 border-t border-line px-2" aria-label="Selected file">
      <ModelThumb path={node.path} box={24} />
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="max-w-[50%] shrink-0 truncate text-sm text-fg" title={node.path}>
          {node.name}
        </span>
        <span className="min-w-0 truncate text-xs text-fg-subtle tabular" title={state === 'error' ? (asset?.error ?? undefined) : undefined}>
          3D model · {parts.join(' · ')}
        </span>
      </div>
      <span className="hidden @min-[620px]/info:contents">
        {rigged ? (
          <Button size="sm" variant="ghost" icon={Library} onClick={animate}>
            Animations…
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" icon={Sparkles} disabled={state === 'error'} onClick={() => void openBakeScreen({ modelPath: node.path })}>
          Pixel art…
        </Button>
        <Button size="sm" variant="ghost" icon={Cuboid} disabled={!hasScene || state === 'error'} onClick={add}>
          Add to the world
        </Button>
      </span>
      <span className="contents @min-[620px]/info:hidden">
        {rigged ? <IconButton label="Add animations…" icon={Library} onClick={animate} /> : null}
        <IconButton label="Turn into pixel art…" icon={Sparkles} disabled={state === 'error'} onClick={() => void openBakeScreen({ modelPath: node.path })} />
        <IconButton label="Add to the world" icon={Cuboid} disabled={!hasScene || state === 'error'} onClick={add} />
      </span>
    </div>
  )
}
