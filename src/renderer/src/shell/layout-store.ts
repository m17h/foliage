/**
 * Dock layout state owned by the shell: pixel sizes of the side panels and
 * the bottom panel (persisted), plus panel visibility persistence for the
 * editor store's `panels` map.
 *
 * Sizes are stored in pixels, not percentages, so panels keep their width
 * across window sizes and when other panels are shown or hidden. The center
 * column (viewport) always takes the remaining space.
 *
 * localStorage keys:
 *   foliage.shell.layout.v1   { sizes: { hierarchy, inspector, agent, bottom } }
 *   foliage.shell.panels.v1   { hierarchy, inspector, bottom, agent } (booleans)
 *   foliage.shell.bottomTab.v1  "assets" | "console"
 * (Keys saved under the product's old name are copied over by lib/storage-migration.ts.)
 */
import { create } from 'zustand'
import { BOTTOM_TABS, PANEL_IDS, editorStore, type BottomTab, type PanelId } from '@/store/editor'
import { DEV_HOOKS } from '@/lib/dev-hooks'

export type DockPanelId = PanelId

export interface DockSpec {
  /** Factory size in pixels (double-click on a divider restores it). */
  defaultSize: number
  minSize: number
  maxSize: number
}

export const DOCK_SPECS: Record<DockPanelId, DockSpec> = {
  hierarchy: { defaultSize: 248, minSize: 168, maxSize: 520 },
  inspector: { defaultSize: 300, minSize: 228, maxSize: 600 },
  agent: { defaultSize: 400, minSize: 300, maxSize: 760 },
  bottom: { defaultSize: 216, minSize: 120, maxSize: 640 },
}

/** The viewport is never squeezed below this. */
export const VIEWPORT_MIN_WIDTH = 320
export const VIEWPORT_MIN_HEIGHT = 200

const LAYOUT_KEY = 'foliage.shell.layout.v1'
const PANELS_KEY = 'foliage.shell.panels.v1'
const BOTTOM_TAB_KEY = 'foliage.shell.bottomTab.v1'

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

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

function loadSizes(): Sizes {
  const sizes = defaultSizes()
  const raw = readJson(LAYOUT_KEY) as { sizes?: Partial<Record<string, unknown>> } | null
  if (raw && typeof raw === 'object' && raw.sizes && typeof raw.sizes === 'object') {
    for (const id of PANEL_IDS) {
      const value = raw.sizes[id]
      if (typeof value === 'number' && Number.isFinite(value)) sizes[id] = clampSize(id, value)
    }
  }
  return sizes
}

interface LayoutState {
  sizes: Sizes
  setSizes(sizes: Partial<Sizes>): void
  /** Restores one panel (or all panels) to the factory size. */
  resetSize(id?: DockPanelId): void
  /** Incremented on resets so the dock re-applies sizes even when they are unchanged. */
  revision: number
}

export const useLayoutStore = create<LayoutState>((set) => ({
  sizes: loadSizes(),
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
      return changed ? { sizes } : state
    })
  },
  resetSize(id) {
    set((state) => ({
      sizes: id ? { ...state.sizes, [id]: DOCK_SPECS[id].defaultSize } : defaultSizes(),
      revision: state.revision + 1,
    }))
  },
}))

export const layoutStore = useLayoutStore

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
  if ((BOTTOM_TABS as readonly unknown[]).includes(rawTab)) editorStore.getState().setBottomTab(rawTab as BottomTab)

  let savedPanels = editorStore.getState().panels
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
    if (state.panels === savedPanels) return
    savedPanels = state.panels
    try {
      localStorage.setItem(PANELS_KEY, JSON.stringify(state.panels))
    } catch {
      /* storage full or unavailable: keep working without persistence */
    }
  })

  let savedSizes = layoutStore.getState().sizes
  layoutStore.subscribe((state) => {
    if (state.sizes === savedSizes) return
    savedSizes = state.sizes
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify({ sizes: state.sizes }))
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
