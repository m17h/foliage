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
 * - The screen is mounted while it shows and unmounted the moment it closes,
 *   so anything it should remember across visits (zoom, selection, scroll)
 *   belongs in a store. What is seen leaving is only its picture
 *   (components/ui/motion.ts): its keys, guard and focus are gone at once.
 * - Starting the game returns to the world (through the leave guard);
 *   opening or closing a project returns to the world without asking.
 * - Escape returns to the world unless the screen opts out
 *   (`escapeLeaves: false`), something on the screen used it first
 *   (`event.preventDefault()`), a text field has focus, or a menu or dialog
 *   is open (those live in portals outside the screen).
 * - The screen's root should be focusable (`tabIndex={-1}`) and take focus
 *   on mount, with `role="region"` and an `aria-label`.
 */
import { useEffect, useLayoutEffect, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { Appear } from '@/components/ui'
import { useEditorStore } from '@/store/editor'
import { playStore } from '@/store/play'
import { projectStore } from '@/store/project'
import { SCREENS, screenSpec } from './screens'
import { useShellStore, shellStore, type ScreenId } from './shell-store'
import { isTypingTarget } from './shortcuts'

/**
 * Keeps the host's right edge at the agent panel, also while that panel opens,
 * closes or changes width (set on the element: a moving panel would otherwise
 * render the screen every frame).
 */
function useAgentInset(host: RefObject<HTMLDivElement | null>, open: boolean, agentPresent: boolean): void {
  useLayoutEffect(() => {
    const element = host.current
    const parent = element?.parentElement
    if (!open || !parent) return
    const agent = agentPresent ? parent.querySelector<HTMLElement>('[data-panel][id="agent"]') : null
    const measure = () => {
      element.style.right = `${agent ? Math.max(0, parent.getBoundingClientRect().right - agent.getBoundingClientRect().left + 1) : 0}px`
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(parent)
    if (agent) observer.observe(agent)
    return () => observer.disconnect()
  }, [host, open, agentPresent])
}

export interface CoverScreenProps {
  id: Exclude<ScreenId, 'world'>
  /** The agent panel is beside the screen (opening and closing included). */
  agentPresent: boolean
  children: ReactNode
}

export function CoverScreen({ id, ...rest }: CoverScreenProps) {
  const open = useShellStore((s) => s.screen === id)
  return open ? <ShownScreen id={id} {...rest} /> : null
}

/** How far to the side a screen starts when it replaces another one: it comes from its side of the switcher. */
const SWITCH_PX = 28

const screenOrder = (id: string | undefined) => SCREENS.findIndex((s) => s.id === id)

/**
 * The way in: up a little from the world; from another screen, sideways over it
 * (the one underneath stays as it is until it is covered, so going from screen
 * to screen is one move).
 */
function enterScreen(host: HTMLElement, id: ScreenId): void {
  // The screen before this one has just left; its picture is put back after this commit (components/ui/motion.ts).
  queueMicrotask(() => {
    const old = [...(host.parentElement?.querySelectorAll<HTMLElement>(':scope > [data-leaving][data-motion=screen]') ?? [])].filter((el) => el.dataset.motionKey !== id)
    const from = old.at(-1)
    if (!from || shellStore.getState().screen !== id) return
    for (const el of old) {
      // It stays as it looks now.
      const now = getComputedStyle(el)
      el.style.setProperty('--motion-from-opacity', now.opacity)
      el.style.setProperty('--motion-from-transform', now.transform)
      el.dataset.covered = ''
    }
    host.style.setProperty('--screen-from', `${screenOrder(id) >= screenOrder(from.dataset.motionKey) ? SWITCH_PX : -SWITCH_PX}px`)
    host.style.setProperty('--screen-rise', '0px')
  })
}

function ShownScreen({ id, agentPresent, children }: CoverScreenProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  useAgentInset(hostRef, true, agentPresent)

  useLayoutEffect(() => {
    if (hostRef.current) enterScreen(hostRef.current, id)
  }, [id])

  useEffect(() => {
    const host = hostRef.current
    if (!host || screenSpec(id).escapeLeaves === false) return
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
  }, [id])

  return (
    <Appear ref={hostRef} motion="screen" data-screen={id} data-motion-key={id} className="absolute inset-y-0 left-0 z-20">
      {children}
    </Appear>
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
