/**
 * Quiet 24px status bar: scene file, entity count, selection, save state and
 * scene file errors on the left; app version on the right. Every value is a
 * primitive selector so the bar only re-renders when what it shows changes.
 */
import type { ReactNode } from 'react'
import { Check, CircleAlert, FolderOpen } from 'lucide-react'
import { Button, Popover, PopoverContent, PopoverTrigger } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import type { SceneState } from '@/store/scene'
import { selectIsDirty, useSceneStore } from '@/store/scene'
import { fileManagerName, useAppInfo } from './platform'

function selectionSummary(state: SceneState): string {
  const { selection, doc } = state
  if (!doc || selection.length === 0) return 'No selection'
  if (selection.length > 1) return `${selection.length} selected`
  const id = selection[0]
  const entity = doc.entities.find((e) => e.id === id)
  return entity ? `${entity.name} selected` : '1 selected'
}

function Item({ children, className, title }: { children: ReactNode; className?: string; title?: string }) {
  return (
    <span className={cn('flex h-full min-w-0 items-center gap-1.5 px-2', className)} title={title}>
      {children}
    </span>
  )
}

function FileErrorItem({ error, path }: { error: string; path: string | null }) {
  const platform = useAppInfo((s) => s.platform)
  const firstLine = error.split('\n').find((line) => line.trim()) ?? error
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex h-full min-w-0 items-center gap-1.5 bg-danger-soft px-2 text-danger transition-colors duration-100 hover:brightness-125"
        >
          <CircleAlert size={12} strokeWidth={2} aria-hidden className="shrink-0" />
          <span className="shrink-0 font-medium">Scene file error</span>
          <span className="truncate text-danger/80">{firstLine}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-[min(560px,calc(100vw-32px))]" padded={false}>
        <div className="flex items-start gap-2 border-b border-line px-3 py-2.5">
          <CircleAlert size={14} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0 text-danger" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-fg">The scene file on disk could not be loaded</p>
            <p className="mt-0.5 text-xs text-fg-subtle">
              The editor keeps showing the last valid version. Fix the file (or ask the agent to) and it reloads
              automatically.
            </p>
          </div>
        </div>
        <pre className="max-h-64 overflow-auto px-3 py-2.5 font-mono text-xs whitespace-pre-wrap break-words text-fg-muted selectable">
          {error}
        </pre>
        {path ? (
          <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2">
            <span className="truncate font-mono text-xs text-fg-subtle">{path}</span>
            <Button size="sm" variant="ghost" icon={FolderOpen} onClick={() => void bridge.invoke('project:reveal', path)}>
              Show in {fileManagerName(platform)}
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

export function StatusBar() {
  const path = useSceneStore((s) => s.path)
  const entityCount = useSceneStore((s) => s.doc?.entities.length ?? 0)
  const selection = useSceneStore(selectionSummary)
  const hasSelection = useSceneStore((s) => s.selection.length > 0)
  const dirty = useSceneStore(selectIsDirty)
  const fileError = useSceneStore((s) => s.fileError)
  const version = useAppInfo((s) => s.version)

  return (
    <footer className="flex h-6 shrink-0 items-center border-t border-line bg-panel text-xs text-fg-subtle select-none">
      <div className="flex h-full min-w-0 flex-1 items-center">
        {path ? (
          <Item className="max-w-80 font-mono text-2xs" title={path}>
            <span className="truncate">{path}</span>
          </Item>
        ) : null}
        <Item className="tabular">
          {entityCount} {entityCount === 1 ? 'entity' : 'entities'}
        </Item>
        <Item className={cn('max-w-56', hasSelection && 'text-fg-muted')}>
          <span className="truncate">{selection}</span>
        </Item>
        {fileError ? (
          <FileErrorItem error={fileError} path={path} />
        ) : (
          <Item>
            {dirty ? (
              <>
                <span className="size-1.5 rounded-full bg-fg-subtle" aria-hidden />
                <span>Unsaved changes</span>
              </>
            ) : (
              <>
                <Check size={12} strokeWidth={2} aria-hidden className="text-fg-faint" />
                <span>Saved</span>
              </>
            )}
          </Item>
        )}
      </div>
      {version ? <Item className="shrink-0 tabular text-fg-faint">v{version}</Item> : null}
    </footer>
  )
}
