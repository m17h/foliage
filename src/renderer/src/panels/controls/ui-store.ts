/**
 * Transient state of the Controls screen: which action is selected or
 * hovered, which diagram part is hovered, which binding slot is listening,
 * and the controller family to label buttons with when none is connected.
 */
import { create } from 'zustand'
import { GAMEPAD_LAYOUTS, type GamepadLayout } from '@shared/controls'

const LAYOUT_KEY = 'foliage.controls.previewLayout'

function storedLayout(): GamepadLayout {
  try {
    const value = localStorage.getItem(LAYOUT_KEY)
    return (GAMEPAD_LAYOUTS as readonly string[]).includes(value ?? '') ? (value as GamepadLayout) : 'xbox'
  } catch {
    return 'xbox'
  }
}

export type ControlsHover =
  | { type: 'action'; id: string }
  /** Physical inputs (see `bindingSources`), e.g. a diagram part. */
  | { type: 'input'; sources: readonly string[] }
  | null

interface ControlsUiState {
  selected: string | null
  hover: ControlsHover
  /** Key of the listening binding slot, if any. */
  listening: string | null
  /** Family shown while no controller is connected. */
  previewLayout: GamepadLayout
  /** Action whose name field should start editing (just added). */
  editName: string | null
  select(id: string | null): void
  setHover(hover: ControlsHover): void
  setListening(key: string | null): void
  setPreviewLayout(layout: GamepadLayout): void
  setEditName(id: string | null): void
}

export const useControlsUi = create<ControlsUiState>((set) => ({
  selected: null,
  hover: null,
  listening: null,
  previewLayout: storedLayout(),
  editName: null,
  select: (selected) => set((s) => (s.selected === selected ? s : { selected })),
  setHover: (hover) =>
    set((s) => {
      if (s.hover === hover) return s
      if (s.hover && hover && s.hover.type === 'action' && hover.type === 'action' && s.hover.id === hover.id) return s
      return { hover }
    }),
  setListening: (listening) => set((s) => (s.listening === listening ? s : { listening })),
  setPreviewLayout: (previewLayout) => {
    try {
      localStorage.setItem(LAYOUT_KEY, previewLayout)
    } catch {
      /* storage unavailable */
    }
    set({ previewLayout })
  },
  setEditName: (editName) => set({ editName }),
}))

export const controlsUi = useControlsUi
