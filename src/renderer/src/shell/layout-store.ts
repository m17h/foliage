/**
 * Dock layout state owned by the shell: pixel sizes of the side panels and
 * the bottom panel (persisted), plus panel visibility persistence for the
 * editor store's `panels` map.
 *
 * Sizes are stored in pixels, not percentages, so panels keep their width
 * across window sizes and when other panels are shown or hidden. The center
 * column (viewport) always takes the remaining space.
 *
 * Room for the world: the bottom dock starts closed (store/editor.ts
 * DEFAULT_PANELS), the AI panel stays narrow while its chat is empty (until the
 * user drags it), and "Hide all panels" (F11) hides every panel and brings the
 * exact layout back when pressed again.
 *
 * localStorage keys:
 *   foliage.shell.layout.v1   { sizes: { hierarchy, inspector, agent, bottom }, agentResized?: boolean }
 *   foliage.shell.panels.v1   { hierarchy, inspector, bottom, agent } (booleans; while the world is
 *                             in focus, the layout to come back to, so a restart never starts empty)
 *   foliage.shell.bottomTab.v1  "assets" | "console" ("code" is saved but restored as "assets")
 *   foliage.shell.layoutDefaults  "2" once a layout saved with the old defaults has moved to the new ones
 * (Keys saved under the product's old name are copied over by lib/storage-migration.ts.)
 */
import { create } from 'zustand'
import { BOTTOM_TABS, DEFAULT_PANELS, PANEL_IDS, editorStore, type BottomTab, type PanelId } from '@/store/editor'
import { DEV_HOOKS } from '@/lib/dev-hooks'

export type DockPanelId = PanelId

export interface DockSpec {
  /** Factory size in pixels (double-click on a divider restores it). */
  defaultSize: number
  minSize: number
  maxSize: number
}

export const DOCK_SPECS: Record<DockPanelId, DockSpec> = {
  hierarchy: { defaultSize: 232, minSize: 168, maxSize: 520 },
  inspector: { defaultSize: 288, minSize: 228, maxSize: 600 },
  // The width once a conversation exists; an empty chat uses AGENT_EMPTY_WIDTH.
  agent: { defaultSize: 400, minSize: 260, maxSize: 760 },
  bottom: { defaultSize: 216, minSize: 120, maxSize: 640 },
}

/** Width of the AI panel while its chat is empty and the user has not sized it by hand. */
export const AGENT_EMPTY_WIDTH = 272

/** Factory sizes before the viewport got its room back; a layout saved with exactly these moves to the new defaults once. */
export const OLD_DEFAULT_SIZES: Readonly<Record<DockPanelId, number>> = { hierarchy: 248, inspector: 300, agent: 400, bottom: 216 }

/** The viewport is never squeezed below this. */
export const VIEWPORT_MIN_WIDTH = 320
export const VIEWPORT_MIN_HEIGHT = 200

const LAYOUT_KEY = 'foliage.shell.layout.v1'
const PANELS_KEY = 'foliage.shell.panels.v1'
const BOTTOM_TAB_KEY = 'foliage.shell.bottomTab.v1'
const DEFAULTS_KEY = 'foliage.shell.layoutDefaults'

type Sizes = Record<DockPanelId, number>

const defaultSizes = (): Sizes => ({
  hierarchy: DOCK_SPECS.hierarchy.defaultSize,
  inspector: DOCK_SPECS.inspector.defaultSize,
  agent: DOCK_SPECS.agent.defaultSize,
  bottom: DOCK_SPECS.bottom.defaultSize,
})

const clampSize = (id: DockPanelId, px: number) => {
  const spec = DOCK_SPECS[id]
  return Math.round(Math.min(spec.maxSize, Math.max(spec.minSize, px)))
}

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>

/** `storage` defaults to localStorage, looked up inside the try (tests and workers run without one). */
function readJson(key: string, storage?: KeyValueStorage): unknown {
  try {
    return JSON.parse((storage ?? localStorage).getItem(key) ?? 'null')
  } catch {
    return null
  }
}

const sameRecord = (raw: unknown, expected: Readonly<Record<string, unknown>>) =>
  !!raw && typeof raw === 'object' && PANEL_IDS.every((id) => (raw as Record<string, unknown>)[id] === expected[id])

/**
 * Runs once per install: a layout saved with the old factory defaults (all four
 * panels shown; sizes 248/300/400/216) moves to the new ones (bottom dock closed,
 * the new sizes). Layouts the user changed are kept as they are.
 */
export function upgradeSavedLayout(given?: KeyValueStorage): void {
  try {
    const storage = given ?? localStorage
    if (storage.getItem(DEFAULTS_KEY) === '2') return
    const panels = readJson(PANELS_KEY, storage)
    if (sameRecord(panels, { hierarchy: true, inspector: true, bottom: true, agent: true })) {
      storage.setItem(PANELS_KEY, JSON.stringify({ ...(panels as object), bottom: DEFAULT_PANELS.bottom }))
    }
    const layout = readJson(LAYOUT_KEY, storage) as { sizes?: unknown } | null
    if (layout && typeof layout === 'object' && sameRecord(layout.sizes, OLD_DEFAULT_SIZES)) {
      storage.setItem(LAYOUT_KEY, JSON.stringify({ ...layout, sizes: defaultSizes() }))
    }
    storage.setItem(DEFAULTS_KEY, '2')
  } catch {
    /* storage unavailable: nothing saved to upgrade */
  }
}

/** The saved sizes (after the one-time upgrade above). Exported for tests. */
export function loadLayout(storage?: KeyValueStorage): { sizes: Sizes; agentResized: boolean } {
  upgradeSavedLayout(storage)
  const sizes = defaultSizes()
  const raw = readJson(LAYOUT_KEY, storage) as { sizes?: Partial<Record<string, unknown>>; agentResized?: unknown } | null
  if (raw && typeof raw === 'object' && raw.sizes && typeof raw.sizes === 'object') {
    for (const id of PANEL_IDS) {
      const value = raw.sizes[id]
      if (typeof value === 'number' && Number.isFinite(value)) sizes[id] = clampSize(id, value)
    }
  }
  return { sizes, agentResized: !!raw && typeof raw === 'object' && raw.agentResized === true }
}

interface LayoutState {
  sizes: Sizes
  setSizes(sizes: Partial<Sizes>): void
  /** Restores one panel (or all panels) to the factory size. */
  resetSize(id?: DockPanelId): void
  /** Incremented on resets so the dock re-applies sizes even when they are unchanged. */
  revision: number
  /** The AI chat has no conversation yet: the panel uses AGENT_EMPTY_WIDTH (see dockSizes). */
  agentEmpty: boolean
  /** The user has sized the AI panel by hand: it keeps that width, empty chat or not. */
  agentResized: boolean
  setAgentEmpty(empty: boolean): void
  /** While the world is in focus: the panels to show again. Null otherwise. */
  focusRestore: Record<PanelId, boolean> | null
}

const initial = loadLayout()

export const useLayoutStore = create<LayoutState>((set) => ({
  sizes: initial.sizes,
  agentResized: initial.agentResized,
  agentEmpty: true,
  focusRestore: null,
  revision: 0,
  setSizes(partial) {
    set((state) => {
      const sizes = { ...state.sizes }
      let changed = false
      for (const id of PANEL_IDS) {
        const value = partial[id]
        if (value === undefined) continue
        const next = clampSize(id, value)
        if (next !== sizes[id]) {
          sizes[id] = next
          changed = true
        }
      }
      if (!changed) return state
      // Sizing the AI panel by hand ends the narrow empty-chat width for good.
      return sizes.agent !== state.sizes.agent ? { sizes, agentResized: true } : { sizes }
    })
  },
  resetSize(id) {
    set((state) => ({
      sizes: id ? { ...state.sizes, [id]: DOCK_SPECS[id].defaultSize } : defaultSizes(),
      agentResized: id && id !== 'agent' ? state.agentResized : false,
      revision: state.revision + 1,
    }))
  },
  setAgentEmpty(empty) {
    set((state) => {
      if (state.agentEmpty === empty) return state
      // Re-apply only when the width the dock should use changes.
      const widthChanges = dockSizes({ ...state, agentEmpty: empty }).agent !== dockSizes(state).agent
      return widthChanges ? { agentEmpty: empty, revision: state.revision + 1 } : { agentEmpty: empty }
    })
  },
}))

export const layoutStore = useLayoutStore

/** Pixel sizes the dock uses: the saved sizes, with the AI panel narrow while its chat is empty. */
export function dockSizes(state: Pick<LayoutState, 'sizes' | 'agentEmpty' | 'agentResized'>): Sizes {
  if (!state.agentEmpty || state.agentResized) return state.sizes
  return { ...state.sizes, agent: Math.min(state.sizes.agent, AGENT_EMPTY_WIDTH) }
}

/** Every panel is hidden by "Hide all panels". */
export const isWorldFocused = (state: Pick<LayoutState, 'focusRestore'> = layoutStore.getState()) => state.focusRestore !== null

const NO_PANELS: Record<PanelId, boolean> = { hierarchy: false, inspector: false, bottom: false, agent: false }

/**
 * "Hide all panels" (F11): hides every panel; pressing it again shows exactly
 * the panels that were showing (their sizes do not change while hidden). With
 * nothing showing and nothing to come back to, it shows the default layout.
 * Returns whether the world is now in focus.
 */
export function toggleWorldFocus(): boolean {
  const saved = layoutStore.getState().focusRestore
  if (saved) {
    layoutStore.setState({ focusRestore: null })
    editorStore.setState({ panels: { ...saved } })
    return false
  }
  const panels = editorStore.getState().panels
  if (!PANEL_IDS.some((id) => panels[id])) {
    editorStore.setState({ panels: { ...DEFAULT_PANELS } })
    return false
  }
  layoutStore.setState({ focusRestore: { ...panels } })
  editorStore.setState({ panels: { ...NO_PANELS } })
  return true
}

/** Forgets the layout "Hide all panels" would bring back (Reset panel layout does this). */
export function clearWorldFocus(): void {
  if (layoutStore.getState().focusRestore) layoutStore.setState({ focusRestore: null })
}

/**
 * Dev automation (`scripts/shot.mjs --eval`): sets panel sizes in pixels and
 * re-applies them, e.g. `window.__foliageLayout({ inspector: 240, bottom: 120 })`.
 */
declare global {
  interface Window {
    __foliageLayout?: (sizes: Partial<Record<DockPanelId, number>>) => void
  }
}
if (DEV_HOOKS && typeof window !== 'undefined') {
  window.__foliageLayout = (sizes) => {
    layoutStore.getState().setSizes(sizes)
    layoutStore.setState((state) => ({ revision: state.revision + 1 }))
  }
}

let started = false

/** Restores persisted panel visibility and starts saving layout and visibility. Idempotent. */
export function startLayoutPersistence(): void {
  if (started) return
  started = true

  const rawPanels = readJson(PANELS_KEY) as Partial<Record<string, unknown>> | null
  if (rawPanels && typeof rawPanels === 'object') {
    const editor = editorStore.getState()
    for (const id of PANEL_IDS) {
      const value = rawPanels[id]
      if (typeof value === 'boolean' && value !== editor.panels[id]) editor.setPanelVisible(id, value)
    }
  }

  const rawTab = readJson(BOTTOM_TAB_KEY)
  // The code view starts closed (no file open), so a saved "code" tab comes back as Assets.
  if ((BOTTOM_TABS as readonly unknown[]).includes(rawTab) && rawTab !== 'code' && rawTab !== 'sequence') editorStore.getState().setBottomTab(rawTab as BottomTab)

  // While the world is in focus, the layout saved is the one to come back to.
  const panelsToSave = () => layoutStore.getState().focusRestore ?? editorStore.getState().panels
  let savedPanels = panelsToSave()
  const savePanels = () => {
    const panels = panelsToSave()
    if (panels === savedPanels) return
    savedPanels = panels
    try {
      localStorage.setItem(PANELS_KEY, JSON.stringify(panels))
    } catch {
      /* storage full or unavailable: keep working without persistence */
    }
  }

  let savedTab = editorStore.getState().bottomTab
  editorStore.subscribe((state) => {
    if (state.bottomTab !== savedTab) {
      savedTab = state.bottomTab
      try {
        localStorage.setItem(BOTTOM_TAB_KEY, JSON.stringify(state.bottomTab))
      } catch {
        /* ignore */
      }
    }
    savePanels()
  })

  let savedSizes = layoutStore.getState().sizes
  let savedResized = layoutStore.getState().agentResized
  layoutStore.subscribe((state) => {
    savePanels()
    if (state.sizes === savedSizes && state.agentResized === savedResized) return
    savedSizes = state.sizes
    savedResized = state.agentResized
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify({ sizes: state.sizes, agentResized: state.agentResized }))
    } catch {
      /* ignore */
    }
  })
}

/**
 * Fits side panel sizes into `available` pixels while keeping at least
 * `centerMin` for the center. Panels shrink toward their minimum in
 * proportion to how much room they have above it.
 */
export function fitSizes(
  ids: readonly DockPanelId[],
  sizes: Sizes,
  available: number,
  centerMin: number,
): Partial<Sizes> {
  const out: Partial<Sizes> = {}
  for (const id of ids) out[id] = sizes[id]
  const budget = Math.max(0, available - centerMin)
  const total = ids.reduce((sum, id) => sum + sizes[id], 0)
  if (total <= budget) return out
  const deficit = total - budget
  const slack = ids.reduce((sum, id) => sum + Math.max(0, sizes[id] - DOCK_SPECS[id].minSize), 0)
  for (const id of ids) {
    const min = DOCK_SPECS[id].minSize
    const room = Math.max(0, sizes[id] - min)
    out[id] = slack > 0 ? Math.max(min, sizes[id] - (deficit * room) / slack) : min
  }
  return out
}
