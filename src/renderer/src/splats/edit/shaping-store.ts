/**
 * The splat shaping tools' state: which splat, which tool, the brush size and
 * strength, and a pending selection (lasso or box) waiting for Delete, Hide
 * or Split off. The tools themselves are in tools.ts, the rail and bar in
 * ShapingOverlay.tsx.
 */
import { create } from 'zustand'
import type { EditShape } from '@shared/splat/edit-ops'
import { sceneStore } from '@/store/scene'
import { DEV_HOOKS } from '@/lib/dev-hooks'

export type ShapingTool = 'erase' | 'crop' | 'lasso' | 'clean' | 'unsolid' | 'blocker' | 'floor' | 'size'

export interface ShapingState {
  /** The splat object being shaped (null: the tools are put away). */
  id: string | null
  tool: ShapingTool
  /** Brush radius (m). */
  radius: number
  /** Clean-up strength (0..1). */
  strength: number
  /** A lasso or box selection waiting for what to do with it (file frame). */
  selection: EditShape[] | null
  /** Points clicked for real size (world). */
  points: [number, number, number][]
  /** Clean up: showing the splat without it (before) for comparing. */
  before: boolean
}

export const shapingStore = create<ShapingState>(() => ({ id: null, tool: 'erase', radius: 0.35, strength: 0.5, selection: null, points: [], before: false }))

/** Opens the shaping tools on a splat object (selects it). */
export function openSplatShaping(id: string, tool: ShapingTool = 'erase'): void {
  sceneStore.getState().select(id)
  shapingStore.setState({ id, tool, selection: null, points: [], before: false })
}

export function closeSplatShaping(): void {
  shapingStore.setState({ id: null, selection: null, points: [], before: false })
}

// Scripted checks (shot.mjs) open the tools through the dev hooks.
if (DEV_HOOKS && typeof window !== 'undefined') {
  const hooks = window as unknown as { __foliage?: Record<string, unknown> }
  queueMicrotask(() => {
    if (hooks.__foliage) hooks.__foliage.splatShaping = { store: shapingStore, open: openSplatShaping, close: closeSplatShaping }
  })
}
