/**
 * Editor store: tool modes and view options. Pure UI state, never saved into
 * scene files. Panel layout sizes are owned by the shell.
 */
import { create } from 'zustand'

export const TRANSFORM_TOOLS = ['select', 'move', 'rotate', 'scale'] as const
export type TransformTool = (typeof TRANSFORM_TOOLS)[number]
export type TransformSpace = 'world' | 'local'
export type ViewProjection = 'perspective' | 'orthographic'

export const PANEL_IDS = ['hierarchy', 'inspector', 'bottom', 'agent'] as const
export type PanelId = (typeof PANEL_IDS)[number]

/** Tabs of the bottom dock. */
export const BOTTOM_TABS = ['assets', 'console'] as const
export type BottomTab = (typeof BOTTOM_TABS)[number]

export interface EditorState {
  tool: TransformTool
  space: TransformSpace
  snapEnabled: boolean
  /** Snap increments: world units, degrees, scale factor. */
  snapMove: number
  snapRotate: number
  snapScale: number
  showGrid: boolean
  projection: ViewProjection
  panels: Record<PanelId, boolean>
  /** Active tab of the bottom dock (persisted by the shell). */
  bottomTab: BottomTab

  setTool(tool: TransformTool): void
  setSpace(space: TransformSpace): void
  toggleSpace(): void
  setSnapEnabled(enabled: boolean): void
  setSnap(values: Partial<Pick<EditorState, 'snapMove' | 'snapRotate' | 'snapScale'>>): void
  setShowGrid(show: boolean): void
  setProjection(projection: ViewProjection): void
  setPanelVisible(panel: PanelId, visible: boolean): void
  togglePanel(panel: PanelId): void
  setBottomTab(tab: BottomTab): void
  /** Shows the bottom dock with the given tab active. */
  showBottomTab(tab: BottomTab): void
}

export const useEditorStore = create<EditorState>((set) => ({
  tool: 'move',
  space: 'world',
  snapEnabled: false,
  snapMove: 0.5,
  snapRotate: 15,
  snapScale: 0.1,
  showGrid: true,
  projection: 'perspective',
  panels: { hierarchy: true, inspector: true, bottom: true, agent: true },
  bottomTab: 'assets',

  setTool: (tool) => set({ tool }),
  setSpace: (space) => set({ space }),
  toggleSpace: () => set((s) => ({ space: s.space === 'world' ? 'local' : 'world' })),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  setSnap: (values) => set(values),
  setShowGrid: (showGrid) => set({ showGrid }),
  setProjection: (projection) => set({ projection }),
  setPanelVisible: (panel, visible) => set((s) => ({ panels: { ...s.panels, [panel]: visible } })),
  togglePanel: (panel) => set((s) => ({ panels: { ...s.panels, [panel]: !s.panels[panel] } })),
  setBottomTab: (bottomTab) => set((s) => (s.bottomTab === bottomTab ? s : { bottomTab })),
  showBottomTab: (bottomTab) =>
    set((s) => (s.bottomTab === bottomTab && s.panels.bottom ? s : { bottomTab, panels: { ...s.panels, bottom: true } })),
}))

/** Non-React access to the editor store. */
export const editorStore = useEditorStore
