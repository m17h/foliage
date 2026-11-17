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
 * never shrinking below its minimum.
 */
import { useEffect, useLayoutEffect, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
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
  /** Side panels currently shown on this axis, in DOM order. */
  sides: DockPanelId[]
}

/**
 * Keeps one Group in sync with the pixel sizes in the layout store.
 * Returns props for the Group.
 */
function useDockAxis(config: AxisConfig) {
  const groupRef = useGroupRef()
  const elementRef = useRef<HTMLDivElement | null>(null)
  const configRef = useRef(config)
  const applying = useRef(false)

  useLayoutEffect(() => {
    configRef.current = config
  })

  const target = (): { layout: Layout; px: Partial<Sizes>; available: number } | null => {
    const element = elementRef.current
    if (!element) return null
    const { orientation, centerId, centerMin, sides } = configRef.current
    const size = orientation === 'horizontal' ? element.offsetWidth : element.offsetHeight
    const available = size - sides.length * SEPARATOR_PX
    if (available <= 0) return null
    const px = fitSizes(sides, dockSizes(layoutStore.getState()), available, centerMin)
    const layout: Layout = {}
    let used = 0
    for (const id of sides) {
      const pct = ((px[id] ?? 0) / available) * 100
      layout[id] = pct
      used += pct
    }
    layout[centerId] = Math.max(0, 100 - used)
    return { layout, px, available }
  }

  const apply = () => {
    const group = groupRef.current
    const next = target()
    if (!group || !next) return
    const current = group.getLayout()
    const keys = Object.keys(next.layout)
    // While a panel is being added or removed the group still has the old set; it calls back once updated.
    if (Object.keys(current).length !== keys.length || !keys.every((key) => key in current)) return
    const off = keys.some((key) => (Math.abs((current[key] ?? 0) - (next.layout[key] ?? 0)) * next.available) / 100 > 0.75)
    if (!off) return
    applying.current = true
    try {
      group.setLayout(next.layout)
    } catch {
      /* the group rejected the layout (e.g. window smaller than all minimums); keep its own */
    } finally {
      applying.current = false
    }
  }

  const onLayoutChanged = (layout: Layout, meta: LayoutChangedMeta) => {
    if (applying.current) return
    if (meta.isUserInteraction) {
      const next = target()
      if (!next) return
      const changed: Partial<Sizes> = {}
      for (const id of configRef.current.sides) {
        const actual = ((layout[id] ?? 0) / 100) * next.available
        if (Math.abs(actual - (next.px[id] ?? 0)) > 1) changed[id] = actual
      }
      layoutStore.getState().setSizes(changed)
      return
    }
    // Mount, panel set change, window resize: restore pixel sizes before the next paint.
    queueMicrotask(apply)
  }

  const sidesKey = config.sides.join(',')
  useLayoutEffect(() => {
    apply()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sidesKey])

  useEffect(
    () =>
      layoutStore.subscribe((state, prev) => {
        if (state.revision !== prev.revision) apply()
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  return { groupRef, elementRef, onLayoutChanged }
}

function DockSeparator({ orientation, resets }: { orientation: 'horizontal' | 'vertical'; resets: DockPanelId }) {
  return (
    <Separator
      disableDoubleClick
      data-reset={resets}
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
      className="bg-panel"
      style={{ overflow: 'hidden' }}
    >
      <div className="h-full min-h-0 min-w-0" data-dock-region={id} inert={inert}>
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
        <PanelBoundary name="Sliders">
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
    sides: bottom ? ['bottom'] : [],
  })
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
      {bottom ? <DockSeparator orientation="vertical" resets="bottom" /> : null}
      {bottom ? (
        <SidePanel id="bottom" name="Bottom panel">
          <BottomDock />
        </SidePanel>
      ) : null}
    </Group>
  )
}

export function Workspace() {
  const panels = useEditorStore((s) => s.panels)
  // Full-size screens (Plan, Controls...) cover everything but the agent panel; what they cover must not take focus.
  const covered = useShellStore((s) => s.screen !== 'world')
  const rootRef = useRef<HTMLDivElement | null>(null)
  const sides: DockPanelId[] = []
  if (panels.hierarchy) sides.push('hierarchy')
  if (panels.inspector) sides.push('inspector')
  if (panels.agent) sides.push('agent')

  // The AI panel stays narrow until there is a conversation (layout-store dockSizes).
  const chatEmpty = useAgentStore((s) => selectActiveThread(s).items.length === 0)
  useLayoutEffect(() => layoutStore.getState().setAgentEmpty(chatEmpty), [chatEmpty])

  const axis = useDockAxis({ orientation: 'horizontal', centerId: 'center', centerMin: VIEWPORT_MIN_WIDTH, sides })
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
        {panels.hierarchy ? (
          <SidePanel id="hierarchy" name="Objects" inert={covered}>
            <HierarchyPanel />
          </SidePanel>
        ) : null}
        {panels.hierarchy ? <DockSeparator orientation="horizontal" resets="hierarchy" /> : null}
        <Panel id="center" minSize={VIEWPORT_MIN_WIDTH} style={{ overflow: 'hidden' }}>
          <div className="h-full w-full" inert={covered}>
            <CenterColumn bottom={panels.bottom} />
          </div>
        </Panel>
        {panels.inspector ? <DockSeparator orientation="horizontal" resets="inspector" /> : null}
        {panels.inspector ? (
          <SidePanel id="inspector" name="Inspector" inert={covered}>
            <InspectorPanel />
          </SidePanel>
        ) : null}
        {panels.agent ? <DockSeparator orientation="horizontal" resets="agent" /> : null}
        {panels.agent ? (
          <SidePanel id="agent" name="AI">
            <AgentPanel />
          </SidePanel>
        ) : null}
      </Group>
      {SCREENS.map((screen) =>
        screen.render && screen.id !== 'world' ? (
          <CoverScreen key={screen.id} id={screen.id}>
            <PanelBoundary name={screen.label}>{screen.render()}</PanelBoundary>
          </CoverScreen>
        ) : null,
      )}
    </div>
  )
}
