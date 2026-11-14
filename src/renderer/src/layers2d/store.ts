/**
 * Editor state of 2D layers: the active layer (where new things go), whether
 * the viewport previews parallax, and whether the Layers panel is open.
 * Nothing here is saved in the project; the preview switch is remembered.
 */
import { create } from 'zustand'
import { defaultLayerId, sceneLayers } from '@shared/layers2d/ops'
import { sceneStore, useSceneStore as sceneStoreUse } from '@/store/scene'
import { layersView, onLayersView } from './bridge'
import { setActiveLayerSource, setDocSource } from './placement'

const PREVIEW_KEY = 'foliage.layers2d.preview'

interface LayersState {
  /** Active layer per scene path. */
  active: Record<string, string>
  previewParallax: boolean
  open: boolean
  /** The layer whose settings are open (its fill and drift move in the view), or null. */
  editing: string | null
  setEditing(id: string | null): void
  setActive(id: string): void
  setPreviewParallax(on: boolean): void
  setOpen(open: boolean): void
}

const readPreview = () => {
  try {
    return localStorage.getItem(PREVIEW_KEY) !== '0'
  } catch {
    return true
  }
}

export const useLayersStore = create<LayersState>((set) => ({
  active: {},
  previewParallax: readPreview(),
  open: false,
  editing: null,
  setEditing(editing) {
    set({ editing })
  },
  setActive(id) {
    const path = sceneStore.getState().path ?? ''
    set((s) => ({ active: { ...s.active, [path]: id } }))
  },
  setPreviewParallax(on) {
    try {
      localStorage.setItem(PREVIEW_KEY, on ? '1' : '0')
    } catch {
      // Storage may be unavailable; the switch still works for this session.
    }
    set({ previewParallax: on })
  },
  setOpen(open) {
    set({ open })
  },
}))

/** The active layer of the open scene (a layer that exists), the default layer when none was chosen. */
export function activeLayerId(): string {
  const { doc, path } = sceneStore.getState()
  const layers = sceneLayers(doc)
  const chosen = useLayersStore.getState().active[path ?? '']
  return chosen && layers.some((l) => l.id === chosen) ? chosen : defaultLayerId(layers)
}

export function useActiveLayerId(): string {
  const chosen = useLayersStore((s) => s.active)
  const path = sceneStoreUse((s) => s.path ?? '')
  const ids = sceneStoreUse((s) => sceneLayers(s.doc).map((l) => l.id).join('\n'))
  const list = ids.split('\n')
  const id = chosen[path]
  return id && list.includes(id) ? id : defaultLayerId(list.map((x) => ({ id: x })))
}

function pushPreview(): void {
  const view = layersView()
  if (!view) return
  const on = useLayersStore.getState().previewParallax
  if (view.look.flat2d.previewParallax === on) return
  view.look.flat2d.previewParallax = on
  view.requestRender()
}

useLayersStore.subscribe(pushPreview)
setActiveLayerSource(() => activeLayerId())
setDocSource(() => sceneStore.getState().doc ?? null)
onLayersView(pushPreview)
