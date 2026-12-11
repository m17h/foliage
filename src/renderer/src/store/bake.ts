/**
 * State of pixel-art bakes ("3D to pixel art"): the status of every recipe
 * in the project (baking in the background, done, failed) and the bake
 * screen's session (which model or recipe it shows, the draft recipe, the
 * preview). The work itself is in `@/bake/controller`.
 */
import { create } from 'zustand'
import type { BakeRecipe } from '@shared/bake'

export interface BakeFacts {
  frameWidth: number
  frameHeight: number
  /** Sheet image size. */
  width: number
  height: number
  colors: number
  animations: number
  directions: string[]
  mirrored: string[]
  drawings: number
  flickerFound: number
  flickerRepaired: number
  /** Worst boil of any sequence, percent of pixels per frame step. */
  worstBoil: number
  staleFixes: number
  thinParts: string[]
  symmetric: boolean
  ms: number
}

/** One gear layer of a recipe (docs/design/2026-12-10-baked-gear.md). */
export interface GearLayerStatus {
  slot: string
  item: string
  state: 'ready' | 'waiting' | 'baking' | 'error'
  error?: string
  /** Drawings where the item shows, of all drawings. */
  shown?: number
  drawings?: number
}

export interface RecipeStatus {
  path: string
  state: 'queued' | 'baking' | 'done' | 'error'
  /** Progress while baking. */
  done: number
  total: number
  label: string
  error: string | null
  warnings: string[]
  facts: BakeFacts | null
  /** When the last bake finished (ms since epoch). */
  at: number
  /** Gear layers baked for this character. */
  gear?: GearLayerStatus[]
}

export interface BakeSession {
  /** Bumps on every open request (same model again re-focuses). */
  request: number
  modelPath: string
  /** The recipe file once it exists (null: not created yet, nothing written). */
  recipePath: string | null
  draft: BakeRecipe
  /** Animation and direction shown in the preview. */
  animation: string | null
  direction: string
  /** Entities to swap to the sprite after creating (the selected 3D entity). */
  entityIds: string[]
  /** Gear tried on in the preview: slot -> "table/id" (not saved). */
  wearing?: Record<string, string>
}

interface BakeState {
  statuses: Record<string, RecipeStatus>
  session: BakeSession | null
  setStatus(path: string, patch: Partial<RecipeStatus>): void
  clearStatus(path: string): void
  setSession(session: BakeSession | null): void
  patchSession(patch: Partial<BakeSession>): void
}

export const useBakeStore = create<BakeState>((set) => ({
  statuses: {},
  session: null,
  setStatus: (path, patch) =>
    set((s) => ({
      statuses: {
        ...s.statuses,
        [path]: { path, state: 'queued', done: 0, total: 0, label: '', error: null, warnings: [], facts: null, at: 0, ...s.statuses[path], ...patch },
      },
    })),
  clearStatus: (path) =>
    set((s) => {
      const next = { ...s.statuses }
      delete next[path]
      return { statuses: next }
    }),
  setSession: (session) => set({ session }),
  patchSession: (patch) => set((s) => (s.session ? { session: { ...s.session, ...patch } } : {})),
}))

export const bakeStore = useBakeStore
