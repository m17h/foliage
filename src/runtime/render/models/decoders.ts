/**
 * Decoders for compressed glTF, shared by every loader of a page:
 *
 *   meshopt  EXT_/KHR_meshopt_compression: a JavaScript module with its
 *            WebAssembly inside, bundled with the engine (works in Node too)
 *   Draco    KHR_draco_mesh_compression: three's DRACOLoader, its decoder
 *            (draco_wasm_wrapper.js + draco_decoder.wasm) fetched from
 *            `<baseUrl>draco/`, decoding in Web Workers
 *   KTX2     KHR_texture_basisu: three's KTX2Loader, the Basis transcoder
 *            from `<baseUrl>basis/`; needs a WebGL renderer once to learn
 *            which compressed texture formats the GPU takes
 *
 * `baseUrl` is the engine's decoder folder on the game origin
 * (`age-game://game/engine/decoders/`), the same for the game page and the
 * editor. Both pages allow WebAssembly (`'wasm-unsafe-eval'`) and blob: workers.
 */
import type { WebGLRenderer } from 'three'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import type { ModelDecoders } from './assets'

export interface ModelDecoderOptions {
  /** Folder URL with `draco/` and `basis/` (ending in "/"). Without it only meshopt is available. */
  baseUrl?: string | null
  /** A renderer to detect compressed texture support for KTX2 (any renderer of the same GPU). Without it KTX2 is not available. */
  renderer?: WebGLRenderer | (() => WebGLRenderer | null) | null
}

export interface DisposableModelDecoders extends ModelDecoders {
  dispose(): void
}

export const MESHOPT_EXTENSIONS = ['EXT_meshopt_compression', 'KHR_meshopt_compression'] as const

export function createModelDecoders(options: ModelDecoderOptions = {}): DisposableModelDecoders {
  let draco: DRACOLoader | null = null
  let ktx2: KTX2Loader | null = null
  let ktx2Failed = false
  const base = options.baseUrl ?? null
  return {
    configure(loader: GLTFLoader) {
      const enabled: string[] = []
      loader.setMeshoptDecoder(MeshoptDecoder)
      enabled.push(...MESHOPT_EXTENSIONS)
      if (base) {
        if (!draco) {
          draco = new DRACOLoader()
          draco.setDecoderPath(`${base}draco/`)
          draco.setWorkerLimit(2)
        }
        loader.setDRACOLoader(draco)
        enabled.push('KHR_draco_mesh_compression')
        if (!ktx2 && !ktx2Failed) {
          const renderer = typeof options.renderer === 'function' ? options.renderer() : options.renderer
          if (renderer) {
            try {
              ktx2 = new KTX2Loader().setTranscoderPath(`${base}basis/`).setWorkerLimit(1)
              ktx2.detectSupport(renderer)
            } catch {
              ktx2 = null
              ktx2Failed = true
            }
          }
        }
        if (ktx2) {
          loader.setKTX2Loader(ktx2)
          enabled.push('KHR_texture_basisu')
        }
      }
      return enabled
    },
    dispose() {
      draco?.dispose()
      ktx2?.dispose()
      draco = null
      ktx2 = null
    },
  }
}
