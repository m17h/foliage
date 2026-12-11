/**
 * Slim strip under the file browser for a selected FBX, OBJ or Collada file:
 * the engine shows glTF, so these become a .glb beside them through Foliage's
 * 3D tools (by themselves once they're ready). Says how that went in plain
 * words, and offers the next step: add the .glb to the world, convert again,
 * or get the 3D tools (one download; the file converts by itself after).
 */
import { useEffect } from 'react'
import { Cuboid, Download, MapPin, Plug, RefreshCw } from 'lucide-react'
import type { FileNode } from '@shared/project'
import { modelFormatLabel } from '@shared/model-convert'
import { Button, ContextMenuItem, ContextMenuSeparator, IconButton } from '@/components/ui'
import type { IconSource } from '@/components/ui'
import { useModelConversion, useModelConversions } from '@/lib/model-conversions'
import { openSettings, useBlenderStatus, useConnectionsStore } from '@/panels/connections/store'
import { canGetBuiltIn, isGettingBuiltIn, progressText } from '@/panels/connections/three-d-tools'
import { useSceneStore } from '@/store/scene'
import { getViewportHandle } from '@/viewport/handle'
import { formatSize } from './file-types'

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

/** Waiting for Foliage's 3D tools: get them (one download), or Settings when there are none to get. */
function useGetTools(): { label: string; icon: typeof Download; busy: boolean; progress: string | null; run(): void } {
  const status = useBlenderStatus()
  const act = useConnectionsStore((s) => s.programBuiltIn)
  const load = useConnectionsStore((s) => s.load)
  useEffect(() => { if (!useConnectionsStore.getState().state) void load() }, [load])
  const b = status?.builtIn
  if (canGetBuiltIn(status) && b) {
    const getting = isGettingBuiltIn(b)
    return { label: b.state === 'failed' ? 'Try the download again' : 'Get Foliage’s 3D tools', icon: Download, busy: getting, progress: getting ? progressText(b) : null, run: () => void act('blender', 'download') }
  }
  return { label: 'Set up Blender…', icon: Plug, busy: false, progress: null, run: () => openSettings('3d-tools') }
}

/** The file's context menu: place its .glb, convert (again), or get the 3D tools. */
export function ConvertModelMenuItems({ path }: { path: string }) {
  const conversion = useModelConversion(path)
  const tools = useGetTools()
  const hasScene = useSceneStore((s) => s.doc !== null)
  const state = conversion?.state ?? 'not-converted'
  const busy = state === 'queued' || state === 'converting'
  return (
    <>
      {state === 'done' && conversion?.glb ? (
        <ContextMenuItem icon={MapPin} disabled={!hasScene} onSelect={() => void getViewportHandle()?.placeAssets([conversion.glb!])}>
          Place in the world
        </ContextMenuItem>
      ) : null}
      {state === 'needs-blender' ? (
        <ContextMenuItem icon={tools.icon} disabled={tools.busy} onSelect={tools.run}>
          {tools.busy ? 'Getting Foliage’s 3D tools…' : tools.label}
        </ContextMenuItem>
      ) : (
        <ContextMenuItem icon={RefreshCw} disabled={busy} onSelect={() => void useModelConversions.getState().convert(path, state === 'done' || state === 'kept')}>
          {busy ? 'Converting to glTF…' : state === 'done' || state === 'kept' || state === 'failed' ? 'Convert to glTF again' : 'Convert to glTF'}
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
    </>
  )
}

export function ConvertModelBar({ node }: { node: FileNode }) {
  const conversion = useModelConversion(node.path)
  const tools = useGetTools()
  const loaded = useModelConversions((s) => s.state !== null)
  const hasScene = useSceneStore((s) => s.doc !== null)
  useEffect(() => {
    if (!loaded) void useModelConversions.getState().load()
  }, [loaded])
  const state = conversion?.state ?? 'not-converted'
  const busy = state === 'queued' || state === 'converting'
  const message = state === 'needs-blender' && tools.progress ? `Getting Foliage’s 3D tools: ${tools.progress}` : conversion?.message || 'Not converted to glTF yet.'
  const notes = conversion?.notes ?? []
  const convert = (force: boolean) => void useModelConversions.getState().convert(node.path, force)
  return (
    <div className="@container/info flex h-9 shrink-0 items-center gap-2 border-t border-line px-2" aria-label="Selected file">
      <Cuboid size={18} strokeWidth={1.75} aria-hidden className="shrink-0 text-fg-subtle" />
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="max-w-[40%] shrink-0 truncate text-sm text-fg" title={node.path}>
          {node.name}
        </span>
        <span
          className={`min-w-0 truncate text-xs ${state === 'failed' || (state === 'needs-blender' && !tools.busy) ? 'text-warning' : 'text-fg-subtle'}`}
          title={[message, ...notes].join('\n')}
          data-testid="model-conversion-status"
        >
          {modelFormatLabel(node.path)} model · {message} · {formatSize(node.size)}
        </span>
      </div>
      {state === 'done' && conversion?.glb ? (
        <BarAction label="Add to the world" icon={Cuboid} disabled={!hasScene} onClick={() => void getViewportHandle()?.placeAssets([conversion.glb!])} />
      ) : null}
      {state === 'needs-blender' ? (
        <BarAction label={tools.label} icon={tools.icon} disabled={tools.busy} onClick={tools.run} />
      ) : (
        <BarAction
          label={state === 'done' || state === 'kept' || state === 'failed' ? 'Convert again' : 'Convert to glTF'}
          icon={RefreshCw}
          disabled={busy}
          onClick={() => convert(state === 'done' || state === 'kept')}
        />
      )}
    </div>
  )
}
