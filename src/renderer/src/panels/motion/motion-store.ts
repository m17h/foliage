/**
 * Shared motion in the editor: installed motion packs (from the main
 * process), the motion browser's open state, and writing a model's motion
 * sidecar (`<model>.motion.json`).
 */
import { create } from 'zustand'
import { parseSidecar, sidecarPathFor, sidecarText, type MotionPackInfo, type MotionSidecar } from '@shared/motion'
import { registerPreviewLibrary, type MotionLibrary } from '@runtime/render/models'
import { bridge } from '@/lib/bridge'
import { editorModelAssets } from '@/lib/model-assets'
import { projectFileUrl } from '@/lib/project-files'

interface PacksState {
  packs: MotionPackInfo[]
  loaded: boolean
  loading: boolean
  refresh(): Promise<MotionPackInfo[]>
}

export const usePacks = create<PacksState>((set, get) => ({
  packs: [],
  loaded: false,
  loading: false,
  async refresh() {
    if (!window.bridge) return []
    set({ loading: true })
    try {
      const packs = await bridge.invoke('motion:listPacks')
      set({ packs, loaded: true, loading: false })
      return packs
    } catch {
      set({ loading: false, loaded: true })
      return get().packs
    }
  },
}))

/** A pack file as a library, playable by reference on any model for previews (`pack:id/file#clip`). */
export async function packLibrary(id: string, file: string): Promise<MotionLibrary> {
  const library = await editorModelAssets().libraries.get(`pack:${id}/${file}`)
  registerPreviewLibrary(library)
  return library
}

/** A project library file loaded for previews and facts. */
export async function projectLibrary(path: string): Promise<MotionLibrary> {
  const library = await editorModelAssets().libraries.get(path)
  registerPreviewLibrary(library)
  return library
}

// --- browser -------------------------------------------------------------------------------

export interface MotionBrowserTarget {
  /** Entities whose model gets the chosen clip. */
  ids: readonly string[]
  /** Their model file (one file). */
  model: string
}

interface BrowserState {
  open: boolean
  target: MotionBrowserTarget | null
  show(target: MotionBrowserTarget): void
  close(): void
}

export const useMotionBrowser = create<BrowserState>((set) => ({
  open: false,
  target: null,
  show: (target) => set({ open: true, target }),
  close: () => set({ open: false }),
}))

// --- sidecar ----------------------------------------------------------------------------------

/** The model's sidecar as it is on disk now (empty settings when it has none). */
export async function readSidecar(model: string): Promise<{ sidecar: MotionSidecar; exists: boolean; error: string | null }> {
  const empty: MotionSidecar = { libraries: [], map: {}, retarget: {} }
  try {
    const response = await fetch(projectFileUrl(sidecarPathFor(model)), { cache: 'no-store' })
    if (response.status === 404) return { sidecar: empty, exists: false, error: null }
    if (!response.ok) return { sidecar: empty, exists: false, error: `HTTP ${response.status}` }
    const parsed = parseSidecar(await response.text())
    return parsed.ok ? { sidecar: parsed.sidecar, exists: true, error: null } : { sidecar: empty, exists: true, error: parsed.error }
  } catch {
    return { sidecar: empty, exists: false, error: null }
  }
}

/** Changes a model's sidecar (read, change, write). Refuses to replace a sidecar it can't read. */
export async function updateSidecar(model: string, change: (sidecar: MotionSidecar) => MotionSidecar): Promise<{ ok: true } | { ok: false; error: string }> {
  const current = await readSidecar(model)
  if (current.error) return { ok: false, error: `"${sidecarPathFor(model)}" can't be read (${current.error}); fix it first.` }
  const next = change(current.sidecar)
  const result = await bridge.invoke('project:writeFile', sidecarPathFor(model), sidecarText(next))
  return result.ok ? { ok: true } : { ok: false, error: result.error }
}

/** "assets/motion/quaternius-ual1.glb" -> "quaternius-ual1"; "pack:id/file.glb" -> "file". */
export function libraryLabel(path: string): string {
  const file = path.slice(path.lastIndexOf('/') + 1)
  return file.replace(/\.(glb|gltf)$/i, '')
}
