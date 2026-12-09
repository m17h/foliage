/**
 * Making characters: from nothing, from a folder of part images, or by
 * splitting one sprite into parts automatically (the core's split). The
 * last split of each character is remembered for the session, so its
 * regions can be repainted and split again while reviewing it.
 */
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { projectRigIO } from '@/lib/rig-source'
import { rigsStore } from '@/store/rig'
import { useProjectStore } from '@/store/project'
import { createRig, readRig, type RigDoc, type RigPart, type RigView, type Vec2 } from '@shared/rig/format'
import type { PixelImage } from '@shared/rig/image'
import { motionsForRig } from '@shared/rig/motions'
import { setAnimation } from '@shared/rig/ops'
import { rigFromSplit, splitSprite, type SplitResult, type SplitTemplate } from '@shared/rig/split'
import type { RigImageLookup } from '@shared/rig/compose'
import { buildExample, type RigExample } from '@shared/rig/examples'
import { partNameFromFile, relativeTo } from './model/paths'

export type BodyType = 'humanoid' | 'topdown' | 'quadruped' | 'blob'
export type Facings = 'side' | 'four' | 'eight' | 'iso'

export const FACING_VIEWS: Record<Facings, RigDoc['views']> = {
  side: undefined,
  four: { down: {}, up: {}, right: {}, left: { mirror: 'right' } },
  eight: { down: {}, 'down-right': {}, right: {}, 'up-right': {}, up: {}, 'down-left': { mirror: 'down-right' }, left: { mirror: 'right' }, 'up-left': { mirror: 'up-right' } },
  iso: { 'down-right': {}, 'up-right': {}, 'down-left': { mirror: 'down-right' }, 'up-left': { mirror: 'up-right' } },
}

/** A file name from a character name ("Forest Fox" -> "forest-fox"). */
export function fileSlug(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'character'
}

async function pngBase64(image: PixelImage): Promise<string> {
  const canvas = new OffscreenCanvas(image.width, image.height)
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

async function exists(path: string): Promise<boolean> {
  try {
    await projectRigIO().readText(path)
    return true
  } catch {
    return false
  }
}

/** A free `<folder>/<slug>.rig.json`. */
export async function freeCharacterPath(folder: string, name: string): Promise<string> {
  const base = `${folder.replace(/\/+$/, '')}/${fileSlug(name)}`
  if (!(await exists(`${base}.rig.json`))) return `${base}.rig.json`
  for (let i = 2; i < 100; i++) if (!(await exists(`${base}-${i}.rig.json`))) return `${base}-${i}.rig.json`
  return `${base}-${Date.now()}.rig.json`
}

const HUMANOID_PARENTS: [RegExp, string[]][] = [
  [/^head/i, ['torso', 'body']],
  [/^(hat|hair|eyes?)/i, ['head']],
  [/^forearm(Front|Back)/i, ['arm$1']],
  [/^(hand)(Front|Back)/i, ['forearm$2', 'arm$2']],
  [/^arm/i, ['torso', 'body']],
  [/^shin(Front|Back)/i, ['thigh$1']],
  [/^foot(Front|Back)/i, ['shin$1', 'leg$1']],
  [/^(thigh|leg)/i, ['torso', 'body']],
  [/^(item|sword|weapon|shield)/i, ['forearmFront', 'handFront', 'armFront']],
  [/^(scarf|cape|tail)/i, ['torso', 'body']],
]

/** Guesses what each part hangs from by its name (conventional names), else the first part. */
export function guessParents(names: string[]): Record<string, string | null> {
  const set = new Set(names)
  const root = names.find((n) => /^(torso|body|chest)$/i.test(n)) ?? names[0] ?? null
  const out: Record<string, string | null> = {}
  for (const n of names) {
    if (n === root) {
      out[n] = null
      continue
    }
    let parent: string | null = null
    for (const [re, options] of HUMANOID_PARENTS) {
      const m = re.exec(n)
      if (!m) continue
      parent = options.map((o) => o.replace(/\$(\d)/g, (_, i: string) => m[Number(i)] ?? '')).find((o) => set.has(o) && o !== n) ?? null
      if (parent) break
    }
    out[n] = parent ?? root
  }
  return out
}

/** A character from part images (project paths), placed loosely for the user to arrange. */
export function rigFromImages(path: string, name: string, size: Vec2, images: string[], sizes: Record<string, Vec2>): RigDoc {
  const names: string[] = []
  const byName: Record<string, string> = {}
  for (const image of images) {
    let n = partNameFromFile(image)
    for (let i = 2; byName[n]; i++) n = `${partNameFromFile(image)}${i}`
    names.push(n)
    byName[n] = image
  }
  const parents = guessParents(names)
  const parts: Partial<RigPart>[] = []
  const order = (n: string) => (/back/i.test(n) ? 10 : /head|hat/i.test(n) ? 40 : /front|item|sword/i.test(n) ? 60 : 30)
  const sorted = [...names].sort((a, b) => (parents[a] === null ? -1 : parents[b] === null ? 1 : 0))
  for (const n of sorted) {
    const [w, h] = sizes[n] ?? [8, 8]
    const parent = parents[n]
    const isRoot = parent === null
    // Limbs hang from the top centre of their image; the body sits above the feet.
    const pivot: Vec2 = isRoot ? [w / 2, h / 2] : [w / 2, /^head|^hat/i.test(n) ? h : 0.5]
    const at: Vec2 = isRoot ? [0, -Math.round(size[1] * 0.45)] : /^head/i.test(n) ? [0, -Math.round((sizes[parent!]?.[1] ?? 8) / 2)] : [0, Math.round((sizes[parent!]?.[1] ?? 8) / 2) - 1]
    parts.push({ name: n, parent, image: relativeTo(path, byName[n]!), pivot, at, order: order(n) })
  }
  const parsed = readRig({ name, size, pixelsPerUnit: 16, style: 'pixel', parts })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.rig
}

export interface SplitMemory {
  sprite: PixelImage
  image: string
  template: SplitTemplate
  split: SplitResult
}

const splits = new Map<string, SplitMemory>()

export function lastSplit(path: string): SplitMemory | null {
  return splits.get(path) ?? null
}

/** Which part shows each sprite pixel after a split (index + 1), topmost wins. */
export function splitLabels(split: SplitResult, width: number, height: number): Int16Array {
  const labels = new Int16Array(width * height)
  const order = split.parts.map((p, i) => ({ p, i })).sort((a, b) => a.p.order - b.p.order)
  for (const { p, i } of order) {
    for (let y = 0; y < p.image.height; y++) for (let x = 0; x < p.image.width; x++) {
      const k = y * p.image.width + x
      if (p.filledMask[k] || p.image.data[k * 4 + 3]! === 0) continue
      const sx = p.offset[0] + x
      const sy = p.offset[1] + y
      if (sx >= 0 && sy >= 0 && sx < width && sy < height) labels[sy * width + sx] = i + 1
    }
  }
  return labels
}

/** Splits a sprite and writes its part images beside the character file; returns the document (not saved). */
export async function splitToDoc(
  sprite: PixelImage,
  image: string,
  path: string,
  options: { template: SplitTemplate; name: string; starter: boolean; facings?: Facings; labels?: { image: PixelImage; names: Record<string, string> } },
): Promise<{ doc: RigDoc; split: SplitResult }> {
  const split = splitSprite(sprite, { template: options.template, ...(options.labels ? { labelImage: options.labels.image, labels: options.labels.names } : {}) })
  const folder = path.slice(0, path.lastIndexOf('/') + 1)
  const stem = path.slice(folder.length).replace(/\.rig\.json$/i, '')
  const files: Record<string, string> = {}
  const pixels: Record<string, PixelImage> = {}
  for (const part of split.parts) {
    const file = `${folder}${stem}-parts/${part.name}.png`
    const written = await bridge.invoke('project:writeBytes', file, await pngBase64(part.image))
    if (!written.ok) throw new Error(`Could not write ${file}: ${written.error}`)
    files[part.name] = `${stem}-parts/${part.name}.png`
    pixels[files[part.name]!] = part.image
  }
  let doc = rigFromSplit(split, files, { name: options.name })
  if (options.facings && FACING_VIEWS[options.facings]) doc = { ...doc, views: FACING_VIEWS[options.facings] }
  if (options.starter) {
    const lookup: RigImageLookup = (s) => pixels[typeof s === 'string' ? s : 'image' in s ? s.image : ''] ?? null
    for (const [n, a] of Object.entries(motionsForRig(doc, lookup))) doc = setAnimation(doc, n, a)
  }
  splits.set(path, { sprite, image, template: options.template, split })
  void image
  return { doc, split }
}

/**
 * An example character that moves by itself (snake, spider, jellyfish,
 * painted hero): writes its pictures next to `path` (in `<stem>-parts/`)
 * and returns the document to create.
 */
export async function exampleToDoc(path: string, example: RigExample, name: string): Promise<RigDoc> {
  const folder = path.slice(0, path.lastIndexOf('/') + 1)
  const stem = path.slice(folder.length).replace(/\.rig\.json$/i, '')
  const built = buildExample(example, name, stem)
  for (const [rel, image] of Object.entries(built.images)) {
    const written = await bridge.invoke('project:writeBytes', folder + rel, await pngBase64(image))
    if (!written.ok) throw new Error(`Could not write ${folder + rel}: ${written.error}`)
  }
  return built.doc
}

/** Reads a project image's pixels. */
export function readSprite(image: string): Promise<PixelImage> {
  return projectRigIO().readImage(image)
}

/** Creates and opens a character file. */
export async function createCharacter(path: string, doc: RigDoc): Promise<boolean> {
  try {
    await rigsStore.getState().create(path, doc)
    await useProjectStore.getState().refreshFiles()
    return true
  } catch (err) {
    toast.error('Could not create the character', { description: err instanceof Error ? err.message : String(err) })
    return false
  }
}

export function emptyRig(name: string, size: Vec2, facings: Facings): RigDoc {
  const doc = createRig({ name, size })
  return FACING_VIEWS[facings] ? { ...doc, views: FACING_VIEWS[facings], defaultView: (facings === 'iso' ? 'down-right' : 'down') as RigView } : doc
}

/** Re-splits with regions the user painted, keeping the character's animations and settings. */
export async function resplit(path: string, labels: Int16Array, names: string[]): Promise<boolean> {
  const memory = splits.get(path)
  const file = rigsStore.getState().files[path]
  if (!memory || !file?.doc) return false
  const { sprite } = memory
  const image: PixelImage = { width: sprite.width, height: sprite.height, data: new Uint8ClampedArray(sprite.width * sprite.height * 4) }
  const colors: Record<string, string> = {}
  names.forEach((n, i) => {
    const r = ((i + 1) * 53) % 256
    const g = ((i + 1) * 97) % 256
    const b = ((i + 1) * 151) % 256
    colors[`#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`] = n
  })
  const hexes = Object.keys(colors)
  for (let k = 0; k < labels.length; k++) {
    const l = labels[k]!
    if (!l) continue
    const hex = hexes[l - 1]!
    image.data[k * 4] = parseInt(hex.slice(1, 3), 16)
    image.data[k * 4 + 1] = parseInt(hex.slice(3, 5), 16)
    image.data[k * 4 + 2] = parseInt(hex.slice(5, 7), 16)
    image.data[k * 4 + 3] = 255
  }
  try {
    const { doc } = await splitToDoc(sprite, memory.image, path, { template: memory.template, name: file.doc.name, starter: false, labels: { image, names: colors } })
    rigsStore.getState().commit(path, 'Split again with your regions', (current) => ({ ...doc, animations: current.animations, use: current.use, views: current.views, defaultView: current.defaultView }))
    return true
  } catch (err) {
    toast.error('Could not split again', { description: err instanceof Error ? err.message : String(err) })
    return false
  }
}
