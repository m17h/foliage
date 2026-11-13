/**
 * Shared state of the Assets panel that other parts of the editor need: the
 * folder it shows (Import… from the File menu imports there) and requests to
 * reveal files in it (after an import).
 */
import { create } from 'zustand'

export interface AssetsState {
  /** Project-relative folder shown in the panel ("" = project root). */
  folder: string
  /** Files to show and select; `id` changes with every request. */
  reveal: { id: number; folder: string; paths: string[] } | null
  setFolder(folder: string): void
  revealFiles(folder: string, paths: string[]): void
}

let nextReveal = 1

export const useAssetsStore = create<AssetsState>((set) => ({
  folder: '',
  reveal: null,
  setFolder: (folder) => set((s) => (s.folder === folder ? s : { folder })),
  revealFiles: (folder, paths) => set({ reveal: { id: nextReveal++, folder, paths } }),
}))

export const assetsStore = useAssetsStore
