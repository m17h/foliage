/**
 * Painting a layer onto an object by hand: which object and which of its
 * paint channels the brush paints, and the brush settings. The object's
 * mask lives in `assets/paint/<scene>-<object>.paint.png` (its `surface.paint`);
 * each stroke is one undo step of the scene (the stroke count `rev` goes up;
 * undo steps the mask back, see paint-controller.ts).
 */
import { create } from 'zustand'
import { PAINT_FOLDER, PAINT_SUFFIX, type SurfaceComponent } from '@shared/surface/component'
import { findEntity, updateEntity } from '@shared/scene-ops'
import { sceneStore } from '@/store/scene'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { projectFileUrl } from '@/lib/project-files'
import { bytesToBase64 } from '@shared/pixel/base64'
import { SurfaceSystem } from '@runtime/render/surfaces/system'

export interface PaintTarget {
  entityId: string
  channel: number
}

export interface PaintBrush {
  /** World meters. */
  radius: number
  strength: number
  softness: number
  erase: boolean
}

interface PaintState extends PaintBrush {
  target: PaintTarget | null
  set(patch: Partial<PaintBrush>): void
  stop(): void
}

export const paintStore = create<PaintState>((set) => ({
  target: null,
  radius: 0.35,
  strength: 0.7,
  softness: 0.6,
  erase: false,
  set: (patch) => set(patch),
  stop: () => set({ target: null }),
}))

export const usePaintStore = paintStore

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'scene'
}

/** The mask file an object paints into (a new one when the object has none, or shares one with a copy of it). */
function maskFileFor(entityId: string): { file: string; copyFrom: string | null } | null {
  const { doc, path } = sceneStore.getState()
  if (!doc) return null
  const entity = findEntity(doc, entityId)
  if (!entity) return null
  const current = (entity.components.surface as SurfaceComponent | undefined)?.paint?.file
  const shared = current && doc.entities.some((e) => e.id !== entityId && (e.components.surface as SurfaceComponent | undefined)?.paint?.file === current)
  if (current && !shared) return { file: current, copyFrom: null }
  const scene = slug((path ?? doc.name ?? 'scene').replace(/^.*\//, '').replace(/\.scene\.json$/, ''))
  // A copy (duplicated, pasted, spawned from a reusable object) starts from the paint it shares.
  return { file: `${PAINT_FOLDER}/${scene}-${slug(entityId)}${PAINT_SUFFIX}`, copyFrom: current ?? null }
}

/** Copies a mask file's bytes to a new file (the copy keeps the paint, then goes its own way). */
async function copyMask(from: string, to: string): Promise<boolean> {
  try {
    const response = await fetch(projectFileUrl(from, Date.now()), { cache: 'no-store' })
    if (!response.ok) return false
    const result = await bridge.invoke('project:writeBytes', to, bytesToBase64(new Uint8Array(await response.arrayBuffer())))
    return result.ok
  } catch {
    return false
  }
}

/** Starts painting `channel` on an object (one undo step adds its mask when it has none). */
export function startPainting(entityId: string, channel: number): void {
  const store = sceneStore.getState()
  const entity = store.doc ? findEntity(store.doc, entityId) : undefined
  if (!entity) return
  if (!entity.components.mesh && !entity.components.model) {
    toast.warning('Only Shapes and models can be painted')
    return
  }
  const surface = (entity.components.surface as SurfaceComponent | undefined) ?? {}
  const mask = maskFileFor(entityId)
  if (!mask) return
  const { file, copyFrom } = mask
  const begin = () => {
    if (surface.paint?.file !== file) {
      sceneStore.getState().commit(`Start painting ${entity.name}`, (doc) => updateEntity(doc, entityId, { components: { surface: { ...surface, paint: { file, rev: copyFrom ? 1 : 0 } } } }))
    }
    paintStore.setState({ target: { entityId, channel }, erase: false })
  }
  if (copyFrom && copyFrom !== file) {
    // The copy's brush starts from the shared pixels right away; the file on disk follows.
    SurfaceSystem.editor?.copyPaint(copyFrom, file, 1)
    void copyMask(copyFrom, file).then((ok) => {
      if (!ok) toast.warning('The shared paint could not be copied; this object starts with a clean mask')
      begin()
    })
  } else begin()
}
