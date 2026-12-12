/**
 * Loading images and sprite sheets of the open project for editor UI
 * (inspector previews, asset thumbnails, the sheet editor), refreshed when
 * the files change on disk.
 *
 * - File versions: a counter per path, bumped by `project:fileChanged`, so
 *   anything keyed by (path, version) reloads when the file changes.
 * - Thumbnails are decoded off the main thread with `createImageBitmap`,
 *   downscaled while decoding when the image is larger than the tile (the
 *   size comes from the file header), at most a few at a time, newest
 *   request first, and kept in a bounded cache.
 */
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { SpriteSheetSchema, isImagePath, isSpriteSheetPath, parseSpriteSheet, sheetFrames } from '@shared/sprite'
import type { FrameRect, SpriteSheet } from '@shared/sprite'
import { bridge } from '@/lib/bridge'
import { projectFileUrl, readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'
import { HEADER_BYTES, readImageSize } from './image-header'
import { maskFromRgba } from './sheet-analysis'
import type { AlphaMask } from './sheet-analysis'
import { thumbnailDecodeSize } from './sheet-geometry'
import { basename, normalizePath, resolveFrom } from './sheet-model'
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { isRigPath } from '@shared/rig/format'
import { builtinSpriteSheet, isBuiltinSprite } from '@shared/character2d/placeholder'
import { kitSheetAsync, parseKitSprite } from '@shared/kit2d/catalog'
import { clearRigPreviews, composeForEditor } from '@/lib/rig-source'

// --- file versions -----------------------------------------------------------------

const keyOf = (path: string) => normalizePath(path).toLowerCase()

interface VersionState {
  versions: Record<string, number>
  /** Bumped when the project changes, so every cache key changes too. */
  epoch: number
}

export const useFileVersions = create<VersionState>(() => ({ versions: {}, epoch: 0 }))

let started = false
function startWatching() {
  if (started || typeof window === 'undefined' || !window.bridge) return
  started = true
  bridge.on('project:fileChanged', (event) => {
    const key = keyOf(event.path)
    useFileVersions.setState((s) => {
      const versions = { ...s.versions, [key]: (s.versions[key] ?? 0) + 1 }
      // A removed or renamed folder changes every file below it.
      if (event.isDirectory) for (const k of Object.keys(versions)) if (k.startsWith(`${key}/`)) versions[k] = (versions[k] ?? 0) + 1
      return { versions }
    })
  })
  projectStore.subscribe((state, prev) => {
    if (state.project?.path !== prev.project?.path) {
      thumbCache.clear()
      imageCache.clear()
      maskCache.clear()
      builtinBitmaps.clear()
      clearRigPreviews()
      useFileVersions.setState((s) => ({ versions: {}, epoch: s.epoch + 1 }))
    }
  })
}

export function fileVersion(path: string): string {
  startWatching()
  const s = useFileVersions.getState()
  return `${s.epoch}.${s.versions[keyOf(path)] ?? 0}`
}

/** Version string of a project file that changes whenever the file does. */
export function useFileVersion(path: string | null | undefined): string {
  startWatching()
  return useFileVersions((s) => (path ? `${s.epoch}.${s.versions[keyOf(path)] ?? 0}` : `${s.epoch}`))
}

// --- bounded caches ------------------------------------------------------------------

class Lru<V> {
  private map = new Map<string, V>()
  constructor(private readonly max: number) {}
  get(key: string): V | undefined {
    const value = this.map.get(key)
    if (value !== undefined) {
      this.map.delete(key)
      this.map.set(key, value)
    }
    return value
  }
  set(key: string, value: V) {
    this.map.delete(key)
    this.map.set(key, value)
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string)
  }
  delete(key: string) {
    this.map.delete(key)
  }
  clear() {
    this.map.clear()
  }
}

// --- decode queue -----------------------------------------------------------------------

const MAX_CONCURRENT = 4
let running = 0
const waiting: Array<{ run: () => Promise<void>; cancelled: boolean }> = []

function pump() {
  while (running < MAX_CONCURRENT && waiting.length) {
    // Newest first: while scrolling fast, the tiles on screen now matter most.
    const job = waiting.pop()!
    if (job.cancelled) continue
    running++
    void job.run().finally(() => {
      running--
      pump()
    })
  }
}

function enqueue<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    const cancel = () => {
      job.cancelled = true
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const job = {
      cancelled: false,
      run: async () => {
        try {
          resolve(await work())
        } catch (err) {
          reject(err)
        } finally {
          signal?.removeEventListener('abort', cancel)
        }
      },
    }
    signal?.addEventListener('abort', cancel, { once: true })
    waiting.push(job)
    pump()
  })
}

// --- loading ---------------------------------------------------------------------------

export class MissingFileError extends Error {
  constructor(readonly path: string) {
    super(`${path} was not found`)
  }
}

async function fetchBlob(path: string, version: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(projectFileUrl(path, version), { cache: 'no-store', signal })
  if (!response.ok) {
    await response.body?.cancel()
    throw new MissingFileError(path)
  }
  return response.blob()
}

export interface Thumbnail {
  bitmap: ImageBitmap
  /** Size of the original image. */
  width: number
  height: number
}

export interface ThumbStats {
  decoded: number
  totalMs: number
  maxMs: number
}

/** Decode timings, for measuring scroll performance (`window.__foliageThumbStats`). */
export const thumbStats: ThumbStats = { decoded: 0, totalMs: 0, maxMs: 0 }
if (DEV_HOOKS && typeof window !== 'undefined') (window as unknown as { __foliageThumbStats?: ThumbStats }).__foliageThumbStats = thumbStats

const thumbCache = new Lru<Thumbnail | Promise<Thumbnail>>(600)

/**
 * Thumbnail of an image for a square box of `box` CSS pixels. Small images
 * are decoded at their own size (drawn enlarged, crisp); big ones are
 * downscaled while decoding.
 */
export function loadThumbnail(path: string, version: string, box: number, signal?: AbortSignal): Promise<Thumbnail> {
  const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1))
  const key = `${keyOf(path)}|${version}|${box}|${dpr}`
  const cached = thumbCache.get(key)
  if (cached) return Promise.resolve(cached)
  const promise = enqueue(async () => {
    const started = performance.now()
    const blob = await fetchBlob(path, version, signal)
    const size = readImageSize(new Uint8Array(await blob.slice(0, HEADER_BYTES).arrayBuffer()))
    const target = size ? thumbnailDecodeSize(size.width, size.height, box, dpr) : null
    const bitmap = target
      ? await createImageBitmap(blob, { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'high' })
      : await createImageBitmap(blob)
    const result: Thumbnail = { bitmap, width: size?.width ?? bitmap.width, height: size?.height ?? bitmap.height }
    const ms = performance.now() - started
    thumbStats.decoded++
    thumbStats.totalMs += ms
    thumbStats.maxMs = Math.max(thumbStats.maxMs, ms)
    return result
  }, signal)
  thumbCache.set(key, promise)
  // An old decode may finish after project close, eviction, or cancellation.
  // Only replace our own pending entry, never repopulate a cleared cache.
  promise.then(
    (result) => { if (thumbCache.get(key) === promise) thumbCache.set(key, result) },
    () => { if (thumbCache.get(key) === promise) thumbCache.delete(key) },
  )
  return promise
}

/** Cached thumbnail if already decoded (lets remounted tiles draw on their first frame). */
export function cachedThumbnail(path: string, version: string, box: number): Thumbnail | null {
  const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1))
  const value = thumbCache.get(`${keyOf(path)}|${version}|${box}|${dpr}`)
  return value && !(value instanceof Promise) ? value : null
}

export interface LoadedImage {
  bitmap: ImageBitmap
  width: number
  height: number
}

const imageCache = new Lru<Promise<LoadedImage>>(24)

const builtinBitmaps = new Map<string, Promise<ImageBitmap>>()
/** The image of a built-in sprite (`builtin:sprout`), decoded once. */
export function builtinBitmap(path: string): Promise<ImageBitmap> {
  let bitmap = builtinBitmaps.get(path)
  if (!bitmap) {
    bitmap = builtinSheetAsync(path).then((built) => {
      if (!built) throw new Error(`"${path}" is not a built-in sprite.`)
      return createImageBitmap(new ImageData(new Uint8ClampedArray(built.image.data), built.image.width, built.image.height))
    })
    builtinBitmaps.set(path, bitmap)
  }
  return bitmap
}

/** A built-in sheet; 2D kit items are drawn without blocking the editor. */
export async function builtinSheetAsync(path: string): Promise<ReturnType<typeof builtinSpriteSheet>> {
  const kit = parseKitSprite(path)
  if (kit) {
    const built = await kitSheetAsync(kit)
    return { image: built.image, sheet: built.sheet, normal: built.normal }
  }
  return builtinSpriteSheet(path)
}

/** The full image, decoded off the main thread. Rejects with `MissingFileError` when it does not exist. */
export function loadImage(path: string, version: string): Promise<LoadedImage> {
  const key = `${keyOf(path)}|${version}`
  const cached = imageCache.get(key)
  if (cached) return cached
  const promise = (async () => {
    const blob = await fetchBlob(path, version)
    const bitmap = await createImageBitmap(blob)
    return { bitmap, width: bitmap.width, height: bitmap.height }
  })()
  promise.catch(() => imageCache.delete(key))
  imageCache.set(key, promise)
  return promise
}

const maskCache = new Lru<Promise<AlphaMask>>(6)

/** Which pixels of an image are drawn (for slicing suggestions and auto-detect). */
export function loadAlphaMask(path: string, version: string): Promise<AlphaMask> {
  const key = `${keyOf(path)}|${version}`
  const cached = maskCache.get(key)
  if (cached) return cached
  const promise = loadImage(path, version).then((image) => {
    const canvas = new OffscreenCanvas(image.width, image.height)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('Canvas unavailable')
    ctx.drawImage(image.bitmap, 0, 0)
    return maskFromRgba(ctx.getImageData(0, 0, image.width, image.height).data, image.width, image.height)
  })
  promise.catch(() => maskCache.delete(key))
  maskCache.set(key, promise)
  return promise
}

// --- sprite sources ------------------------------------------------------------------------

/** Settings used for a plain image (no sheet): one frame, defaults from the contract. */
export function plainImageSheet(imagePath: string): SpriteSheet {
  return SpriteSheetSchema.parse({ image: basename(imagePath) })
}

export type SheetRead =
  | { ok: true; sheet: SpriteSheet; text: string }
  | { ok: false; missing: true }
  | { ok: false; missing: false; error: string; text: string }

export async function readSheet(path: string): Promise<SheetRead> {
  const text = await readProjectText(path)
  if (text === null) return { ok: false, missing: true }
  const parsed = parseSpriteSheet(text)
  return parsed.ok ? { ok: true, sheet: parsed.sheet, text } : { ok: false, missing: false, error: parsed.error, text }
}

export type SpriteSource =
  | { status: 'empty' }
  | { status: 'loading'; path: string }
  /** The file is not an image or sprite sheet the game can show. */
  | { status: 'unsupported'; path: string }
  /** `what`: the file itself, or the image a sheet points at. */
  | { status: 'missing'; path: string; what: 'file' | 'image'; imagePath?: string }
  | { status: 'invalid'; path: string; error: string }
  | {
      status: 'ready'
      path: string
      kind: 'image' | 'sheet'
      sheet: SpriteSheet
      imagePath: string
      image: LoadedImage
      frames: FrameRect[]
    }

/**
 * Resolves a sprite `image` value (an image or a sheet) to the sheet
 * settings, the decoded image and its frames; reloads when either file
 * changes on disk.
 */
export function useSpriteSource(path: string): SpriteSource {
  const normalized = path ? normalizePath(path) : ''
  const sheetVersion = useFileVersion(normalized || null)
  const [state, setState] = useState<{ key: string; source: SpriteSource }>({ key: '', source: { status: 'empty' } })
  const [imagePath, setImagePath] = useState<string | null>(null)
  const imageVersion = useFileVersion(imagePath)
  const key = `${normalized}|${sheetVersion}|${imagePath ?? ''}|${imageVersion}`

  useEffect(() => {
    let live = true
    const done = (source: SpriteSource) => live && setState({ key, source })
    if (!normalized) {
      done({ status: 'empty' })
      return
    }
    const isSheet = isSpriteSheetPath(normalized)
    if (isBuiltinSprite(normalized)) {
      // The engine's own character, drawn by code (shared/character2d/placeholder).
      void Promise.all([builtinSheetAsync(normalized), builtinBitmap(normalized)]).then(([built, bitmap]) => {
        const sheet = SpriteSheetSchema.parse(built!.sheet)
        done({ status: 'ready', path: normalized, kind: 'sheet', sheet, imagePath: normalized, image: { bitmap, width: bitmap.width, height: bitmap.height }, frames: sheetFrames(sheet, bitmap.width, bitmap.height) })
      })
      return () => {
        live = false
      }
    }
    if (isRigPath(normalized)) {
      // A layered character: composed into a sheet in memory.
      composeForEditor(normalized, sheetVersion).then(
        (rig) => done({ status: 'ready', path: normalized, kind: 'sheet', sheet: rig.sheet, imagePath: normalized, image: { bitmap: rig.bitmap, width: rig.bitmap.width, height: rig.bitmap.height }, frames: rig.frames }),
        (error) => done(/not found/.test(String(error)) ? { status: 'missing', path: normalized, what: 'file' } : { status: 'invalid', path: normalized, error: error instanceof Error ? error.message : String(error) }),
      )
      return () => {
        live = false
      }
    }
    if (!isSheet && !isImagePath(normalized)) {
      done({ status: 'unsupported', path: normalized })
      return
    }
    void (async () => {
      let sheet: SpriteSheet
      let image = normalized
      if (isSheet) {
        const read = await readSheet(normalized)
        if (!live) return
        if (!read.ok) {
          done(read.missing ? { status: 'missing', path: normalized, what: 'file' } : { status: 'invalid', path: normalized, error: read.error })
          return
        }
        sheet = read.sheet
        image = resolveFrom(normalized, sheet.image)
      } else sheet = plainImageSheet(normalized)
      if (image !== imagePath) {
        setImagePath(image)
        return // the version of the new image path is picked up on the next run
      }
      try {
        const loaded = await loadImage(image, fileVersion(image))
        done({
          status: 'ready',
          path: normalized,
          kind: isSheet ? 'sheet' : 'image',
          sheet,
          imagePath: image,
          image: loaded,
          frames: sheetFrames(sheet, loaded.width, loaded.height),
        })
      } catch {
        done({ status: 'missing', path: normalized, what: isSheet ? 'image' : 'file', imagePath: image })
      }
    })()
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  if (!normalized) return { status: 'empty' }
  // While a different file loads, report loading rather than the old file's state.
  if (!state.key.startsWith(`${normalized}|`)) return { status: 'loading', path: normalized }
  return state.source
}
