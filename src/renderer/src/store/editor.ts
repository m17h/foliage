/**
 * Editor store: tool modes and view options. Pure UI state, never saved into
 * scene files. Panel layout sizes are owned by the shell.
 */
import { create } from 'zustand'

export const TRANSFORM_TOOLS = ['select', 'move', 'rotate', 'scale'] as const
export type TransformTool = (typeof TRANSFORM_TOOLS)[number]
export type TransformSpace = 'world' | 'local'
export type ViewProjection = 'perspective' | 'orthographic'
/** `2d`: flat view of the XY plane along -Z (orthographic, no rotation); `3d`: free camera using `projection`. */
export type ViewMode = '3d' | '2d'
/** Unit of the 2D grid size: image pixels (resolved through the scene's pixels per unit) or world units. */
export type GridUnit = 'px' | 'm'

export const PANEL_IDS = ['hierarchy', 'inspector', 'bottom', 'agent'] as const
export type PanelId = (typeof PANEL_IDS)[number]

/**
 * Panels shown in a new layout. The bottom dock (Assets, Console) starts closed so the
 * world gets the room; it opens on demand (Ctrl+2, Ctrl+5, "Show console", a code problem).
 */
export const DEFAULT_PANELS: Readonly<Record<PanelId, boolean>> = { hierarchy: true, inspector: true, bottom: false, agent: true }

/** Tabs of the bottom dock. `code` (the code view, panels/code) shows only while a file is open in it; `sequence` (the timeline, sequences/) while a Sequence is open. */
export const BOTTOM_TABS = ['assets', 'console', 'code', 'sequence'] as const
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
  /** View of the open scene. The viewport sets it when a scene opens (remembered per scene for the session). */
  viewMode: ViewMode
  /** 2D grid cell size, in `grid2dUnit`. Shown by the 2D grid and used by 2D snapping and nudging. */
  grid2dSize: number
  grid2dUnit: GridUnit
  /** 2D view snapping (separate from 3D: pixel layouts want it on by default). Ctrl / Cmd inverts it while dragging. */
  snap2dEnabled: boolean
  /** While 2D snapping is on: snap to the grid, and to other objects' edges and centers (with guides). */
  snap2dGrid: boolean
  snap2dObjects: boolean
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
  setViewMode(mode: ViewMode): void
  setGrid2d(values: Partial<Pick<EditorState, 'grid2dSize' | 'grid2dUnit'>>): void
  setSnap2d(values: Partial<Pick<EditorState, 'snap2dEnabled' | 'snap2dGrid' | 'snap2dObjects'>>): void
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
  viewMode: '3d',
  grid2dSize: 16,
  grid2dUnit: 'px',
  snap2dEnabled: true,
  snap2dGrid: true,
  snap2dObjects: true,
  panels: { ...DEFAULT_PANELS },
  bottomTab: 'assets',

  setTool: (tool) => set({ tool }),
  setSpace: (space) => set({ space }),
  toggleSpace: () => set((s) => ({ space: s.space === 'world' ? 'local' : 'world' })),
  setSnapEnabled: (snapEnabled) => set({ snapEnabled }),
  setSnap: (values) => set(values),
  setShowGrid: (showGrid) => set({ showGrid }),
  setProjection: (projection) => set({ projection }),
  setViewMode: (viewMode) => set((s) => (s.viewMode === viewMode ? s : { viewMode })),
  setGrid2d: (values) =>
    set((s) => ({
      grid2dSize: values.grid2dSize !== undefined && values.grid2dSize > 0 ? values.grid2dSize : s.grid2dSize,
      grid2dUnit: values.grid2dUnit ?? s.grid2dUnit,
    })),
  setSnap2d: (values) => set(values),
  setPanelVisible: (panel, visible) => set((s) => ({ panels: { ...s.panels, [panel]: visible } })),
  togglePanel: (panel) => set((s) => ({ panels: { ...s.panels, [panel]: !s.panels[panel] } })),
  setBottomTab: (bottomTab) => set((s) => (s.bottomTab === bottomTab ? s : { bottomTab })),
  showBottomTab: (bottomTab) =>
    set((s) => (s.bottomTab === bottomTab && s.panels.bottom ? s : { bottomTab, panels: { ...s.panels, bottom: true } })),
}))

/** Non-React access to the editor store. */
export const editorStore = useEditorStore
