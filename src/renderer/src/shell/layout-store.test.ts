import { beforeEach, describe, expect, it, vi } from 'vitest'

// The layout store reads localStorage when it loads; the command table imports the editor's stores.
vi.hoisted(() => {
  const store = new Map<string, string>()
  const g = globalThis as Record<string, unknown>
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  }
  g.window = Object.assign(globalThis, { bridge: { invoke: async () => null, on: () => () => {}, send: () => {} }, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {} }) })
})

import { DEFAULT_PANELS, editorStore, type PanelId } from '@/store/editor'
import {
  AGENT_EMPTY_WIDTH,
  DOCK_SPECS,
  OLD_DEFAULT_SIZES,
  clearWorldFocus,
  dockSizes,
  isWorldFocused,
  layoutStore,
  loadLayout,
  startLayoutPersistence,
  toggleWorldFocus,
  upgradeSavedLayout,
} from './layout-store'

const PANELS_KEY = 'foliage.shell.panels.v1'
const LAYOUT_KEY = 'foliage.shell.layout.v1'

function memoryStorage(entries: Record<string, unknown> = {}) {
  const map = new Map(Object.entries(entries).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]))
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) }
}

const ALL_SHOWN: Record<PanelId, boolean> = { hierarchy: true, inspector: true, bottom: true, agent: true }

describe('new layout defaults', () => {
  it('starts with the bottom dock closed and the other panels open', () => {
    expect(DEFAULT_PANELS).toEqual({ hierarchy: true, inspector: true, bottom: false, agent: true })
    expect(editorStore.getState().panels).toEqual(DEFAULT_PANELS)
  })

  it('keeps the AI panel narrow while its chat is empty', () => {
    const sizes = { ...OLD_DEFAULT_SIZES, hierarchy: DOCK_SPECS.hierarchy.defaultSize, inspector: DOCK_SPECS.inspector.defaultSize }
    expect(dockSizes({ sizes, agentEmpty: true, agentResized: false }).agent).toBe(AGENT_EMPTY_WIDTH)
    expect(dockSizes({ sizes, agentEmpty: false, agentResized: false }).agent).toBe(DOCK_SPECS.agent.defaultSize)
    // Sized by hand: that width stays, conversation or not.
    expect(dockSizes({ sizes: { ...sizes, agent: 340 }, agentEmpty: true, agentResized: true }).agent).toBe(340)
    // A hand-made width narrower than the empty-chat width is never widened.
    expect(dockSizes({ sizes: { ...sizes, agent: 262 }, agentEmpty: true, agentResized: false }).agent).toBe(262)
    expect(AGENT_EMPTY_WIDTH).toBeGreaterThanOrEqual(DOCK_SPECS.agent.minSize)
  })

  it('leaves the viewport at least half the width of a 1600 px window by default', () => {
    // Objects + Inspector + an empty AI panel and three 1 px dividers (45% of 1600x980 needs about 800 px).
    const sides = DOCK_SPECS.hierarchy.defaultSize + DOCK_SPECS.inspector.defaultSize + AGENT_EMPTY_WIDTH + 3
    expect(1600 - sides).toBeGreaterThanOrEqual(800)
  })

  it('marks the AI panel as sized by hand when it is dragged, until its size is reset', () => {
    layoutStore.getState().setSizes({ hierarchy: 260 })
    expect(layoutStore.getState().agentResized).toBe(false)
    layoutStore.getState().setSizes({ agent: 320 })
    expect(layoutStore.getState().agentResized).toBe(true)
    layoutStore.getState().resetSize('inspector')
    expect(layoutStore.getState().agentResized).toBe(true)
    layoutStore.getState().resetSize('agent')
    expect(layoutStore.getState().agentResized).toBe(false)
    layoutStore.getState().resetSize()
  })

  it('re-applies the dock when a conversation starts or the chat is cleared', () => {
    const before = layoutStore.getState().revision
    layoutStore.getState().setAgentEmpty(false)
    expect(layoutStore.getState().revision).toBe(before + 1)
    layoutStore.getState().setAgentEmpty(false)
    expect(layoutStore.getState().revision).toBe(before + 1)
    layoutStore.getState().setAgentEmpty(true)
    expect(layoutStore.getState().revision).toBe(before + 2)
  })
})

describe('saved layouts from before', () => {
  it('moves a layout saved with the old defaults to the new ones, once', () => {
    const storage = memoryStorage({ [PANELS_KEY]: ALL_SHOWN, [LAYOUT_KEY]: { sizes: OLD_DEFAULT_SIZES } })
    upgradeSavedLayout(storage)
    expect(JSON.parse(storage.map.get(PANELS_KEY)!)).toEqual({ ...ALL_SHOWN, bottom: false })
    expect(loadLayout(storage).sizes).toEqual({
      hierarchy: DOCK_SPECS.hierarchy.defaultSize,
      inspector: DOCK_SPECS.inspector.defaultSize,
      agent: DOCK_SPECS.agent.defaultSize,
      bottom: DOCK_SPECS.bottom.defaultSize,
    })
    // The user opens the bottom dock again: it stays open after later starts.
    storage.setItem(PANELS_KEY, JSON.stringify(ALL_SHOWN))
    upgradeSavedLayout(storage)
    expect(JSON.parse(storage.map.get(PANELS_KEY)!)).toEqual(ALL_SHOWN)
  })

  it('keeps layouts the user changed', () => {
    const panels = { hierarchy: false, inspector: true, bottom: true, agent: true }
    const sizes = { ...OLD_DEFAULT_SIZES, agent: 520 }
    const storage = memoryStorage({ [PANELS_KEY]: panels, [LAYOUT_KEY]: { sizes, agentResized: true } })
    upgradeSavedLayout(storage)
    expect(JSON.parse(storage.map.get(PANELS_KEY)!)).toEqual(panels)
    expect(loadLayout(storage)).toEqual({ sizes, agentResized: true })
  })

  it('leaves a fresh install alone', () => {
    const storage = memoryStorage()
    upgradeSavedLayout(storage)
    expect(storage.map.has(PANELS_KEY)).toBe(false)
    expect(loadLayout(storage).agentResized).toBe(false)
  })
})

describe('Hide all panels (focus the world)', () => {
  beforeEach(() => {
    clearWorldFocus()
    editorStore.setState({ panels: { ...DEFAULT_PANELS } })
  })

  it('hides every panel, then brings back exactly the layout that was showing', () => {
    const layout = { hierarchy: true, inspector: false, bottom: true, agent: true }
    editorStore.setState({ panels: { ...layout } })
    layoutStore.getState().setSizes({ hierarchy: 300, bottom: 180 })
    const sizes = layoutStore.getState().sizes

    expect(toggleWorldFocus()).toBe(true)
    expect(isWorldFocused()).toBe(true)
    expect(editorStore.getState().panels).toEqual({ hierarchy: false, inspector: false, bottom: false, agent: false })

    expect(toggleWorldFocus()).toBe(false)
    expect(isWorldFocused()).toBe(false)
    expect(editorStore.getState().panels).toEqual(layout)
    expect(layoutStore.getState().sizes).toEqual(sizes)
  })

  it('brings back the saved layout even after a panel was opened while focused', () => {
    toggleWorldFocus()
    editorStore.getState().setPanelVisible('agent', true)
    toggleWorldFocus()
    expect(editorStore.getState().panels).toEqual(DEFAULT_PANELS)
  })

  it('shows the default layout when every panel was already closed by hand', () => {
    editorStore.setState({ panels: { hierarchy: false, inspector: false, bottom: false, agent: false } })
    expect(toggleWorldFocus()).toBe(false)
    expect(editorStore.getState().panels).toEqual(DEFAULT_PANELS)
  })

  it('saves the layout to come back to, so a restart never starts with every panel hidden', () => {
    startLayoutPersistence()
    editorStore.setState({ panels: { ...ALL_SHOWN } })
    toggleWorldFocus()
    expect(JSON.parse(localStorage.getItem(PANELS_KEY)!)).toEqual(ALL_SHOWN)
    toggleWorldFocus()
    editorStore.getState().setPanelVisible('bottom', false)
    expect(JSON.parse(localStorage.getItem(PANELS_KEY)!)).toEqual({ ...ALL_SHOWN, bottom: false })
  })

  it('has its own keys: F11, and Ctrl/Cmd+Shift+F for keyboards whose F11 belongs to the system', async () => {
    const { COMMANDS } = await import('./commands')
    const { findConflicts } = await import('./shortcut-table')
    expect(COMMANDS['view.hidePanels'].keys).toEqual(['F11', 'Mod+Shift+F'])
    expect(COMMANDS['view.hidePanels'].category).toBe('View')
    const bindings = Object.entries(COMMANDS).map(([id, c]) => ({ id, keys: (c as { keys?: readonly string[] }).keys ?? [] }))
    expect(findConflicts(bindings)).toEqual([])
  })
})
