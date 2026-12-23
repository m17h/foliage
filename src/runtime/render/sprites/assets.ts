/**
 * Loads and caches what sprites draw: plain images and sprite sheets
 * (`*.sprite.json`), their textures and the shared materials sprites use.
 *
 * `assets.get(path)` returns an asset at once and loads it in the background;
 * listeners (and the `onChange` option) hear when it finished, failed or was
 * reloaded, so an editor that redraws on demand knows when to draw.
 * `invalidate(path)` reloads every asset that uses the file (a sheet, or an
 * image or normal map a sheet points at). Missing or broken files never
 * throw: the asset ends in the `error` state with a message, and sprites show
 * the error placeholder.
 *
 * Materials are shared by every sprite of a sheet (per lit / unlit), so many
 * sprites cost one material; per-sprite data (frame, flips, tint, opacity)
 * lives in each sprite's own small geometry.
 */
import {
  DataTexture,
  DoubleSide,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NearestFilter,
  RGBAFormat,
  SRGBColorSpace,
  Vector3,
  type Material,
  type Texture,
} from 'three'
import {
  DEFAULT_PIXELS_PER_UNIT,
  frameIndex as sheetFrameIndex,
  isImagePath,
  isSpriteSheetPath,
  parseSpriteSheet,
  sheetFrames,
  SpriteSheetSchema,
  type FrameRect,
  type SpriteSheet,
} from '@shared/sprite'
import type { PixelImage } from '@shared/rig/image'
import { builtinSpriteSheet, isBuiltinSprite } from '@shared/character2d/placeholder'
import { KIT2D_SPRITE_PREFIX, kitSheetAsync, kitSpriteProblem, parseKitSprite } from '@shared/kit2d/catalog'
import { onPaletteChange } from '@shared/kit2d/palette'
import { resolveClip, type FrameUv, type ResolvedClip } from './math'
import { browserPixels, imageSource, isRigAssetKey, parseRigAssetKey, RigLibrary, type RigSheetInfo } from './rig'
import { forgetUnpacked, prepareSheet, rememberFile, unpack, type SpriteImage } from './textures'
import { lazyOpaque, type OpaqueRect } from './fit'
import { addSpriteDissolve } from './dissolve'
import { addSway } from './sway'
import { composeBakedGear, isBakedGearKey, parseBakedGearKey } from './baked-gear'

// --- paths -------------------------------------------------------------------------

/** Normalizes a project-relative path (forward slashes, no `.` or `..` parts). Null when it leaves the project. */
export function normalizePath(path: string): string | null {
  const out: string[] = []
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (out.length === 0) return null
      out.pop()
    } else out.push(part)
  }
  return out.join('/')
}

/** A path relative to the folder of `from` (a project-relative file path). */
export function resolveRelative(from: string, relativePath: string): string | null {
  const slash = from.lastIndexOf('/')
  const folder = slash >= 0 ? from.slice(0, slash + 1) : ''
  if (relativePath.startsWith('/')) return normalizePath(relativePath)
  return normalizePath(folder + relativePath)
}

// --- io ----------------------------------------------------------------------------

/** How files are read. The default uses fetch and <img>; tests pass fakes. */
export interface SpriteAssetIO {
  /** Text of a file (sprite sheets). Rejects when it cannot be read. */
  fetchText(url: string): Promise<string>
  /** A decoded image. Rejects when it cannot be loaded or decoded. */
  loadImage(url: string): Promise<SpriteImage>
  /** Pixels of an image (layered characters compose from them). Default: `loadImage` drawn into a canvas. */
  loadPixels?(url: string): Promise<PixelImage>
}

export const browserSpriteIO: SpriteAssetIO = {
  async fetchText(url) {
    const response = await fetch(url, { cache: 'no-store' })
    if (!response.ok) throw new Error(response.status === 404 ? 'file not found' : `HTTP ${response.status}`)
    return response.text()
  },
  async loadImage(url) {
    // The file itself, so that it can be unpacked in the background (textures.ts); an <img> when it cannot be read as one.
    const file = /^(data|blob):/.test(url) ? null : await fetch(url).then((r) => (r.ok ? r.blob() : null), () => null)
    if (!file) return loadElement(url)
    const local = URL.createObjectURL(file)
    try {
      const image = await loadElement(local)
      rememberFile(image, file)
      return image
    } finally {
      URL.revokeObjectURL(local)
    }
  },
}

function loadElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    // Served with CORS headers; anonymous lets the loader read pixels back.
    image.crossOrigin = 'anonymous'
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('file not found or not a valid image'))
    image.src = url
  })
}

function withVersion(url: string, version: number): string {
  if (version === 0) return url
  return `${url}${url.includes('?') ? '&' : '?'}reload=${version}`
}

// --- shared pixel snapping -----------------------------------------------------------

/**
 * Pixel snapping of `pixel` sprites (pixel-perfect cameras): x = on (1) / off
 * (0), y/z = drawing buffer size in device pixels. One per page; the game
 * renderer sets it every frame. Snapping applies to orthographic cameras only.
 */
export const spritePixelSnap = { value: new Vector3(0, 1, 1) }

/** Turns pixel snapping on or off for a drawing buffer of `width` x `height` device pixels. */
export function setSpritePixelSnap(enabled: boolean, width: number, height: number): void {
  spritePixelSnap.value.set(enabled ? 1 : 0, Math.max(1, width), Math.max(1, height))
}

const SNAP_CHUNK = /* glsl */ `#include <project_vertex>
if ( spriteSnap.x > 0.5 && projectionMatrix[ 3 ][ 3 ] == 1.0 ) {
	// Move the whole quad so its bottom-left corner lands on a screen pixel: art pixels
	// then cover whole screen pixels and never shimmer while things move.
	vec4 spriteCorner = projectionMatrix * modelViewMatrix * vec4( -0.5, -0.5, 0.0, 1.0 );
	vec2 spritePx = ( spriteCorner.xy * 0.5 + 0.5 ) * spriteSnap.yz;
	gl_Position.xy += ( floor( spritePx + 0.5 ) - spritePx ) / spriteSnap.yz * 2.0 * gl_Position.w;
}`

/**
 * Shader changes shared by sprite materials: pixel snapping for `pixel`
 * sheets, and for lit sprites no image-based lighting. (three applies
 * `scene.environment` at `scene.environmentIntensity` to every standard
 * material without its own envMap, whatever its `envMapIntensity`, which
 * would light a dark 2D scene like a photo studio.)
 */
function patchSpriteShader(material: Material, lit: boolean, pixelSnap: boolean): void {
  if (!lit && !pixelSnap) return
  material.onBeforeCompile = (shader) => {
    if (pixelSnap) {
      shader.uniforms.spriteSnap = spritePixelSnap
      shader.vertexShader = 'uniform vec3 spriteSnap;\n' + shader.vertexShader.replace('#include <project_vertex>', SNAP_CHUNK)
    }
    if (lit) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_maps>', '')
  }
  const key = `foliage-sprite${lit ? '-lit' : ''}${pixelSnap ? '-snap' : ''}`
  material.customProgramCacheKey = () => key
}

/** Below this alpha a sprite's pixels are not drawn at all (saves fill rate; shadows use it too). */
export const SPRITE_ALPHA_TEST = 0.004

/**
 * Materials for sprites. All sprites are drawn in three's transparent pass
 * (blended, depth-tested, no depth writes), sorted back to front by depth and
 * then by `order` (see `spriteDepthSort`). Opaque 3D meshes are drawn first
 * and hide sprites behind them; sprites blend over them. Soft, semi-transparent
 * edges blend correctly because sorting is per sprite.
 *
 *   unlit  MeshBasicMaterial, not tone mapped: an sRGB image comes out with
 *          exactly its drawn colors (pixel art palettes stay exact).
 *   lit    MeshStandardMaterial (rough, not metallic) shaded by the scene's
 *          lights and ambient light, with the sheet's normal map. The studio
 *          environment light meshes get is left out (see patchSpriteShader)
 *          so a dark 2D scene is lit by its own lights alone.
 * Tint and opacity come from the sprite's vertex colors.
 */
export function createSpriteMaterial(map: Texture | null, normalMap: Texture | null, lit: boolean, pixelSnap: boolean): Material {
  const common = {
    map,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    // three draws see-through double-sided things twice (back faces, then front) unless told not to.
    forceSinglePass: true,
    alphaTest: SPRITE_ALPHA_TEST,
  }
  const material = lit
    ? new MeshStandardMaterial({ ...common, normalMap, roughness: 1, metalness: 0 })
    : new MeshBasicMaterial({ ...common, toneMapped: false })
  patchSpriteShader(material, lit, pixelSnap)
  // A sprite can be eaten away (its `dissolve`): read per sprite from its geometry, nothing changes at amount 0.
  addSpriteDissolve(material, lit)
  // And sway in the wind (its `sway`, also per sprite from its geometry; nothing changes while it does not).
  addSway(material)
  material.name = lit ? 'SpriteLit' : 'Sprite'
  return material
}

// --- assets ------------------------------------------------------------------------

export type SpriteAssetState = 'empty' | 'loading' | 'ready' | 'error'

/** A loaded image or sprite sheet, ready to draw. */
export interface SpriteSheetData {
  /** The sheet as parsed (a plain image gets the defaults: whole image, 100 px per unit, smooth, centered pivot). */
  readonly sheet: SpriteSheet
  /** Project-relative paths of the image and normal map. */
  readonly imagePath: string
  readonly normalMapPath: string | null
  readonly imageWidth: number
  readonly imageHeight: number
  /** Frame rectangles in image pixels. */
  readonly frames: readonly FrameRect[]
  /** Texture coordinates of each frame. */
  readonly uvs: readonly FrameUv[]
  readonly clips: ReadonlyMap<string, ResolvedClip>
  readonly texture: Texture
  readonly normalTexture: Texture | null
  /** Things that are wrong but do not stop the sheet from drawing (bad animation frames, normal map size). */
  readonly problems: readonly string[]
  /** Frame index by index or name; -1 when it does not exist. */
  frameIndex(frame: number | string): number
  /** Set for layered characters (`*.rig.json`): events and part positions per frame. */
  readonly rig?: RigSheetInfo
  /** Each frame's non-transparent box (frame pixels), read on first call; null when the pixels cannot be read. For `auto` colliders (fit.ts). */
  readonly opaque?: () => readonly (OpaqueRect | null)[] | null
}

export class SpriteAsset {
  state: SpriteAssetState = 'loading'
  /** Why loading failed (state `error`). */
  error: string | null = null
  /** Current data; kept while a reload is in progress so sprites do not flash. */
  data: SpriteSheetData | null = null
  /** Bumped every time `data` or `state` changes. */
  version = 0
  /** Files this asset was built from (the sheet, its image and normal map). */
  readonly files = new Set<string>()
  private readonly listeners = new Set<(asset: SpriteAsset) => void>()
  private materials: { lit: Material | null; unlit: Material | null } = { lit: null, unlit: null }

  constructor(readonly path: string) {
    this.files.add(path)
  }

  /** Calls `fn` whenever the asset finished loading, failed or was reloaded. Returns an unsubscribe function. */
  subscribe(fn: (asset: SpriteAsset) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** The shared material for this sheet, or null until it is ready. */
  material(lit: boolean): Material | null {
    const data = this.data
    if (!data) return null
    const key = lit ? 'lit' : 'unlit'
    return (this.materials[key] ??= createSpriteMaterial(data.texture, lit ? data.normalTexture : null, lit, data.sheet.filter === 'pixel'))
  }

  /** Replaces the data (disposing the old textures and materials after listeners switched over). */
  setData(data: SpriteSheetData | null, state: SpriteAssetState, error: string | null): void {
    const old = this.data
    const oldMaterials = this.materials
    if (data !== old) this.materials = { lit: null, unlit: null }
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
    if (old && old !== data) {
      oldMaterials.lit?.dispose()
      oldMaterials.unlit?.dispose()
      old.texture.dispose()
      old.normalTexture?.dispose()
    }
  }

  dispose(): void {
    this.listeners.clear()
    this.materials.lit?.dispose()
    this.materials.unlit?.dispose()
    this.data?.texture.dispose()
    this.data?.normalTexture?.dispose()
    this.data = null
  }
}

export interface SpriteAssetsOptions {
  /** URL of a project-relative file. */
  url(path: string): string
  io?: SpriteAssetIO
  /** An asset finished loading, failed or was reloaded (redraw). */
  onChange?(asset: SpriteAsset): void
  /** An asset failed to load (`asset.error` says why). */
  onError?(asset: SpriteAsset): void
  /** A loaded sheet has problems that do not stop it from drawing. */
  onProblems?(asset: SpriteAsset, problems: readonly string[]): void
}

const PLAIN_IMAGE_SHEET = { filter: 'smooth', pivot: [0.5, 0.5], pixelsPerUnit: DEFAULT_PIXELS_PER_UNIT } as const

export class SpriteAssets {
  private readonly cache = new Map<string, SpriteAsset>()
  private readonly loads = new Map<SpriteAsset, Promise<void>>()
  private readonly tokens = new Map<SpriteAsset, number>()
  private reloads = 0
  private readonly io: SpriteAssetIO
  private placeholders: { empty: Material; error: Material; textures: Texture[] } | null = null
  private disposed = false
  private readonly rigs: RigLibrary
  private rigReload = 0

  constructor(private readonly options: SpriteAssetsOptions) {
    this.io = options.io ?? browserSpriteIO
    const io = this.io
    this.rigs = new RigLibrary({
      readText: (path) => io.fetchText(withVersion(options.url(path), this.rigReload)),
      readImage: (path) => {
        const url = withVersion(options.url(path), this.rigReload)
        return io.loadPixels ? io.loadPixels(url) : browserPixels(() => io.loadImage(url))
      },
    })
    // The game palette changed: the 2D kit's sprites are drawn again in its colors.
    this.stopPalette = onPaletteChange(() => this.invalidateBuiltinKit())
  }

  private readonly stopPalette: () => void

  /** Reloads every 2D kit sprite (`builtin:kit/...`): they are drawn in the game palette (kit2d/palette.ts). */
  invalidateBuiltinKit(): void {
    if (this.disposed) return
    for (const [key, asset] of this.cache) if (key.startsWith(KIT2D_SPRITE_PREFIX)) this.load(asset, ++this.reloads)
  }

  /** Normalised cache key of a path (layered-character keys keep their runtime changes). */
  private keyOf(path: string): string {
    if (isBakedGearKey(path)) {
      const at = path.indexOf('#gear=')
      return (normalizePath(path.slice(0, at)) ?? path.slice(0, at)) + path.slice(at)
    }
    if (isRigAssetKey(path) && path.includes('#rig=')) {
      const at = path.indexOf('#rig=')
      return (normalizePath(path.slice(0, at)) ?? path.slice(0, at)) + path.slice(at)
    }
    return normalizePath(path) ?? path
  }

  /** The asset for a project-relative image or sprite sheet path; starts loading it the first time. */
  get(path: string): SpriteAsset {
    const key = this.keyOf(path)
    let asset = this.cache.get(key)
    if (!asset) {
      asset = new SpriteAsset(key)
      this.cache.set(key, asset)
      this.load(asset)
    }
    return asset
  }

  /** Resolves once every given asset finished loading (successfully or not). */
  async whenSettled(paths: Iterable<string>): Promise<void> {
    const pending: Promise<void>[] = []
    for (const path of paths) {
      const asset = this.get(path)
      const load = this.loads.get(asset)
      if (load) pending.push(load)
    }
    await Promise.all(pending)
  }

  /** Reloads every asset built from `path` (a sheet, image or normal map that changed on disk). */
  invalidate(path: string): void {
    const key = normalizePath(path) ?? path
    this.rigs.forget(key)
    this.rigReload++
    for (const asset of this.cache.values()) {
      if (asset.files.has(key)) this.load(asset, ++this.reloads)
    }
  }

  /** A folder came, went or was renamed: reloads the assets with files in it, and no others. */
  invalidateFolder(path: string): void {
    const inside = `${normalizePath(path) ?? path}/`
    for (const asset of this.cache.values()) {
      const hit = [...asset.files].filter((file) => file.startsWith(inside))
      if (!hit.length) continue
      for (const file of hit) this.rigs.forget(file)
      this.rigReload++
      this.load(asset, ++this.reloads)
    }
  }

  /** Reloads everything. */
  invalidateAll(): void {
    this.rigs.clear()
    this.rigReload++
    for (const asset of this.cache.values()) this.load(asset, ++this.reloads)
  }

  /** Shared placeholder material: `empty` for sprites without an image, `error` for images that failed to load. */
  placeholder(kind: 'empty' | 'error'): Material {
    if (!this.placeholders) {
      const textures = [checkerTexture('#cfd3da', '#8f96a3', 0.55), checkerTexture('#ff2bd6', '#1b0f1a', 1)]
      this.placeholders = {
        empty: createSpriteMaterial(textures[0]!, null, false, false),
        error: createSpriteMaterial(textures[1]!, null, false, false),
        textures,
      }
    }
    return this.placeholders[kind]
  }

  private load(asset: SpriteAsset, version = 0): void {
    if (this.disposed) return
    const token = (this.tokens.get(asset) ?? 0) + 1
    this.tokens.set(asset, token)
    if (!asset.data) {
      asset.state = 'loading'
      asset.version++
    }
    const run = this.build(asset.path, version).then(
      (result) => {
        if (this.disposed || this.tokens.get(asset) !== token) {
          if (result.data) {
            result.data.texture.dispose()
            result.data.normalTexture?.dispose()
          }
          return
        }
        asset.files.clear()
        asset.files.add(asset.path)
        for (const file of result.files) asset.files.add(file)
        if (result.data) {
          asset.setData(result.data, 'ready', null)
          if (result.data.problems.length) this.options.onProblems?.(asset, result.data.problems)
        } else {
          asset.setData(null, result.error === null ? 'empty' : 'error', result.error)
          if (result.error !== null) this.options.onError?.(asset)
        }
        this.options.onChange?.(asset)
      },
    )
    this.loads.set(asset, run)
    void run.finally(() => {
      if (this.loads.get(asset) === run) this.loads.delete(asset)
    })
  }

  /** Reads and prepares a sheet or image. Never rejects. */
  private async build(path: string, version: number): Promise<{ data: SpriteSheetData | null; error: string | null; files: string[] }> {
    const files: string[] = []
    const fail = (error: string) => ({ data: null, error, files })
    if (!path) return { data: null, error: null, files }
    if (isBakedGearKey(path)) return this.buildBakedGear(path, version)
    if (isRigAssetKey(path)) return this.buildRig(path)
    if (isBuiltinSprite(path)) return this.buildBuiltin(path)
    const kitProblem = kitSpriteProblem(path)
    if (kitProblem) return fail(kitProblem)
    let sheet: SpriteSheet
    let imagePath: string
    let normalMapPath: string | null = null
    if (isSpriteSheetPath(path)) {
      let text: string
      try {
        text = await this.io.fetchText(withVersion(this.options.url(path), version))
      } catch (error) {
        return fail(`Sprite sheet "${path}" could not be read (${message(error)}).`)
      }
      const parsed = parseSpriteSheet(text)
      if (!parsed.ok) return fail(`Sprite sheet "${path}" is not valid:\n${parsed.error}`)
      sheet = parsed.sheet
      const image = resolveRelative(path, sheet.image)
      if (!image) return fail(`Sprite sheet "${path}": its image "${sheet.image}" is outside the project.`)
      imagePath = image
      if (sheet.normalMap) {
        normalMapPath = resolveRelative(path, sheet.normalMap)
        if (!normalMapPath) return fail(`Sprite sheet "${path}": its normal map "${sheet.normalMap}" is outside the project.`)
      }
    } else if (isImagePath(path)) {
      imagePath = path
      sheet = SpriteSheetSchema.parse({ image: path.slice(path.lastIndexOf('/') + 1), ...PLAIN_IMAGE_SHEET })
    } else {
      return fail(`"${path}" is not an image (.png, .jpg, .jpeg, .webp, .gif) or a sprite sheet (.sprite.json).`)
    }
    files.push(imagePath)
    if (normalMapPath) files.push(normalMapPath)

    // Start both requests together. A missing normal map is non-fatal even
    // when it rejects before the main image has finished decoding.
    const problems: string[] = []
    const load = async (file: string) => this.io.loadImage(withVersion(this.options.url(file), version))
    let image: SpriteImage
    let normal: SpriteImage | null
    try {
      const images = await Promise.all([
        load(imagePath),
        normalMapPath ? load(normalMapPath).catch((error) => {
          problems.push(`normal map "${normalMapPath}" could not be loaded (${message(error)}); the sprite is lit without it`)
          return null
        }) : null,
      ])
      image = images[0]
      normal = images[1]
    } catch (error) {
      const usedBy = imagePath === path ? '' : ` (used by "${path}")`
      return fail(`Image "${imagePath}"${usedBy} could not be loaded: ${message(error)}.`)
    }
    if (normal && (normal.width !== image.width || normal.height !== image.height)) {
      problems.push(`normal map "${normalMapPath}" is ${normal.width}x${normal.height} but the image is ${image.width}x${image.height}; the normal map is ignored`)
      normal = null
    }

    const frames = sheetFrames(sheet, image.width, image.height)
    if (frames.length === 0) return fail(`Sprite sheet "${path}": no frame fits in its ${image.width}x${image.height} image. Check frameWidth, frameHeight, margin and spacing.`)
    for (const [i, f] of frames.entries()) {
      if (f.x + f.width > image.width || f.y + f.height > image.height) {
        problems.push(`frame ${i} (${f.x}, ${f.y}, ${f.width}x${f.height}) goes past the ${image.width}x${image.height} image`)
      }
    }
    const lookup = (frame: number | string) => sheetFrameIndex(sheet, frame, frames.length)
    const clips = new Map<string, ResolvedClip>()
    for (const [name, clip] of Object.entries(sheet.animations)) {
      const resolved = resolveClip(name, clip, lookup, problems)
      if (resolved) clips.set(name, resolved)
      else problems.push(`animation "${name}" has no valid frames and is ignored`)
    }
    if (sheet.filter === 'smooth') await unpack([image, normal])
    const prepared = prepareSheet(image, normal, frames, sheet.filter)
    forgetUnpacked([image, normal])
    return {
      data: {
        sheet,
        imagePath,
        normalMapPath: prepared.normalTexture ? normalMapPath : null,
        imageWidth: image.width,
        imageHeight: image.height,
        frames,
        uvs: prepared.uvs,
        clips,
        texture: prepared.texture,
        normalTexture: prepared.normalTexture,
        problems,
        frameIndex: lookup,
        opaque: lazyOpaque(image, frames),
      },
      error: null,
      files,
    }
  }

  /** Pixels of a project image (for composing). */
  private pixels(path: string, version: number): Promise<PixelImage> {
    const url = withVersion(this.options.url(path), version)
    return this.io.loadPixels ? this.io.loadPixels(url) : browserPixels(() => this.io.loadImage(url))
  }

  /** A baked sheet wearing gear (baked-gear.ts): the sheet with its worn layers composed over it. Never rejects. */
  private async buildBakedGear(key: string, version: number): Promise<{ data: SpriteSheetData | null; error: string | null; files: string[] }> {
    const { path, worn } = parseBakedGearKey(key)
    const files: string[] = [path]
    const fail = (error: string) => ({ data: null, error, files })
    if (!isSpriteSheetPath(path)) return this.build(path, version)
    let sheet: SpriteSheet
    try {
      const parsed = parseSpriteSheet(await this.io.fetchText(withVersion(this.options.url(path), version)))
      if (!parsed.ok) return fail(`Sprite sheet "${path}" is not valid:
${parsed.error}`)
      sheet = parsed.sheet
    } catch (error) {
      return fail(`Sprite sheet "${path}" could not be read (${message(error)}).`)
    }
    const imagePath = resolveRelative(path, sheet.image)
    if (!imagePath) return fail(`Sprite sheet "${path}": its image "${sheet.image}" is outside the project.`)
    const normalMapPath = sheet.normalMap ? resolveRelative(path, sheet.normalMap) : null
    files.push(imagePath)
    if (normalMapPath) files.push(normalMapPath)
    let image: PixelImage
    try {
      image = await this.pixels(imagePath, version)
    } catch (error) {
      return fail(`Image "${imagePath}" (used by "${path}") could not be loaded: ${message(error)}.`)
    }
    let normal: PixelImage | null = null
    if (normalMapPath) normal = await this.pixels(normalMapPath, version).catch(() => null)
    if (normal && (normal.width !== image.width || normal.height !== image.height)) normal = null
    const composed = await composeBakedGear(path, image, normal, worn, {
      readText: (p) => this.io.fetchText(withVersion(this.options.url(p), version)),
      readPixels: (p) => this.pixels(p, version),
      resolve: resolveRelative,
    })
    files.push(...composed.files)
    const frames = sheetFrames(sheet, image.width, image.height)
    if (!frames.length) return fail(`Sprite sheet "${path}": no frame fits in its ${image.width}x${image.height} image.`)
    const problems = composed.problems.slice(0, 20)
    const lookup = (frame: number | string) => sheetFrameIndex(sheet, frame, frames.length)
    const clips = new Map<string, ResolvedClip>()
    for (const [name, clip] of Object.entries(sheet.animations)) {
      const resolved = resolveClip(name, clip, lookup, problems)
      if (resolved) clips.set(name, resolved)
    }
    const prepared = prepareSheet(imageSource(composed.image, sheet.filter), composed.normal ? imageSource(composed.normal, sheet.filter) : null, frames, sheet.filter)
    return {
      data: {
        sheet,
        imagePath,
        normalMapPath: prepared.normalTexture ? normalMapPath : null,
        imageWidth: image.width,
        imageHeight: image.height,
        frames,
        uvs: prepared.uvs,
        clips,
        texture: prepared.texture,
        normalTexture: prepared.normalTexture,
        problems,
        frameIndex: lookup,
        // Colliders fit the character, not what it holds.
        opaque: lazyOpaque(image, frames),
      },
      error: null,
      files,
    }
  }

  /** A sheet the engine draws itself (`builtin:sprout`, the built-in character). */
  private async buildBuiltin(path: string): Promise<{ data: SpriteSheetData | null; error: string | null; files: string[] }> {
    // 2D kit items are drawn on first use, off the current frame (a character takes a second or two).
    const kit = parseKitSprite(path)
    const built = kit ? await kitSheetAsync(kit).then((s) => ({ image: s.image, sheet: s.sheet, normal: s.normal })) : builtinSpriteSheet(path)
    if (!built) return { data: null, error: `"${path}" is not a built-in sprite.`, files: [] }
    const sheet = SpriteSheetSchema.parse(built.sheet)
    const frames = sheetFrames(sheet, built.image.width, built.image.height)
    const problems: string[] = []
    const lookup = (frame: number | string) => sheetFrameIndex(sheet, frame, frames.length)
    const clips = new Map<string, ResolvedClip>()
    for (const [name, clip] of Object.entries(sheet.animations)) {
      const resolved = resolveClip(name, clip, lookup, problems)
      if (resolved) clips.set(name, resolved)
    }
    const prepared = prepareSheet(imageSource(built.image, sheet.filter), built.normal ? imageSource(built.normal, sheet.filter) : null, frames, sheet.filter)
    return {
      data: { sheet, imagePath: path, normalMapPath: built.normal ? path : null, imageWidth: built.image.width, imageHeight: built.image.height, frames, uvs: prepared.uvs, clips, texture: prepared.texture, normalTexture: prepared.normalTexture, problems, frameIndex: lookup, opaque: lazyOpaque(built.image, frames) },
      error: null,
      files: [],
    }
  }

  /** Loads and composes a layered character into sheet data. Never rejects. */
  private async buildRig(key: string): Promise<{ data: SpriteSheetData | null; error: string | null; files: string[] }> {
    const { path } = parseRigAssetKey(key)
    let built: Awaited<ReturnType<RigLibrary['build']>>
    try {
      built = await this.rigs.build(key)
    } catch (error) {
      return { data: null, error: `Layered character "${path}" could not be loaded: ${message(error)}`, files: [path] }
    }
    const composed = built.info.composed
    const animations: SpriteSheet['animations'] = {}
    for (const [name, clip] of Object.entries(composed.clips)) animations[name] = { frames: clip.frames, fps: clip.fps, loop: clip.loop }
    const sheet = SpriteSheetSchema.parse({
      image: path.slice(path.lastIndexOf('/') + 1),
      pixelsPerUnit: composed.pixelsPerUnit,
      filter: composed.smooth ? 'smooth' : 'pixel',
      pivot: composed.pivot,
      frames: { type: 'grid', frameWidth: composed.frameWidth, frameHeight: composed.frameHeight, count: composed.frameCount },
      animations,
      ...(composed.directions.length ? { directions: composed.directions, mirror: Object.keys(composed.mirror).length ? composed.mirror : undefined } : {}),
    })
    const frames = sheetFrames(sheet, composed.image.width, composed.image.height)
    const problems = built.warnings.slice(0, 20)
    const lookup = (frame: number | string) => sheetFrameIndex(sheet, frame, frames.length)
    const clips = new Map<string, ResolvedClip>()
    for (const [name, clip] of Object.entries(sheet.animations)) {
      const resolved = resolveClip(name, clip, lookup, problems)
      if (resolved) clips.set(name, resolved)
    }
    const prepared = prepareSheet(imageSource(composed.image, sheet.filter), composed.normal ? imageSource(composed.normal, sheet.filter) : null, frames, sheet.filter)
    return {
      data: {
        sheet,
        imagePath: path,
        normalMapPath: composed.normal ? path : null,
        imageWidth: composed.image.width,
        imageHeight: composed.image.height,
        frames,
        uvs: prepared.uvs,
        clips,
        texture: prepared.texture,
        normalTexture: prepared.normalTexture,
        problems,
        frameIndex: lookup,
        rig: built.info,
        opaque: lazyOpaque(composed.image, frames),
      },
      error: null,
      files: built.files,
    }
  }

  dispose(): void {
    this.disposed = true
    this.stopPalette()
    for (const asset of this.cache.values()) asset.dispose()
    this.cache.clear()
    if (this.placeholders) {
      this.placeholders.empty.dispose()
      this.placeholders.error.dispose()
      for (const texture of this.placeholders.textures) texture.dispose()
      this.placeholders = null
    }
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A small checkerboard (4 x 4 cells) as an sRGB texture. */
function checkerTexture(a: string, b: string, alpha: number): Texture {
  const size = 8
  const data = new Uint8Array(size * size * 4)
  const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  const ca = parse(a)
  const cb = parse(b)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = ((x >> 1) + (y >> 1)) % 2 === 0 ? ca : cb
      const i = (y * size + x) * 4
      data[i] = c[0]!
      data[i + 1] = c[1]!
      data[i + 2] = c[2]!
      data[i + 3] = Math.round(alpha * 255)
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat)
  texture.colorSpace = SRGBColorSpace
  texture.magFilter = NearestFilter
  texture.minFilter = NearestFilter
  texture.needsUpdate = true
  return texture
}
