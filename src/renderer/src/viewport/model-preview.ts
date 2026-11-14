/**
 * Which models play their animation in the viewport right now (the
 * inspector's preview button). Previews never change the scene document:
 * when one ends, the model shows its animation's first frame again.
 */
import { create } from 'zustand'

interface ModelPreviewState {
  /** Entity ids whose models are previewing. */
  ids: readonly string[]
  /** Clip previewed instead of the component's animation (the motion browser), by entity id. */
  clips: Readonly<Record<string, string>>
  /** Previews another clip (a name or a `library#clip` reference) on an entity's model. */
  play(id: string, clip: string): void
  toggle(id: string): void
  set(id: string, on: boolean): void
  /** Ends every preview. */
  clear(): void
}

export const modelPreviewStore = create<ModelPreviewState>((set, get) => ({
  ids: [],
  clips: {},
  play: (id, clip) => set((s) => ({ ids: s.ids.includes(id) ? s.ids : [...s.ids, id], clips: { ...s.clips, [id]: clip } })),
  toggle: (id) => get().set(id, !get().ids.includes(id)),
  set: (id, on) =>
    set((s) => {
      const has = s.ids.includes(id)
      if (on === has && !(!on && s.clips[id])) return s
      const clips = { ...s.clips }
      if (!on) delete clips[id]
      return { ids: on ? (has ? s.ids : [...s.ids, id]) : s.ids.filter((x) => x !== id), clips }
    }),
  clear: () => set((s) => (s.ids.length ? { ids: [], clips: {} } : s)),
}))

export const useModelPreview = modelPreviewStore
