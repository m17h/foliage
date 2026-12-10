/**
 * The editor's one cache of glTF models (viewport, inspector, Assets
 * thumbnails), loaded from the open project and reloaded when a model file
 * (or a buffer or texture a .gltf uses) changes on disk.
 */
import { useEffect, useState } from 'react'
import { WebGLRenderer } from 'three'
import { GAME_ORIGIN } from '@shared/play'
import { benchModel, createModelDecoders, hashBytes, ModelAssets, ModelBaker, type BenchOptions, type BakeRequest, type ModelAsset, type RgbaImage } from '@runtime/render/models'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { bridge } from '@/lib/bridge'
import { projectFileUrl } from '@/lib/project-files'
import { projectStore } from '@/store/project'

let shared: ModelAssets | null = null
const listeners = new Set<(asset: ModelAsset) => void>()

/** The shared model cache (created on first use). */
export function editorModelAssets(): ModelAssets {
  if (shared) return shared
  const assets = new ModelAssets({
    url: (path) => projectFileUrl(path),
    // The engine's decoders, from the game origin like the game page uses them.
    decoders: createModelDecoders({ baseUrl: `${GAME_ORIGIN}/engine/decoders/`, renderer: detectionRenderer }),
    onChange: (asset) => {
      for (const listener of [...listeners]) listener(asset)
    },
    // Project files as usual; installed motion packs (`pack:<id>/<file>`) through the main process.
    motionReader: async (path) => {
      if (path.startsWith('pack:')) {
        const m = /^pack:([^/]+)\/(.+)$/.exec(path)
        if (!m || !window.bridge) return null
        return new Uint8Array(await bridge.invoke('motion:readPackFile', m[1]!, m[2]!))
      }
      try {
        const response = await fetch(projectFileUrl(path), { cache: 'no-store' })
        if (response.status === 404) return null
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return new Uint8Array(await response.arrayBuffer())
      } catch (error) {
        if (error instanceof TypeError) return null
        throw error
      }
    },
  })
  shared = assets
  if (DEV_HOOKS) installDevHook(assets)
  if (typeof window !== 'undefined' && window.bridge) {
    bridge.on('project:fileChanged', (event) => {
      if (event.isDirectory) assets.invalidateFolder(event.path)
      else assets.invalidate(event.path)
    })
  }
  projectStore.subscribe((state, prev) => {
    if (state.project?.path !== prev.project?.path) assets.invalidateAll()
  })
  return assets
}

/**
 * KTX2 textures are transcoded to a format the GPU takes: a short-lived
 * renderer tells which (every renderer of the editor runs on the same GPU).
 */
function detectionRenderer(): WebGLRenderer | null {
  try {
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')
    const renderer = new WebGLRenderer({ canvas: canvas as HTMLCanvasElement, antialias: false })
    // Detection reads the extensions now; the context is released right after.
    queueMicrotask(() => {
      renderer.dispose()
      renderer.forceContextLoss()
    })
    return renderer
  } catch {
    return null
  }
}

// --- dev hook ------------------------------------------------------------------------

function toDataUrl(image: RgbaImage): string {
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
  return canvas.toDataURL('image/png')
}

/**
 * `window.__foliageModels` (dev builds): the model cache, the off-screen test
 * bench (contact sheets as PNG data URLs, with timings) and a determinism check.
 */
function installDevHook(assets: ModelAssets): void {
  let baker: ModelBaker | null = null
  const load = async (path: string) => {
    await assets.whenSettled([path])
    const asset = assets.get(path)
    if (!asset.data) throw new Error(asset.error ?? `Model "${path}" did not load.`)
    return asset.data
  }
  ;(window as unknown as { __foliageModels: unknown }).__foliageModels = {
    assets,
    async bench(path: string, options: BenchOptions = {}) {
      baker ??= new ModelBaker()
      const result = benchModel(baker, await load(path), options)
      return { ...result, sheets: result.sheets.map((s) => ({ name: s.name, width: s.image.width, height: s.image.height, png: toDataUrl(s.image) })) }
    },
    /** Renders the same request twice (with other renders between) and compares every buffer. */
    async determinism(path: string, request: BakeRequest) {
      baker ??= new ModelBaker()
      const template = await load(path)
      const hash = () => {
        const b = baker!.render(template, request)
        return [b.ids, b.normalDepth, b.lightRest, b.albedo, b.lit].map((x) => (x ? hashBytes(x) : '-')).join(' ')
      }
      const a = hash()
      baker.render(template, { ...request, clip: null, view: { ...request.view, facing: (request.view.facing ?? 0) + 90 } })
      const b = hash()
      return { same: a === b, a, b }
    },
  }
}

/** Calls `fn` whenever a model finished loading, failed or reloaded. Returns an unsubscribe function. */
export function onModelAssetChange(fn: (asset: ModelAsset) => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export interface ModelAssetSnapshot {
  asset: ModelAsset | null
  state: ModelAsset['state']
  version: number
}

/** The asset of a model path, re-rendering when it loads or reloads. Null path: nothing. */
export function useModelAsset(path: string | null | undefined): ModelAssetSnapshot {
  const asset = path ? editorModelAssets().get(path) : null
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!asset) return
    return asset.subscribe(() => setTick((n) => n + 1))
  }, [asset])
  return { asset, state: asset?.state ?? 'empty', version: asset?.version ?? 0 }
}
