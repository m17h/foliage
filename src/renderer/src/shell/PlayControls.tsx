/**
 * Play mode in the viewport toolbar: the transport (Play / Stop, Pause /
 * Resume, Step) centered in the toolbar, and the compact session status
 * (Playing / Paused, scene, frame rate) that replaces the editing tools
 * while the game runs.
 */
import type { ReactNode } from 'react'
import { Pause, Play, Square, StepForward } from 'lucide-react'
import { ICON_STROKE, Spinner, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { usePlayStore } from '@/store/play'
import { useSceneStore } from '@/store/scene'
import { canRun, shortcutOf, togglePause, togglePlay } from './commands'
import { sceneDisplayName } from './TitleBar'
import { FrameTime } from '@/perf/FrameTime'

function TransportButton({
  label,
  shortcut,
  onClick,
  disabled,
  className,
  children,
  busy,
  hidden,
}: {
  label: string
  shortcut?: string
  onClick: () => void
  disabled?: boolean
  className?: string
  children: ReactNode
  busy?: boolean
  /** Not useful right now: keeps its place (so nothing moves when the game starts) but is not shown. */
  hidden?: boolean
}) {
  if (hidden) return <span aria-hidden className="inline-flex size-6 shrink-0" />
  return (
    <Tooltip content={label} shortcut={shortcut}>
      <button
        type="button"
        aria-label={label}
        aria-busy={busy || undefined}
        disabled={disabled}
        onClick={onClick}
        className={cn(
          'relative inline-flex size-6 shrink-0 items-center justify-center rounded-md select-none',
          'transition-colors duration-100 ease-out disabled:pointer-events-none disabled:opacity-40',
          className ?? 'text-fg-muted hover:bg-hover hover:text-fg active:bg-active',
        )}
      >
        {children}
      </button>
    </Tooltip>
  )
}

export function PlayControls() {
  const status = usePlayStore((s) => s.status)
  const codeProblem = usePlayStore((s) => s.buildStatus === 'failed')
  const building = usePlayStore((s) => s.buildStatus === 'building')
  const hasScene = useSceneStore((s) => s.doc !== null)
  const stopped = status === 'stopped'
  const paused = status === 'paused'

  const playLabel = !hasScene
    ? 'Open a scene to play it'
    : status === 'starting'
      ? 'Starting… (click to cancel)'
      : !stopped
        ? 'Stop'
        : codeProblem
          ? "Play — the game's code has a problem right now"
          : 'Play'

  return (
    <div role="group" aria-label="Play controls" className="flex shrink-0 items-center gap-0.5">
      <TransportButton
        label={playLabel}
        shortcut={shortcutOf('play.toggle')}
        disabled={!hasScene}
        busy={status === 'starting'}
        onClick={togglePlay}
        className={
          stopped
            ? undefined
            : status === 'starting'
              ? 'bg-accent-soft text-accent-hover'
              : 'bg-accent text-accent-fg hover:bg-accent-hover active:bg-accent-active'
        }
      >
        {status === 'starting' ? (
          <Spinner size={12} />
        ) : stopped ? (
          <Play size={14} strokeWidth={ICON_STROKE} fill="currentColor" aria-hidden />
        ) : (
          <Square size={11} strokeWidth={ICON_STROKE} fill="currentColor" aria-hidden />
        )}
        {stopped && hasScene && (codeProblem || building) ? (
          <span
            aria-hidden
            className={cn(
              'absolute top-0.5 right-0.5 size-1.5 rounded-full ring-2 ring-panel',
              codeProblem ? 'bg-danger' : 'bg-fg-subtle',
            )}
          />
        ) : null}
      </TransportButton>
      {paused ? (
        // Paused (and being changed): the way back to playing, said in words.
        <Tooltip content="Continue playing" shortcut={shortcutOf('play.pause')}>
          <button
            type="button"
            onClick={togglePause}
            disabled={!canRun('play.pause')}
            data-testid="pause-continue"
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-warning-soft pr-2 pl-1.5 text-xs font-medium text-warning transition-[filter] duration-100 ease-out select-none hover:brightness-125 disabled:pointer-events-none disabled:opacity-40"
          >
            <Play size={12} strokeWidth={ICON_STROKE} fill="currentColor" aria-hidden />
            Continue
          </button>
        </Tooltip>
      ) : (
        <TransportButton label="Pause" shortcut={shortcutOf('play.pause')} disabled={!canRun('play.pause')} hidden={stopped} onClick={togglePause}>
          <Pause size={14} strokeWidth={ICON_STROKE} fill="none" aria-hidden />
        </TransportButton>
      )}
      <TransportButton
        label="Step one frame"
        shortcut={shortcutOf('play.step')}
        disabled={!paused}
        hidden={!paused}
        onClick={() => usePlayStore.getState().step()}
      >
        <StepForward size={14} strokeWidth={ICON_STROKE} aria-hidden />
      </TransportButton>
    </div>
  )
}

function FrameRate() {
  // Stats arrive about twice a second; only this text re-renders.
  const fps = usePlayStore((s) => (s.stats ? Math.round(s.stats.fps) : null))
  const paused = usePlayStore((s) => s.status === 'paused')
  if (fps === null || paused) return null
  // A click shows where the frame time goes (perf/FrameTime.tsx).
  return <FrameTime fps={fps} />
}

/** Left side of the toolbar while playing. */
export function PlaySessionStatus() {
  const status = usePlayStore((s) => s.status)
  const scene = usePlayStore((s) => s.scene)
  const openScene = useSceneStore((s) => s.path)
  const name = sceneDisplayName(scene ?? openScene)
  const label = status === 'paused' ? 'Paused' : status === 'starting' ? 'Starting…' : 'Playing'
  return (
    <div className="flex min-w-0 items-center gap-2 pl-1.5" aria-live="polite">
      <span
        aria-hidden
        className={cn(
          'size-2 shrink-0 rounded-full',
          status === 'paused' ? 'bg-warning' : status === 'starting' ? 'animate-pulse bg-accent-line' : 'bg-accent',
        )}
      />
      <span className={cn('shrink-0 text-sm font-medium', status === 'paused' ? 'text-warning' : 'text-fg')}>{label}</span>
      {name ? (
        <span className="hidden min-w-0 truncate text-sm text-fg-subtle @min-[400px]:inline" title={scene ?? undefined}>
          {name}
        </span>
      ) : null}
      <FrameRate />
    </div>
  )
}
