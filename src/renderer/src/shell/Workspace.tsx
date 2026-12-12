/**
 * Docked editor layout:
 *
 *   ┌───────────┬──────────────────────┬───────────┬─────────────┐
 *   │ Hierarchy │ Viewport toolbar     │ Inspector │ Agent       │
 *   │           │ Viewport             │           │             │
 *   │           ├──────────────────────┤           │             │
 *   │           │ Assets | Console     │           │             │
 *   └───────────┴──────────────────────┴───────────┴─────────────┘
 *
 * react-resizable-panels works in percentages; the shell keeps side panel
 * sizes in pixels (layout-store) and converts. User drags update the pixel
 * sizes; everything else (mount, showing/hiding panels, window resizes,
 * resets) re-applies them, with the viewport taking the remaining space and
 * never shrinking below its minimum. Showing, hiding and resets are drawn as a
 * move (dock-motion.ts) over a layout that is final from the start.
 */
import { Spinner } from '@/components/ui'
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { flushSync } from 'react-dom'
import { Group, Panel, Separator, useGroupRef } from 'react-resizable-panels'
import type { GroupImperativeHandle, Layout, LayoutChangedMeta } from 'react-resizable-panels'
import { cn } from '@/lib/cn'
import { AgentPanel } from '@/panels/agent'
import { HierarchyPanel } from '@/panels/hierarchy'
import { InspectorPanel } from '@/panels/inspector'
import { useEditorStore } from '@/store/editor'
import { selectActiveThread, useAgentStore } from '@/store/agent'
import { Viewport } from '@/viewport/Viewport'
import { BottomDock } from './BottomDock'
import { CoverScreen, useScreenLifecycle } from './CoverScreen'
import { DockMotion, type DockPx } from './dock-motion'
import { EmptyWorldCue } from './EmptyWorld'
import {
  DOCK_SPECS,
  VIEWPORT_MIN_HEIGHT,
  VIEWPORT_MIN_WIDTH,
  dockSizes,
  fitSizes,
  layoutStore,
  type DockPanelId,
} from './layout-store'
import { PanelBoundary } from './PanelBoundary'
import { PlayLayer } from './PlayLayer'
import { SlidersPanel } from '@/sliders/SlidersPanel'
import { SCREENS } from './screens'
import { useShellStore } from './shell-store'
import { ViewportToolbar } from './ViewportToolbar'

const SEPARATOR_PX = 1
/** Pointer hit area around each 1px divider. */
const HIT_AREA = { coarse: 20, fine: 9 }

type Sizes = ReturnType<typeof layoutStore.getState>['sizes']

interface AxisConfig {
  orientation: 'horizontal' | 'vertical'
  centerId: string
  centerMin: number
  /** Side panels that can show on this axis, in DOM order. */
  order: readonly DockPanelId[]
  /** Side panels shown now, in DOM order. */
  sides: readonly DockPanelId[]
}

/** The Objects panel is on the left: its content slides in from there. */
const ANCHOR_END: ReadonlySet<string> = new Set(['hierarchy'])

/**
 * Keeps one Group in sync with the pixel sizes in the layout store, and moves
 * the panels when they open, close or change size (dock-motion.ts). Returns
 * props for the Group, and the panels to render: those shown, and those still
 * closing.
 */
function useDockAxis(config: AxisConfig) {
  const groupRef = useGroupRef()
  const elementRef = useRef<HTMLDivElement | null>(null)
  const applying = useRef(false)

  // A panel that closes stays mounted until it has slid away.
  const sidesKey = config.sides.join(',')
  const [shownKey, setShownKey] = useState(sidesKey)
  const [closing, setClosing] = useState<readonly DockPanelId[]>([])
  if (shownKey !== sidesKey) {
    setShownKey(sidesKey)
    setClosing(config.order.filter((id) => !config.sides.includes(id) && (closing.includes(id) || shownKey.split(',').includes(id))))
  }
  const closingKey = closing.join(',')

  const latest = useRef({ ...config, closing })
  useLayoutEffect(() => {
    latest.current = { ...config, closing }
  })

  /** The final sizes in px: the shown panels at theirs, closing ones at 0, the center with the rest. */
  const target = (): { px: DockPx; sides: Partial<Sizes>; available: number } | null => {
    const element = elementRef.current
    if (!element) return null
    const { orientation, centerId, centerMin, sides, closing } = latest.current
    const size = orientation === 'horizontal' ? element.offsetWidth : element.offsetHeight
    const available = size - sides.length * SEPARATOR_PX
    if (available <= 0) return null
    const fitted = fitSizes(sides, dockSizes(layoutStore.getState()), available, centerMin)
    const px: DockPx = {}
    let used = 0
    for (const id of sides) used += px[id] = fitted[id] ?? 0
    for (const id of closing) px[id] = 0
    px[centerId] = Math.max(0, available - used)
    return { px, sides: fitted, available }
  }

  /** Gives the library the final layout (once nothing is closing: a closing panel is drawn over the layout it had). */
  const apply = () => {
    const group = groupRef.current
    const next = target()
    if (!group || !next || latest.current.closing.length) return
    const layout: Layout = {}
    for (const [id, px] of Object.entries(next.px)) layout[id] = (px / next.available) * 100
    const current = group.getLayout()
    const keys = Object.keys(layout)
    // While a panel is being added or removed the group still has the old set; it calls back once updated.
    if (Object.keys(current).length !== keys.length || !keys.every((key) => key in current)) return
    const off = keys.some((key) => (Math.abs((current[key] ?? 0) - (layout[key] ?? 0)) * next.available) / 100 > 0.1)
    if (!off) return
    applying.current = true
    try {
      group.setLayout(layout)
    } catch {
      /* the group rejected the layout (e.g. window smaller than all minimums); keep its own */
    } finally {
      applying.current = false
    }
  }

  /** Sizes on screen while nothing moves: where the next move starts. */
  const settled = useRef<DockPx | null>(null)
  const movedAt = useRef(0)
  const { orientation, centerId } = config
  const motion = useMemo(
    () =>
      new DockMotion({
        axis: orientation,
        center: centerId,
        anchorEnd: ANCHOR_END,
        panel: (id) => elementRef.current?.querySelector<HTMLElement>(`:scope > [data-panel][id="${id}"]`) ?? null,
        content: (id) => elementRef.current?.querySelector<HTMLElement>(`:scope > [data-panel] [data-dock-region="${id}"]`) ?? null,
        onSettled: (now) => {
          if (!latest.current.closing.length) apply()
          else if (now) flushSync(() => setClosing([]))
          else setClosing([])
          if (now) apply()
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `apply` reads refs only
    [orientation, centerId],
  )
  useEffect(() => () => motion.dispose(), [motion])

  const measure = () => {
    const element = elementRef.current
    return element ? (orientation === 'horizontal' ? element.offsetWidth : element.offsetHeight) : 0
  }

  /** The panels or their sizes changed (not by a drag): the final layout at once, and the way there drawn over it. */
  const move = () => {
    const next = target()
    if (!next) return
    const from = settled.current
    settled.current = next.px
    apply()
    movedAt.current = measure()
    if (from && motion.start(from, next.px)) return
    if (latest.current.closing.length) setClosing([])
  }

  const onLayoutChanged = (layout: Layout, meta: LayoutChangedMeta) => {
    if (applying.current) return
    if (meta.isUserInteraction) {
      const next = target()
      if (!next) return
      const changed: Partial<Sizes> = {}
      for (const id of latest.current.sides) {
        const actual = ((layout[id] ?? 0) / 100) * next.available
        if (Math.abs(actual - (next.sides[id] ?? 0)) > 1) changed[id] = actual
      }
      layoutStore.getState().setSizes(changed)
      settled.current = target()?.px ?? null
      return
    }
    // Mount, panel set change, window resize: restore pixel sizes before the next paint.
    queueMicrotask(() => {
      if (motion.active) {
        // The window changed size under a move: it ends where it was going.
        if (measure() !== movedAt.current) motion.finish()
        else apply()
        return
      }
      apply()
      settled.current = target()?.px ?? null
    })
  }

  useLayoutEffect(() => {
    move()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sidesKey])
  useLayoutEffect(() => {
    if (!closingKey) apply()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closingKey])

  useEffect(() => {
    const off = layoutStore.subscribe((state, prev) => {
      if (state.revision !== prev.revision) move()
    })
    // Dragging a divider is instant: grabbing one ends a running move first (before the library sees the press).
    const onPointerDown = (event: PointerEvent) => {
      if (!motion.active) return
      const near = [...(elementRef.current?.querySelectorAll(':scope > .dock-sep') ?? [])].some((sep) => {
        const r = sep.getBoundingClientRect()
        return event.clientX > r.left - 12 && event.clientX < r.right + 12 && event.clientY > r.top - 12 && event.clientY < r.bottom + 12
      })
      if (near) motion.finish()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (motion.active && event.target instanceof Element && event.target.classList.contains('dock-sep')) motion.finish()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      off()
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [motion])

  const state = (id: DockPanelId): DockPanelState => (config.sides.includes(id) ? 'open' : closing.includes(id) ? 'closing' : null)
  return { groupRef, elementRef, onLayoutChanged, state }
}

/** Null: not there. */
type DockPanelState = 'open' | 'closing' | null

function DockSeparator({ orientation, resets, state }: { orientation: 'horizontal' | 'vertical'; resets: DockPanelId; state: DockPanelState }) {
  return (
    <Separator
      disableDoubleClick
      data-reset={resets}
      data-closing={state === 'closing' ? '' : undefined}
      className={cn('dock-sep', orientation === 'horizontal' ? 'dock-sep-v' : 'dock-sep-h')}
    />
  )
}

function SidePanel({ id, name, inert, children }: { id: DockPanelId; name: string; inert?: boolean; children: ReactNode }) {
  const spec = DOCK_SPECS[id]
  return (
    <Panel
      id={id}
      defaultSize={spec.defaultSize}
      minSize={spec.minSize}
      maxSize={spec.maxSize}
      groupResizeBehavior="preserve-pixel-size"
      className="relative bg-panel"
      style={{ overflow: 'hidden' }}
    >
      <div className="h-full min-h-0 w-full min-w-0" data-dock-region={id} inert={inert}>
        <PanelBoundary name={name}>{children}</PanelBoundary>
      </div>
    </Panel>
  )
}

/** Double-click on a divider (anywhere in its hit area) restores the adjacent panel's default size. */
function useDividerReset(rootRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const onDoubleClick = (event: MouseEvent) => {
      const root = rootRef.current
      if (!root) return
      const divider = root.querySelector<HTMLElement>('.dock-sep[data-separator="hover"], .dock-sep[data-separator="active"]')
      const id = divider?.dataset.reset as DockPanelId | undefined
      if (!id || !(id in DOCK_SPECS)) return
      event.preventDefault()
      layoutStore.getState().resetSize(id)
    }
    document.addEventListener('dblclick', onDoubleClick, true)
    return () => document.removeEventListener('dblclick', onDoubleClick, true)
  }, [rootRef])
}

function ViewportArea() {
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col bg-app">
      <ViewportToolbar />
      <div className="relative min-h-0 flex-1 overflow-hidden" data-dock-region="viewport">
        <PanelBoundary name="Viewport">
          <Viewport />
        </PanelBoundary>
        <EmptyWorldCue />
        <PlayLayer />
        <PanelBoundary name="Tuning">
          <SlidersPanel />
        </PanelBoundary>
      </div>
    </div>
  )
}

function CenterColumn({ bottom }: { bottom: boolean }) {
  const axis = useDockAxis({
    orientation: 'vertical',
    centerId: 'viewport',
    centerMin: VIEWPORT_MIN_HEIGHT,
    order: ['bottom'],
    sides: bottom ? ['bottom'] : [],
  })
  const dock = axis.state('bottom')
  return (
    <Group
      id="foliage-dock-center"
      orientation="vertical"
      groupRef={axis.groupRef as RefObject<GroupImperativeHandle | null>}
      elementRef={axis.elementRef}
      onLayoutChanged={axis.onLayoutChanged}
      resizeTargetMinimumSize={HIT_AREA}
      className="h-full w-full"
    >
      <Panel id="viewport" minSize={VIEWPORT_MIN_HEIGHT} style={{ overflow: 'hidden' }}>
        <ViewportArea />
      </Panel>
      {dock ? <DockSeparator orientation="vertical" resets="bottom" state={dock} /> : null}
      {dock ? (
        <SidePanel id="bottom" name="Bottom panel" inert={dock === 'closing'}>
          <BottomDock />
        </SidePanel>
      ) : null}
    </Group>
  )
}

const SIDE_ORDER: readonly DockPanelId[] = ['hierarchy', 'inspector', 'agent']

export function Workspace() {
  const panels = useEditorStore((s) => s.panels)
  // Full-size screens (Plan, Controls...) cover everything but the agent panel; what they cover must not take focus.
  const covered = useShellStore((s) => s.screen !== 'world')
  const rootRef = useRef<HTMLDivElement | null>(null)
  const sides = SIDE_ORDER.filter((id) => panels[id])

  // The AI panel stays narrow until there is a conversation (layout-store dockSizes).
  const chatEmpty = useAgentStore((s) => selectActiveThread(s).items.length === 0)
  useLayoutEffect(() => layoutStore.getState().setAgentEmpty(chatEmpty), [chatEmpty])

  const axis = useDockAxis({ orientation: 'horizontal', centerId: 'center', centerMin: VIEWPORT_MIN_WIDTH, order: SIDE_ORDER, sides })
  const hierarchy = axis.state('hierarchy')
  const inspector = axis.state('inspector')
  const agent = axis.state('agent')
  useDividerReset(rootRef)
  useScreenLifecycle()

  return (
    <div ref={rootRef} className="relative min-h-0 flex-1">
      <Group
        id="foliage-dock"
        orientation="horizontal"
        groupRef={axis.groupRef as RefObject<GroupImperativeHandle | null>}
        elementRef={axis.elementRef}
        onLayoutChanged={axis.onLayoutChanged}
        resizeTargetMinimumSize={HIT_AREA}
        className="h-full w-full"
      >
        {hierarchy ? (
          <SidePanel id="hierarchy" name="Objects" inert={covered || hierarchy === 'closing'}>
            <HierarchyPanel />
          </SidePanel>
        ) : null}
        {hierarchy ? <DockSeparator orientation="horizontal" resets="hierarchy" state={hierarchy} /> : null}
        <Panel id="center" minSize={VIEWPORT_MIN_WIDTH} style={{ overflow: 'hidden' }}>
          <div className="h-full w-full" inert={covered}>
            <CenterColumn bottom={panels.bottom} />
          </div>
        </Panel>
        {inspector ? <DockSeparator orientation="horizontal" resets="inspector" state={inspector} /> : null}
        {inspector ? (
          <SidePanel id="inspector" name="Inspector" inert={covered || inspector === 'closing'}>
            <InspectorPanel />
          </SidePanel>
        ) : null}
        {agent ? <DockSeparator orientation="horizontal" resets="agent" state={agent} /> : null}
        {agent ? (
          <SidePanel id="agent" name="AI" inert={agent === 'closing'}>
            <AgentPanel />
          </SidePanel>
        ) : null}
      </Group>
      {SCREENS.map((screen) =>
        screen.render && screen.id !== 'world' ? (
          <CoverScreen key={screen.id} id={screen.id} agentPresent={agent !== null}>
            <PanelBoundary name={screen.label}>
              <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner label={'Opening ' + screen.label} /></div>}>
                {screen.render()}
              </Suspense>
            </PanelBoundary>
          </CoverScreen>
        ) : null,
      )}
    </div>
  )
}
