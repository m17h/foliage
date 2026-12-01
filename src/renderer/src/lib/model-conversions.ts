/**
 * FBX / OBJ / Collada files of the open project and the .glb each becomes
 * through Blender (converted in the main process: src/main/blender/converter.ts).
 * Assets shows how each one is doing; placing one places its .glb.
 */
import { create } from 'zustand'
import { isConvertibleModelPath, type ModelConversion, type ModelConversionsState } from '@shared/model-convert'
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'

interface ModelConversionsStore {
  state: ModelConversionsState | null
  load(): Promise<void>
  /** Converts now (`force`: again); resolves with how it went, null when the main process is unavailable. */
  convert(path: string, force?: boolean): Promise<ModelConversion | null>
}

let subscribed = false

export const useModelConversions = create<ModelConversionsStore>((set, get) => ({
  state: null,
  async load() {
    if (!subscribed) {
      subscribed = true
      bridge.on('models:conversionsChanged', (state) => set({ state }))
    }
    try {
      set({ state: await bridge.invoke('models:conversions') })
    } catch {
      /* the next change event fills it in */
    }
  },
  async convert(path, force) {
    if (!get().state) void get().load()
    try {
      return await bridge.invoke('models:convert', path, force ? { force: true } : undefined)
    } catch {
      return null
    }
  },
}))

/** The conversion of one source file (null when unknown). */
export function useModelConversion(path: string | null): ModelConversion | null {
  return useModelConversions((s) => (path ? (s.state?.items.find((i) => i.source === path) ?? null) : null))
}

/** The up-to-date .glb of a converted file, right now (null while converting, failed or unknown). */
export function convertedModelFor(path: string): string | null {
  const item = useModelConversions.getState().state?.items.find((i) => i.source === path)
  return item?.state === 'done' ? item.glb : null
}

/** A dragged FBX / OBJ / Collada file stands for its converted .glb (when there is one). */
export function withConvertedModel<T extends { path: string }>(payload: T | null): T | null {
  const glb = payload && isConvertibleModelPath(payload.path) ? convertedModelFor(payload.path) : null
  return payload && glb ? { ...payload, path: glb } : payload
}

/** For placing: a source becomes its .glb (now, or once converted); other paths are kept. Tells the user why a file can't be placed. */
export async function modelPathsForPlacing(paths: string[]): Promise<string[]> {
  const out: string[] = []
  for (const path of paths) {
    if (!isConvertibleModelPath(path)) { out.push(path); continue }
    const ready = convertedModelFor(path)
    if (ready) { out.push(ready); continue }
    const result = await useModelConversions.getState().convert(path)
    if (result?.state === 'done' && result.glb) out.push(result.glb)
    else toast.warning(`${path.split('/').pop()} can’t be placed yet`, { description: result?.message ?? 'It needs converting to glTF first.' })
  }
  return out
}
