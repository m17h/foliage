/**
 * The running game over the viewport. The editor viewport stays mounted
 * underneath (it renders on demand, so it costs nothing while covered) and
 * stopping returns to exactly the same view.
 *
 * Play mode is marked by a thin frame around the game (accent while playing,
 * amber while paused) and small hints: how to give the game control, and
 * how to get the mouse back while the game has captured it. While paused,
 * the game can be changed: the paused game's overlay (play/edit) takes the
 * pointer and the keyboard. The game is never dimmed, so its colors can be
 * judged true.
 */
import { useEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { MousePointerClick, SquareDashed } from 'lucide-react'
import { ICON_STROKE, Kbd, Spinner, motionRef } from '@/components/ui'
import { cn } from '@/lib/cn'
import { GameView } from '@/play'
import { PausedEdit } from '@/play/edit/PausedEdit'
// Learn's "Make it" for changing the paused game.
import '@/play/edit/opener'
import { usePlayStore } from '@/store/play'
import { useSceneStore } from '@/store/scene'
import { isEmptyWorld } from '@shared/scene-ops'
import { useShellStore } from './shell-store'
import { OverlayBoundary, PanelBoundary } from './PanelBoundary'

/** Whether keyboard focus is inside the game (an iframe focus blurs the editor window). */
function useFocusWithin(ref: RefObject<HTMLElement | null>, enabled: boolean): boolean {
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (!enabled) {
      setFocused(false)
      return
    }
    const update = () => {
      const el = ref.current
      const current = document.activeElement
      setFocused(!!el && !!current && current !== document.body && el.contains(current))
    }
    // The iframe takes focus after the window's blur event: check on the next tick.
    const deferred = () => setTimeout(update, 0)
    const onPointerDown = (event: PointerEvent) => {
      const el = ref.current
      if (el && event.target instanceof Node && el.contains(event.target)) setFocused(true)
    }
    window.addEventListener('blur', deferred)
    window.addEventListener('focus', deferred)
    document.addEventListener('focusin', update)
    document.addEventListener('pointerdown', onPointerDown, true)
    update()
    return () => {
      window.removeEventListener('blur', deferred)
      window.removeEventListener('focus', deferred)
      document.removeEventListener('focusin', update)
      document.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [ref, enabled])
  return focused
}

function Hint({ show, children, placement = 'bottom' }: { show: boolean; children: ReactNode; placement?: 'top' | 'bottom' | 'center' }) {
  return (
    <div
      aria-hidden={!show}
      className={cn(
        'pointer-events-none absolute left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line-strong bg-overlay/90 px-3 text-xs whitespace-nowrap text-fg-muted shadow-popover backdrop-blur-sm',
        'h-7 transition-opacity duration-200 ease-out',
        placement === 'bottom' ? 'bottom-3' : placement === 'top' ? 'top-3' : 'top-1/2 -translate-y-1/2',
        show ? 'opacity-100' : 'opacity-0',
      )}
    >
      {children}
    </div>
  )
}

export function PlayLayer() {
  const status = usePlayStore((s) => s.status)
  const pointerLocked = usePlayStore((s) => s.pointerLocked)
  const ref = useRef<HTMLDivElement>(null)
  const active = status !== 'stopped'
  const checksOpen = useShellStore((s) => s.playChecksOpen || s.replayOpen)
  const focused = useFocusWithin(ref, active)
  const empty = useSceneStore((s) => isEmptyWorld(s.doc))
  if (!active) return null

  const starting = status === 'starting'
  const paused = status === 'paused'

  return (
    <div ref={ref} className="absolute inset-0 z-10 overflow-hidden" data-play-layer="" data-status={status}>
      <div className={cn('absolute inset-0', starting ? 'bg-app/55' : 'bg-app')}>
        <PanelBoundary name="Game">
          <GameView />
        </PanelBoundary>
      </div>

      {starting ? (
        <div ref={motionRef} data-motion="fade" className="absolute inset-0 z-20 flex items-center justify-center" role="status">
          <div className="flex h-9 items-center gap-2.5 rounded-lg border border-line-strong bg-overlay px-3.5 text-sm text-fg-muted shadow-popover">
            <Spinner size={14} label={null} className="text-accent" />
            Starting your game…
          </div>
        </div>
      ) : null}

      {/* Play-mode frame, above the game, never intercepting input. */}
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-0 z-20 transition-shadow duration-200',
          paused
            ? 'shadow-[inset_0_0_0_2px_color-mix(in_srgb,var(--color-warning)_55%,transparent)]'
            : 'shadow-[inset_0_0_0_2px_var(--color-accent-line)]',
        )}
      />

      {/* At the top: games usually put their own prompts at the bottom. Never shown together with the Esc hint. */}
      <Hint show={status === 'playing' && !focused && !pointerLocked && !checksOpen} placement="top">
        <MousePointerClick size={13} strokeWidth={ICON_STROKE} aria-hidden className="text-accent-hover" />
        Click the game to control it
      </Hint>
      <Hint show={status === 'playing' && pointerLocked} placement="top">
        <Kbd keys="Esc" />
        releases the mouse
      </Hint>
      {/* A bare project plays fine but shows only its background: say why. */}
      <Hint show={empty && status === 'playing'} placement="center">
        <SquareDashed size={13} strokeWidth={ICON_STROKE} aria-hidden className="text-fg-subtle" />
        Nothing in your world yet: stop the game and add something to see it here
      </Hint>
      {/* Pausing is changing (BUILD-PLAN 4g): click anything to change it. */}
      {paused ? (
        <OverlayBoundary name="Changing the paused game">
          <PausedEdit />
        </OverlayBoundary>
      ) : null}
    </div>
  )
}
