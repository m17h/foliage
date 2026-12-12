/**
 * Layered characters (`*.rig.json`) as sprite assets: the rig is loaded with
 * its parts and animation sets, composed into an ordinary sprite sheet in
 * memory (shared/rig/compose.ts) and handed to the sprite system like any
 * sheet, plus what layered characters add (animation events, where each
 * part is in each frame).
 *
 * Runtime changes (an equipped sword, another face) are asset keys of their
 * own: `rigAssetKey(path, { variants: { item: 'sword' } })`. They share the
 * loaded rig and the composer's caches with the plain character, so only the
 * changed part is turned again; composing yields between animations so a
 * swap never stalls a frame for long.
 */
import { RigComposer, type ComposedSheet, type PlacedPart, type RigOverrides } from '@shared/rig/compose'
import { isRigPath, splitAnimationName, type RigDoc } from '@shared/rig/format'
import { restPose, type Pose } from '@shared/rig/evaluate'
import { animationForView, defaultView, rigForView, rigViews } from '@shared/rig/views'
import type { PixelImage } from '@shared/rig/image'
import type { SpriteFilter } from '@shared/sprite'
import { loadRig, type LoadedRig, type RigLoadIO } from '@shared/rig/load'
import { loadLook, lookKey, type ColorSwap, type GearLook } from '@shared/gear/look'
import { wearGear, type WornItem } from '@shared/gear/wear'

/** Serializable runtime changes of a character. */
export interface RigOverridesSpec {
  /** Part -> variant name ('' shows the part's own image). */
  variants?: Record<string, string>
  /** Part -> project-relative image shown instead ('' hides the part). */
  images?: Record<string, string>
  /** Gear worn (shared/gear): slot -> the item and its look. */
  gear?: Record<string, WornSpec>
}

/** One thing worn on a layered character, as the sprite asks for it. */
export interface WornSpec {
  /** "table/id" (the character's fits are by item). */
  item: string
  /** Project path of its look (a picture or a sprite sheet); '' when it has none. */
  look: string
  /** Exact color swaps of the look. */
  colors?: ColorSwap[]
  /** The inventory slot's `shows`, used when the character has no place for the slot. */
  hint?: string
}

const KEY_MARK = '#rig='

/** Asset key of a character with runtime changes (the plain path when there are none). */
export function rigAssetKey(path: string, spec: RigOverridesSpec | null | undefined): string {
  const variants = Object.entries(spec?.variants ?? {}).sort(([a], [b]) => a.localeCompare(b))
  const images = Object.entries(spec?.images ?? {}).sort(([a], [b]) => a.localeCompare(b))
  const gear = Object.entries(spec?.gear ?? {}).sort(([a], [b]) => a.localeCompare(b))
  if (!variants.length && !images.length && !gear.length) return path
  return `${path}${KEY_MARK}${JSON.stringify({ v: Object.fromEntries(variants), i: Object.fromEntries(images), ...(gear.length ? { g: Object.fromEntries(gear) } : {}) })}`
}

export function parseRigAssetKey(key: string): { path: string; spec: RigOverridesSpec } {
  const at = key.indexOf(KEY_MARK)
  if (at < 0) return { path: key, spec: {} }
  try {
    const raw = JSON.parse(key.slice(at + KEY_MARK.length)) as { v?: Record<string, string>; i?: Record<string, string>; g?: Record<string, WornSpec> }
    return { path: key.slice(0, at), spec: { variants: raw.v ?? {}, images: raw.i ?? {}, ...(raw.g ? { gear: raw.g } : {}) } }
  } catch {
    return { path: key.slice(0, at), spec: {} }
  }
}

export function isRigAssetKey(key: string): boolean {
  return isRigPath(key) || (key.includes(KEY_MARK) && isRigPath(key.slice(0, key.indexOf(KEY_MARK))))
}

/** What a composed character adds to an ordinary sheet. */
export interface RigSheetInfo {
  readonly path: string
  readonly loaded: LoadedRig
  readonly composed: ComposedSheet
  readonly spec: RigOverridesSpec
  /** Event names fired when step `step` of animation `clip` is shown. */
  events(clip: string, step: number): readonly string[]
  /** Where each part is at a step of an animation (or the rest pose for '' / unknown). */
  parts(clip: string, step: number): Readonly<Record<string, PlacedPart>>
  /** The composer and runtime changes this sheet was made with (live drawing composes more frames). */
  readonly composer: RigComposer
  readonly overrides: RigOverrides
  /**
   * The rig as a clip sees it (its facing) and its poses per step without the
   * self-motion (chains, legs, breathing), for drawing it live. Rest clips
   * ('' and "_rest@down") have one pose.
   */
  clipPoses(clip: string): { rig: RigDoc; poses: readonly Pose[] }
}

function info(path: string, loaded: LoadedRig, composed: ComposedSheet, spec: RigOverridesSpec, composer: RigComposer, overrides: RigOverrides): RigSheetInfo {
  const events = new Map<string, Map<number, string[]>>()
  for (const [name, clip] of Object.entries(composed.clips)) {
    const byStep = new Map<number, string[]>()
    for (const [step, event] of clip.events) byStep.set(step, [...(byStep.get(step) ?? []), event])
    events.set(name, byStep)
  }
  const poses = new Map<string, { rig: RigDoc; poses: readonly Pose[] }>()
  const clipPoses = (clip: string) => {
    let out = poses.get(clip)
    if (out) return out
    const rig = loaded.rig
    const views = rigViews(rig)
    const { name, view: own } = splitAnimationName(clip)
    const view = own ?? (views.length ? defaultView(rig) : null)
    const viewRig = view ? rigForView(rig, view) : rig
    const anim = name.startsWith('_rest') || !name ? undefined : view ? animationForView(rig, loaded.animations, name, view) : loaded.animations[name]
    if (!anim) out = { rig: viewRig, poses: [restPose(viewRig)] }
    else {
      const animations = view ? new Proxy(loaded.animations, { get: (t, k) => (typeof k === 'string' ? animationForView(rig, t, k, view) : undefined) }) : loaded.animations
      out = { rig: viewRig, poses: composer.animationTicks(viewRig, anim, animations, overrides, { view, motion: false }).poses }
    }
    poses.set(clip, out)
    return out
  }
  return {
    path,
    loaded,
    composed,
    spec,
    events: (clip, step) => events.get(clip)?.get(step) ?? [],
    parts: (clip, step) => composed.clips[clip]?.parts[step] ?? composed.rest,
    composer,
    overrides,
    clipPoses,
  }
}

interface Base {
  promise: Promise<LoadedRig>
  composer: RigComposer | null
  files: Set<string>
  /** Pixels of gear parts (by source key); the composer asks here first. Keys never change meaning, so caches stay right. */
  gear: Map<string, PixelImage>
}

const yieldToFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * Loaded rigs shared by every asset key of the same character, and their
 * composers. `forget(file)` drops rigs built from a file that changed.
 */
export class RigLibrary {
  private bases = new Map<string, Base>()

  constructor(private readonly io: RigLoadIO) {}

  forget(file: string): void {
    for (const [path, base] of this.bases) if (base.files.has(file) || path === file) this.bases.delete(path)
    for (const [key, look] of this.looks) if (key === file || key.startsWith(file + '|') || (look.files ?? []).includes(file)) this.looks.delete(key)
  }

  clear(): void {
    this.bases.clear()
    this.looks.clear()
  }

  /** Looks of worn things, by look key (a file and its colors). */
  private looks = new Map<string, GearLook>()

  private async look(spec: WornSpec): Promise<GearLook> {
    const colors = spec.colors ?? []
    const key = lookKey(spec.look, colors)
    let look = this.looks.get(key)
    if (!look) {
      look = await loadLook(spec.look, this.io, colors)
      this.looks.set(key, look)
    }
    return look
  }

  private base(path: string): Base {
    let base = this.bases.get(path)
    if (!base) {
      const files = new Set<string>([path])
      const promise = loadRig(path, this.io).then((loaded) => {
        for (const f of loaded.files) files.add(f)
        return loaded
      })
      base = { promise, composer: null, files, gear: new Map() }
      this.bases.set(path, base)
      promise.catch(() => {
        if (this.bases.get(path) === base) this.bases.delete(path)
      })
    }
    return base
  }

  /** Loads and composes a character (rejects when the rig file cannot be read or parsed). */
  async build(key: string): Promise<{ info: RigSheetInfo; files: string[]; warnings: string[] }> {
    const { path, spec } = parseRigAssetKey(key)
    const base = this.base(path)
    let loaded = await base.promise
    const gearImages = base.gear
    const plain = loaded.lookup
    const composer = (base.composer ??= new RigComposer((source) => (typeof source === 'string' ? gearImages.get(source) : undefined) ?? plain(source)))
    const warnings = [...loaded.warnings]
    const overrides: RigOverrides = {}
    if (spec.variants && Object.keys(spec.variants).length) overrides.variants = spec.variants
    const files = new Set(base.files)
    // Gear: extra parts riding on the character's parts (shared/gear/wear.ts).
    if (spec.gear && Object.keys(spec.gear).length) {
      const worn: WornItem[] = []
      for (const [slot, w] of Object.entries(spec.gear)) {
        let look: GearLook | null = null
        if (w.look) {
          try {
            look = await this.look(w)
            for (const f of look.files ?? [w.look]) files.add(f)
          } catch (error) {
            files.add(w.look)
            warnings.push(`the look "${w.look}" of ${w.item} (worn in "${slot}") could not be loaded (${error instanceof Error ? error.message : String(error)})`)
          }
        }
        worn.push({ slot, item: w.item, look, ...(w.hint ? { hint: w.hint } : {}) })
      }
      const dressed = wearGear(loaded.rig, worn, plain)
      for (const [key, image] of dressed.images) gearImages.set(key, image)
      if (dressed.hidden.length) overrides.hidden = dressed.hidden
      const lookup: LoadedRig['lookup'] = (source) => (typeof source === 'string' ? gearImages.get(source) : undefined) ?? plain(source)
      loaded = { ...loaded, rig: dressed.rig, lookup }
    }
    if (spec.images && Object.keys(spec.images).length) {
      overrides.images ??= {}
      for (const [part, image] of Object.entries(spec.images)) {
        if (!image) {
          overrides.images[part] = null
          continue
        }
        files.add(image)
        try {
          overrides.images[part] = await this.io.readImage(image)
        } catch (error) {
          warnings.push(`image "${image}" for part "${part}" could not be loaded (${error instanceof Error ? error.message : String(error)})`)
        }
      }
    }
    for (const [part, variant] of Object.entries(spec.variants ?? {})) {
      const p = loaded.rig.parts.find((x) => x.name === part)
      if (!p) warnings.push(`it has no part "${part}"`)
      else if (variant && !p.variants[variant]) warnings.push(`part "${part}" has no variant "${variant}" (it has: ${Object.keys(p.variants).join(', ') || 'none'})`)
    }
    // Give the browser a turn after ~4 ms of clip work. Small clips can share
    // a turn, and the sheet is packed just once after all its clips are ready.
    const steps = composer.composeSheetSteps(loaded.rig, loaded.animations, { overrides })
    let deadline = performance.now() + 4
    let step = steps.next()
    while (!step.done) {
      if (performance.now() >= deadline) {
        await yieldToFrame()
        deadline = performance.now() + 4
      }
      step = steps.next()
    }
    const composed = step.value
    return { info: info(path, loaded, composed, spec, composer, overrides), files: [...files], warnings }
  }
}

/** WebGL accepts ImageData directly. Only smooth sheets need a drawable
 * canvas for padding and dilation. Keep the canvas for larger textures
 * too, so three can resize them on a device with a smaller texture limit. */
export function imageSource(image: PixelImage, filter: SpriteFilter = 'smooth'): { width: number; height: number } {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function' || typeof ImageData === 'undefined') return image
  const pixels = new ImageData(new Uint8ClampedArray(image.data), image.width, image.height)
  if (filter === 'pixel' && image.width <= 2048 && image.height <= 2048) return pixels
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return image
  ctx.putImageData(pixels, 0, 0)
  return canvas
}

/** Pixels of an image loaded by the browser. */
export async function browserPixels(load: () => Promise<{ width: number; height: number }>): Promise<PixelImage> {
  const image = await load()
  if (typeof document === 'undefined') throw new Error('pixels cannot be read here')
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('no canvas')
  ctx.drawImage(image as CanvasImageSource, 0, 0)
  const data = ctx.getImageData(0, 0, image.width, image.height).data
  return { width: image.width, height: image.height, data }
}
