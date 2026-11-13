/**
 * Host for full-size screens (Plan, Controls, ...). A screen covers the
 * scene editor (hierarchy, viewport, inspector and bottom dock) and stops at
 * the agent panel, which stays visible and usable beside it, so hand-offs to
 * the agent and the agent's edits happen in view. The covered panels are
 * made `inert` by the workspace, so they cannot take focus.
 *
 * Adding a screen:
 *
 *   1. Add its id to `ScreenId` in `shell-store.ts`.
 *   2. Register it in `SCREENS` (`screens.tsx`): label, icon, tooltip,
 *      shortcut command, whether it is listed in the title-bar switcher,
 *      whether Escape leaves it, and `render`. The workspace renders it
 *      inside `<CoverScreen>`.
 *   3. Open it with `shellStore.getState().setScreen(id, focus?)`; read the
 *      optional `focus` (what to reveal) from `screenFocus` when it mounts.
 *   4. A screen holding unsaved work installs a leave guard (`guardScreen`
 *      in `shell-store.ts`) while it shows, to ask before it closes.
 *
 * Behavior shared by every screen:
 *
 * - Only one screen shows at a time; showing one closes the other.
 * - The screen is mounted while it shows and unmounted when it closes, so
 *   anything it should remember across visits (zoom, selection, scroll)
 *   belongs in a store.
 * - Starting the game returns to the world (through the leave guard);
 *   opening or closing a project returns to the world without asking.
 * - Escape returns to the world unless the screen opts out
 *   (`escapeLeaves: false`), something on the screen used it first
 *   (`event.preventDefault()`), a text field has focus, or a menu or dialog
 *   is open (those live in portals outside the screen).
 * - The screen's root should be focusable (`tabIndex={-1}`) and take focus
 *   on mount, with `role="region"` and an `aria-label`.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { cn } from '@/lib/cn'
import { useEditorStore } from '@/store/editor'
import { playStore } from '@/store/play'
import { projectStore } from '@/store/project'
import { screenSpec } from './screens'
import { useShellStore, shellStore, type ScreenId } from './shell-store'
import { isTypingTarget } from './shortcuts'

/** Distance from the right edge of the workspace to the agent panel (0 when it is hidden). */
function useAgentInset(host: RefObject<HTMLDivElement | null>, open: boolean): number {
  const agentShown = useEditorStore((s) => s.panels.agent)
  const [right, setRight] = useState(0)
  useLayoutEffect(() => {
    const element = host.current
    const parent = element?.parentElement
    if (!open || !parent) return
    const measure = () => {
      const agent = parent.querySelector<HTMLElement>('[data-dock-region="agent"]')
      const parentRect = parent.getBoundingClientRect()
      const next = agentShown && agent ? Math.max(0, parentRect.right - agent.getBoundingClientRect().left + 1) : 0
      setRight((current) => (Math.abs(current - next) < 0.5 ? current : next))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    const agent = parent.querySelector<HTMLElement>('[data-dock-region="agent"]')
    if (agent) observer.observe(agent)
    // The agent panel mounts a frame after being shown.
    const frame = requestAnimationFrame(measure)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [host, open, agentShown])
  return right
}

export interface CoverScreenProps {
  id: Exclude<ScreenId, 'world'>
  children: ReactNode
}

export function CoverScreen({ id, children }: CoverScreenProps) {
  const open = useShellStore((s) => s.screen === id)
  const hostRef = useRef<HTMLDivElement>(null)
  const right = useAgentInset(hostRef, open)

  useEffect(() => {
    const host = hostRef.current
    if (!open || !host || screenSpec(id).escapeLeaves === false) return
    // On the window, so it runs after the screen's own (React) handlers had a chance to use the key.
    // Menus and dialogs live in portals outside the host and are ignored.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      const target = event.target
      if (target !== document.body && !(target instanceof Node && host.contains(target))) return
      if (isTypingTarget(target)) return
      event.preventDefault()
      shellStore.getState().setScreen('world')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, id])

  return (
    <div
      ref={hostRef}
      data-screen={id}
      className={cn('absolute inset-y-0 left-0 z-20', !open && 'hidden')}
      style={{ right }}
    >
      {open ? children : null}
    </div>
  )
}

/** Returns to the world when the game starts (it shows in the covered viewport) or the project changes. */
export function useScreenLifecycle(): void {
  useEffect(() => {
    const offPlay = playStore.subscribe((state, previous) => {
      if (previous.status === 'stopped' && state.status !== 'stopped' && shellStore.getState().screen !== 'world') {
        shellStore.getState().setScreen('world')
      }
    })
    const offProject = projectStore.subscribe((state, previous) => {
      if (state.project !== previous.project && shellStore.getState().screen !== 'world') {
        // The previous project's files are gone: nothing on the screen can be saved any more.
        shellStore.getState().setScreen('world', null, { force: true })
      }
    })
    return () => {
      offPlay()
      offProject()
    }
  }, [])
}
