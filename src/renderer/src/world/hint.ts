/** A short line at the bottom of the viewport that teaches a modifier at the moment it is useful. */
import { create } from 'zustand'

export const hintStore = create<{ text: string | null; show(text: string): void; hide(): void }>((set) => ({
  text: null,
  show: (text) => set({ text }),
  hide: () => set({ text: null }),
}))
