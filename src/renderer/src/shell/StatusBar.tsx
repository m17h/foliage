/**
 * Quiet 24px status bar: object count, selection, save state and scene file
 * errors on the left; play / build state, controllers and console problems
 * on the right. Every value is a primitive selector so the
 * bar only re-renders when what it shows changes.
 */
import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { Check, CircleAlert, FolderOpen, Gamepad2, TriangleAlert } from 'lucide-react'
import { Button, Popover, PopoverContent, PopoverTrigger, Spinner, Tooltip } from '@/components/ui'
import { useUnreadErrors } from '@/panels/console/console-store'
import { useConnectedPads, watchGamepadConnections } from '@/panels/controls/gamepad'
import { bridge } from '@/lib/bridge'
import { cn } from '@/lib/cn'
import { useControlsStore } from '@/store/controls'
import type { SceneState } from '@/store/scene'
import { usePlayStore } from '@/store/play'
import { selectIsDirty, useSceneStore } from '@/store/scene'
import { useTerrainStore } from '@/terrain/store'
import { openControls, showConsole } from './commands'
import { fileManagerName, useAppInfo } from './platform'
import { countObjects } from '@/world/keys'
import { usePauseEdit } from '@/play/edit/store'
import { SoundMuteItem } from '@/sound/MuteButton'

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
              The editor keeps showing the last valid version. Fix the file (or ask the AI to) and it reloads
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

/** Playing / Paused / Starting, or the state of the game's code when stopped. */
function PlayStateItem() {
  const status = usePlayStore((s) => s.status)
  const buildStatus = usePlayStore((s) => s.buildStatus)
  if (status !== 'stopped') {
    const paused = status === 'paused'
    return (
      <Item className={paused ? 'text-warning' : 'text-fg-muted'}>
        <span
          aria-hidden
          className={cn('size-1.5 rounded-full', paused ? 'bg-warning' : status === 'starting' ? 'bg-accent-line' : 'bg-accent')}
        />
        <span>{paused ? 'Paused' : status === 'starting' ? 'Starting…' : 'Playing'}</span>
      </Item>
    )
  }
  if (buildStatus === 'building') {
    return (
      <Item>
        <Spinner size={10} label={null} />
        <span>Preparing game code…</span>
      </Item>
    )
  }
  if (buildStatus === 'failed') {
    return (
      <Tooltip content="The game's code does not build right now. Open the console to see the problem." side="top">
        <button
          type="button"
          onClick={showConsole}
          className="flex h-full min-w-0 items-center gap-1.5 px-2 text-danger transition-colors duration-100 hover:bg-danger-soft"
        >
          <CircleAlert size={12} strokeWidth={2} aria-hidden className="shrink-0" />
          <span className="truncate">Code problem</span>
        </button>
      </Tooltip>
    )
  }
  return null
}

/** Error and warning counts of the console; opens it. Brighter while there are errors the user has not seen. */
function ConsoleIndicator() {
  const errors = usePlayStore((s) => s.errorCount)
  const warnings = usePlayStore((s) => s.warningCount)
  const unread = useUnreadErrors()
  if (!errors && !warnings) return null
  const parts = [
    errors ? `${errors} ${errors === 1 ? 'error' : 'errors'}` : null,
    warnings ? `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}` : null,
  ].filter(Boolean)
  const label = `${parts.join(', ')}${unread ? ` (${unread} new)` : ''}. Open the console.`
  return (
    <Tooltip content={label} side="top">
      <button
        type="button"
        aria-label={label}
        onClick={showConsole}
        className={cn(
          'flex h-full items-center gap-2 px-2 tabular transition-colors duration-100',
          unread ? 'bg-danger-soft text-danger hover:brightness-125' : 'hover:bg-hover hover:text-fg-muted',
        )}
      >
        {errors ? (
          <span className={cn('flex items-center gap-1', !unread && 'text-fg-subtle')}>
            <CircleAlert size={12} strokeWidth={2} aria-hidden className={unread ? undefined : 'text-danger/80'} />
            {errors}
          </span>
        ) : null}
        {warnings ? (
          <span className="flex items-center gap-1 text-fg-subtle">
            <TriangleAlert size={12} strokeWidth={2} aria-hidden className="text-warning/80" />
            {warnings}
          </span>
        ) : null}
      </button>
    </Tooltip>
  )
}

/** A connected controller (or a broken controls.json); opens the Controls screen. Hidden otherwise. */
function ControlsItem() {
  const pad = useConnectedPads((s) => s.pads[0] ?? null)
  const count = useConnectedPads((s) => s.pads.length)
  const broken = useControlsStore((s) => s.error !== null)
  useEffect(() => watchGamepadConnections(), [])
  if (broken) {
    return (
      <Tooltip content="controls.json cannot be loaded, so the game uses the default controls. Click to see why." side="top">
        <button
          type="button"
          onClick={() => openControls()}
          className="flex h-full min-w-0 items-center gap-1.5 px-2 text-danger transition-colors duration-100 hover:bg-danger-soft"
        >
          <CircleAlert size={12} strokeWidth={2} aria-hidden className="shrink-0" />
          <span className="truncate">Controls file problem</span>
        </button>
      </Tooltip>
    )
  }
  if (!pad) return null
  return (
    <Tooltip content="Controller connected. Set up what its buttons do on the Controls screen." side="top">
      <button
        type="button"
        onClick={() => openControls()}
        className="flex h-full min-w-0 max-w-56 items-center gap-1.5 px-2 transition-colors duration-100 hover:bg-hover hover:text-fg-muted"
      >
        <Gamepad2 size={12} strokeWidth={2} aria-hidden className="shrink-0 text-success/90" />
        <span className="truncate">{count > 1 ? `${count} controllers` : pad.name}</span>
      </button>
    </Tooltip>
  )
}

export function StatusBar() {
  const path = useSceneStore((s) => s.path)
  // A copy of a reusable object counts once (world/keys.ts).
  const entityCount = useSceneStore((s) => (s.doc ? countObjects(s.doc.entities) : 0))
  const sceneSelection = useSceneStore(selectionSummary)
  // In the paused game a piece of the game's UI or an object the game made can be what is selected.
  const pausedSelection = usePauseEdit((s) => (!s.editing ? null : s.ui ? `${s.ui.text && s.ui.kind !== 'node' ? `“${s.ui.text}”` : s.ui.label} selected` : s.spawned ? `${s.spawned.name} selected (made while playing)` : null))
  const selection = sceneSelection === 'No selection' && pausedSelection ? pausedSelection : sceneSelection
  const hasSelection = useSceneStore((s) => s.selection.length > 0)
  const dirty = useSceneStore(selectIsDirty)
  const fileError = useSceneStore((s) => s.fileError)
  // Terrains save themselves in the background a moment after each change.
  const terrainSaving = useTerrainStore((s) => Object.keys(s.saving).length > 0 || Object.keys(s.unsaved).length > 0)

  return (
    <footer className="flex h-6 shrink-0 items-center border-t border-line bg-panel text-xs text-fg-subtle select-none">
      <div className="flex h-full min-w-0 flex-1 items-center">
        {/* The scene's name is in the title bar (its file path on hover); the version is in Help, About. */}
        <Item className="tabular" title={path ?? undefined}>
          {entityCount} {entityCount === 1 ? 'object' : 'objects'}
        </Item>
        <Item className={cn('max-w-56', hasSelection && 'text-fg-muted')}>
          <span className="truncate">{selection}</span>
        </Item>
        {fileError ? (
          <FileErrorItem error={fileError} path={path} />
        ) : (
          <Item>
            {terrainSaving ? (
              <>
                <Spinner size={10} label={null} />
                <span>Saving…</span>
              </>
            ) : dirty ? (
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
      <div className="flex h-full shrink-0 items-center">
        <SoundMuteItem />
        <ControlsItem />
        <PlayStateItem />
        <ConsoleIndicator />
      </div>
    </footer>
  )
}
