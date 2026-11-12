/**
 * Hierarchy expand/collapse state, kept in memory per scene path so switching
 * scenes and back restores the tree. Entities are expanded by default (we
 * store the collapsed ones), so hierarchies an agent builds show up open.
 */
import { create } from 'zustand'

const EMPTY: ReadonlySet<string> = new Set()

interface ExpandedState {
  collapsedByScene: Record<string, ReadonlySet<string>>
  setCollapsed(scene: string, ids: readonly string[], collapsed: boolean): void
  replace(scene: string, collapsed: ReadonlySet<string>): void
}

export const useExpandedStore = create<ExpandedState>((set) => ({
  collapsedByScene: {},
  setCollapsed(scene, ids, collapsed) {
    set((state) => {
      const current = state.collapsedByScene[scene] ?? EMPTY
      const changed = ids.filter((id) => current.has(id) !== collapsed)
      if (!changed.length) return state
      const next = new Set(current)
      for (const id of changed) {
        if (collapsed) next.add(id)
        else next.delete(id)
      }
      return { collapsedByScene: { ...state.collapsedByScene, [scene]: next } }
    })
  },
  replace(scene, collapsed) {
    set((state) => ({ collapsedByScene: { ...state.collapsedByScene, [scene]: collapsed } }))
  },
}))

export function useCollapsed(scene: string): ReadonlySet<string> {
  return useExpandedStore((s) => s.collapsedByScene[scene] ?? EMPTY)
}
