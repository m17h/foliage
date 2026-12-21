/**
 * Loads and caches glTF models (`.glb`, `.gltf` with its buffers and
 * textures), shared by the game runtime, the editor viewport, thumbnails and
 * the off-screen renderer. Mirrors the sprite assets:
 *
 *   const models = new ModelAssets({ url: (path) => projectFileUrl(path), onChange: redraw })
 *   const asset = models.get('assets/hero.glb')   // starts loading once
 *   asset.subscribe(() => ...)                      // loaded, failed or reloaded
 *   models.invalidate('assets/hero.png')            // a file changed: reloads what uses it
 *
 * Missing or broken files never throw: the asset ends in the `error` state
 * with a plain message (what is wrong and what to do), and views show the
 * error placeholder. Compressed files whose decoder is not available are
 * detected before parsing and explained the same way.
 */
import { LoadingManager, type AnimationClip, type Group } from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { normalizePath, resolveRelative } from './paths'
import { readGltfInfo, unsupportedMessage, type GltfInfo } from './gltf-info'
import { ModelTemplate } from './template'
import { MotionLibraries, ModelMotion, type MotionLibrary, type MotionReader } from './motion'
import { parseSidecar, sidecarPathFor, type MotionSidecar } from '@shared/motion'
import { animatorPathFor, parseAnimatorFile } from '@shared/animator'
import { isConvertibleModelPath } from '@shared/model-convert'
import { BUILTIN_MODELS, builtinModelBytes, heroPackAnimator, HERO_MOTION_PACKS, HERO_PACK_REPLACES, isBuiltinModel, parseHeroPath } from '@shared/hero3d'

// --- io ----------------------------------------------------------------------------------

/** How files are read. The default uses fetch; tests pass fakes. */
export interface ModelAssetIO {
  /** Bytes of a file. Rejects when it cannot be read (message: "file not found", ...). */
  fetchBinary(url: string): Promise<ArrayBuffer>
}

export const browserModelIO: ModelAssetIO = {
  async fetchBinary(url) {
    const response = await fetch(url, { cache: 'no-store' })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(response.status === 404 ? 'file not found' : `HTTP ${response.status}`)
    }
    return response.arrayBuffer()
  },
}

/**
 * Optional decoders for compressed glTF. Each one is set up on the loader
 * when present (and the matching extensions are then accepted).
 */
export interface ModelDecoders {
  /** Sets up a loader (e.g. `setMeshoptDecoder`, `setDRACOLoader`); returns the extensions it enables. */
  configure(loader: GLTFLoader): readonly string[]
}

let defaultDecoders: ModelDecoders | null = null

/** Decoders used by every ModelAssets created without its own (set once per page at startup). */
export function setDefaultModelDecoders(decoders: ModelDecoders | null): void {
  defaultDecoders = decoders
}

function withVersion(url: string, version: number): string {
  if (version === 0) return url
  return `${url}${url.includes('?') ? '&' : '?'}reload=${version}`
}

// --- assets ------------------------------------------------------------------------------

export type ModelAssetState = 'empty' | 'loading' | 'ready' | 'error'

export class ModelAsset {
  state: ModelAssetState = 'loading'
  /** Why loading failed (state `error`), in plain words. */
  error: string | null = null
  /** The loaded model; kept while a reload is in progress so views do not flash. */
  data: ModelTemplate | null = null
  /** File description (also available when the model itself could not be built). */
  info: GltfInfo | null = null
  /** Bumped every time `data` or `state` changes. */
  version = 0
  /** Files this asset was built from (the model and its external buffers and textures). */
  readonly files = new Set<string>()
  private readonly listeners = new Set<(asset: ModelAsset) => void>()

  constructor(readonly path: string) {
    this.files.add(path)
  }

  subscribe(fn: (asset: ModelAsset) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Replaces the data; the old template is disposed after listeners switched over. */
  setData(data: ModelTemplate | null, state: ModelAssetState, error: string | null): void {
    const old = this.data
    this.data = data
    this.state = state
    this.error = error
    this.version++
    for (const listener of [...this.listeners]) {
      try {
        listener(this)
      } catch {
        // A broken listener must not stop the others.
      }
    }
    if (old && old !== data) old.dispose()
  }

  dispose(): void {
    this.listeners.clear()
    this.data?.dispose()
    this.data = null
  }
}

export interface ModelAssetsOptions {
  /** URL of a project-relative file. */
  url(path: string): string
  io?: ModelAssetIO
  hasSidecar?(path: string): boolean
  decoders?: ModelDecoders | null
  onChange?(asset: ModelAsset): void
  onError?(asset: ModelAsset): void
  /** A loaded model has things that are ignored or approximated (cameras or lights in the file, several scenes), or its animation libraries have problems. */
  onProblems?(asset: ModelAsset, problems: readonly string[]): void
  /**
   * How animation library files are read (default: like models, through `url`).
   * The editor adds installed motion packs (`pack:` references) this way.
   */
  motionReader?: MotionReader
  /**
   * URL of a file of a bundled motion pack (the game page serves them), for
   * `pack:<id>/<file>` libraries with the default reader. Without it they are not read.
   */
  packUrl?(id: string, file: string): string
}

export class ModelAssets {
  private readonly cache = new Map<string, ModelAsset>()
  private readonly loads = new Map<ModelAsset, Promise<void>>()
  private readonly tokens = new Map<ModelAsset, number>()
  private reloads = 0
  private readonly io: ModelAssetIO
  private disposed = false
  /** Animation libraries shared by every model of this cache (see motion.ts). */
  readonly libraries: MotionLibraries

  constructor(private readonly options: ModelAssetsOptions) {
    this.io = options.io ?? browserModelIO
    this.libraries = new MotionLibraries(options.motionReader ?? ((path) => this.readDefault(path)))
  }

  /** Project files through `url`; `pack:<id>/<file>` through `packUrl` when there is one. */
  private async readDefault(path: string): Promise<Uint8Array | null> {
    if (!path.startsWith('pack:')) return this.readOptional(path, 0)
    const m = /^pack:([^/]+)\/(.+)$/.exec(path)
    if (!m || !this.options.packUrl) return null
    try {
      return new Uint8Array(await this.io.fetchBinary(this.options.packUrl(m[1]!, m[2]!)))
    } catch (error) {
      if (/not found|404/i.test(message(error))) return null
      throw error
    }
  }

  /** Bytes of a project file, or null when it does not exist. */
  private async readOptional(path: string, version: number): Promise<Uint8Array | null> {
    if (/\.(motion|animator)\.json$/i.test(path) && this.options.hasSidecar?.(path) === false) return null
    try {
      return new Uint8Array(await this.io.fetchBinary(withVersion(this.options.url(path), version)))
    } catch (error) {
      if (/not found|404/i.test(message(error))) return null
      throw error
    }
  }

  /** The asset of a project-relative model path; starts loading it the first time. */
  get(path: string): ModelAsset {
    const key = normalizePath(path) ?? path
    let asset = this.cache.get(key)
    if (!asset) {
      asset = new ModelAsset(key)
      this.cache.set(key, asset)
      this.load(asset)
    }
    return asset
  }

  /** The asset if it was requested before (does not start loading). */
  peek(path: string): ModelAsset | null {
    return this.cache.get(normalizePath(path) ?? path) ?? null
  }

  /** Resolves once every given asset finished loading (successfully or not), a reload that began meanwhile included. */
  async whenSettled(paths: Iterable<string>): Promise<void> {
    const settle = async (asset: ModelAsset) => {
      for (let load = this.loads.get(asset), last: Promise<void> | undefined; load && load !== last; last = load, load = this.loads.get(asset)) await load
    }
    await Promise.all([...paths].map((path) => settle(this.get(path))))
  }

  /** Reloads every model built from `path` (the model file, or a buffer or texture it uses). */
  invalidate(path: string): void {
    const key = normalizePath(path) ?? path
    this.libraries.invalidate(key)
    for (const asset of this.cache.values()) if (asset.files.has(key)) this.load(asset, ++this.reloads)
  }

  /** A folder came, went or was renamed: reloads the models with files in it, and no others. */
  invalidateFolder(path: string): void {
    const inside = `${normalizePath(path) ?? path}/`
    for (const asset of this.cache.values()) {
      const hit = [...asset.files].filter((file) => file.startsWith(inside))
      if (!hit.length) continue
      for (const file of hit) this.libraries.invalidate(file)
      this.load(asset, ++this.reloads)
    }
  }

  invalidateAll(): void {
    this.libraries.clear()
    for (const asset of this.cache.values()) this.load(asset, ++this.reloads)
  }

  private load(asset: ModelAsset, version = 0): void {
    if (this.disposed) return
    const token = (this.tokens.get(asset) ?? 0) + 1
    this.tokens.set(asset, token)
    if (!asset.data) {
      asset.state = 'loading'
      asset.version++
    }
    const run = this.build(asset.path, version).then((result) => {
      if (this.disposed || this.tokens.get(asset) !== token) {
        result.data?.dispose()
        return
      }
      asset.files.clear()
      asset.files.add(asset.path)
      for (const file of result.files) asset.files.add(file)
      asset.info = result.info
      if (result.data) {
        asset.setData(result.data, 'ready', null)
        const notes = [...(result.info?.notes ?? []), ...(result.data.motion?.problems ?? [])]
        if (notes.length) this.options.onProblems?.(asset, notes)
      } else {
        asset.setData(null, result.error === null ? 'empty' : 'error', result.error)
        if (result.error !== null) this.options.onError?.(asset)
      }
      this.options.onChange?.(asset)
    })
    this.loads.set(asset, run)
    void run.finally(() => {
      if (this.loads.get(asset) === run) this.loads.delete(asset)
    })
  }

  /** Reads and parses a model. Never rejects. */
  private async build(path: string, version: number): Promise<{ data: ModelTemplate | null; error: string | null; info: GltfInfo | null; files: string[] }> {
    const files: string[] = []
    let info: GltfInfo | null = null
    const fail = (error: string) => ({ data: null, error, info, files })
    if (!path) return { data: null, error: null, info, files }
    // Models the engine makes in code (builtin:hero): parsed like a file, nothing read from disk.
    const builtin = isBuiltinModel(path)
    let builtinBytes: Uint8Array | null = null
    if (builtin) {
      builtinBytes = builtinModelBytes(path)
      if (!builtinBytes) return fail(`"${path}" is not a built-in model. Built-in models: ${BUILTIN_MODELS.join(', ')}.`)
    }
    const lower = builtin ? '.glb' : path.toLowerCase()
    if (!lower.endsWith('.glb') && !lower.endsWith('.gltf')) {
      const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.')) : ''
      const hint = isConvertibleModelPath(lower)
        ? ` In the editor, ${ext.slice(1).toUpperCase()} files are converted to a .glb beside them through Foliage’s 3D tools (Settings → 3D tools): use that .glb. Or export glTF 2.0 (.glb) from a 3D program.`
        : ['.blend', '.stl', '.ply', '.usdz', '.3ds'].includes(ext)
          ? ` ${ext.slice(1).toUpperCase()} files can't be used directly: open it in Blender (free) and use File > Export > glTF 2.0 (.glb).`
          : ''
      return fail(`"${path}" is not a glTF model (.glb or .gltf).${hint}`)
    }
    let buffer: ArrayBuffer
    if (builtinBytes) buffer = builtinBytes.slice().buffer
    else {
      try {
        buffer = await this.io.fetchBinary(withVersion(this.options.url(path), version))
      } catch (error) {
        return fail(`Model "${path}" could not be read (${message(error)}).`)
      }
    }
    const bytes = new Uint8Array(buffer)
    const read = readGltfInfo(bytes)
    if (!read.ok) return fail(`"${path}" can't be shown: ${read.error}.`)
    info = read.info
    for (const uri of info.externalFiles) {
      const resolved = resolveRelative(path, uri)
      if (!resolved) return fail(`"${path}" refers to "${uri}", which is outside the project. Keep a .gltf file's .bin and textures in the project (or use a .glb).`)
      files.push(resolved)
    }
    const loader = new GLTFLoader(this.manager(path, version))
    const decoders = this.options.decoders === undefined ? defaultDecoders : this.options.decoders
    const enabled = new Set(decoders?.configure(loader) ?? [])
    const unsupported = unsupportedMessage(path, info.extensionsRequired, enabled)
    if (unsupported) return fail(unsupported)
    let gltf: GLTF
    try {
      gltf = await loader.parseAsync(buffer, '')
    } catch (error) {
      const text = message(error)
      const missing = files.find((file) => text.includes(file.split('/').pop() ?? '\u0000'))
      if (missing) return fail(`Model "${path}" needs "${missing}", which could not be loaded. Keep it next to the .gltf file with the same name.`)
      return fail(`Model "${path}" could not be loaded: ${text}.`)
    }
    const scene: Group | undefined = gltf.scene ?? gltf.scenes?.[0]
    if (!scene) return fail(`Model "${path}" has no scene to show.`)
    let animations: AnimationClip[] = gltf.animations ?? []
    // The built-in hero moves with the bundled pack clips where they have one (its own clips are the fallback).
    const packs = builtin ? await this.heroPacks() : []
    const packHas = (name: string) => packs.some((l) => l.clips.some((c) => c.name === name))
    if (packs.length) animations = animations.filter((clip) => !packHas(HERO_PACK_REPLACES[clip.name] ?? '\u0000'))
    markPrimitives(gltf)
    const template = new ModelTemplate({ scene, animations, info })
    if (packs.length) template.animatorFile = heroPackAnimator(packHas)
    if (builtin && parseHeroPath(path)?.sword) template.bladeBone = 'hand_r'
    template.attachMotion(builtin
      ? new ModelMotion(template.scene, null, packs, [], new Set(template.ownClipInfo.map((c) => c.name)))
      : await this.motionFor(path, template, version, files))
    if (this.disposed) template.dispose()
    return { data: template, error: null, info, files }
  }

  /** The bundled packs the built-in hero takes its clips from (those that could be read). */
  private async heroPacks(): Promise<MotionLibrary[]> {
    const out: MotionLibrary[] = []
    for (const path of HERO_MOTION_PACKS) {
      const library = await this.libraries.get(path)
      if (library.source) out.push(library)
    }
    return out
  }

  /** Reads the model's motion sidecar and the libraries it lists (shared with other models). */
  private async motionFor(path: string, template: ModelTemplate, version: number, files: string[]): Promise<ModelMotion> {
    const sidecarPath = sidecarPathFor(path)
    files.push(sidecarPath)
    const problems: string[] = []
    let sidecar: MotionSidecar | null = null
    let bytes: Uint8Array | null = null
    try {
      bytes = await this.readOptional(sidecarPath, version)
    } catch (error) {
      problems.push(`"${sidecarPath}" could not be read (${message(error)})`)
    }
    if (bytes) {
      const parsed = parseSidecar(new TextDecoder().decode(bytes))
      if (parsed.ok) sidecar = parsed.sidecar
      else problems.push(`"${sidecarPath}" can't be used: ${parsed.error}`)
    }
    const libraries: MotionLibrary[] = []
    for (const raw of sidecar?.libraries ?? []) {
      const libraryPath = raw.startsWith('pack:') ? raw : normalizePath(raw)
      if (!libraryPath) {
        problems.push(`animation library "${raw}" is outside the project`)
        continue
      }
      if (libraryPath.startsWith('pack:')) problems.push(`"${raw}" is an installed motion pack, not a project file: use its clips from the motion browser so they are copied into the project`)
      const library = await this.libraries.get(libraryPath)
      for (const file of library.files) files.push(file)
      if (library.error) problems.push(`animation library ${library.error}`)
      if (library.source) libraries.push(library)
    }
    // The character animator's overrides (`<model>.animator.json`), when there are any.
    const animatorPath = animatorPathFor(path)
    files.push(animatorPath)
    template.animatorFile = null
    try {
      const text = await this.readOptional(animatorPath, version)
      if (text) {
        const parsed = parseAnimatorFile(new TextDecoder().decode(text))
        if (parsed.ok) template.animatorFile = parsed.file
        else problems.push(`"${animatorPath}" can't be used: ${parsed.error}`)
      }
    } catch (error) {
      problems.push(`"${animatorPath}" could not be read (${message(error)})`)
    }
    return new ModelMotion(template.scene, sidecar, libraries, problems, new Set(template.ownClipInfo.map((c) => c.name)))
  }

  /** Resolves a .gltf file's relative buffer and image URIs against the model's folder, with the reload version. */
  private manager(path: string, version: number): LoadingManager {
    const manager = new LoadingManager()
    manager.setURLModifier((url) => {
      if (/^(data|blob|https?|age-game):/i.test(url)) return url
      const resolved = resolveRelative(path, decodeURIComponentSafe(url))
      return resolved ? withVersion(this.options.url(resolved), version) : url
    })
    return manager
  }

  dispose(): void {
    this.disposed = true
    for (const asset of this.cache.values()) asset.dispose()
    this.cache.clear()
  }
}

/** Marks the meshes the loader makes for one mesh with several materials, so they count as one part (parts.ts). */
function markPrimitives(gltf: GLTF): void {
  const of = gltf.parser?.associations as Map<unknown, { meshes?: number; primitives?: number }> | undefined
  gltf.scene?.traverse((object) => {
    if (!(object as { isMesh?: boolean }).isMesh || !object.parent) return
    const mesh = of?.get(object)
    const holder = of?.get(object.parent)
    if (mesh?.primitives !== undefined && mesh.meshes !== undefined && holder?.meshes === mesh.meshes && holder.primitives === undefined) object.userData.modelPrimitive = true
  })
}

function decodeURIComponentSafe(uri: string): string {
  try {
    return decodeURIComponent(uri)
  } catch {
    return uri
  }
}

function message(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^THREE\.GLTFLoader:\s*/, '')
}
