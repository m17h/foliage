/**
 * Landing downloaded art in the open project as ordinary files: images, and
 * sprite sheets (`*.sprite.json`, frames + animations) when the download is a
 * packed sheet with a layout. Writes go through the project's confined,
 * never-overwriting placement (a taken name becomes "name 2.png"); the
 * project watcher then shows the files in Assets at once.
 *
 * PIXEL PIPELINE HOOK: `setLandedArtHook` is where the pixel art tools
 * (palette snapping, slicing, pixel documents) plug in later; it receives
 * every landed file and runs after the files are in place.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'
import { SPRITE_FILE_SUFFIX, SpriteSheetSchema, serializeSpriteSheet, type SpriteSheet } from '../../../shared/sprite'
import { numberedName, placeWithoutOverwrite, safeFileName } from '../../project/import'
import { resolveInProject } from '../../project/service'
import { getCurrentProject } from '../../project/state'
import { imageKind, imageSize } from './image'
import { readZip, type ZipEntry } from './zip'

export interface LandedArt {
  /** Absolute project folder. */
  projectDir: string
  /** Where it came from, e.g. "pixellab". */
  source: string
  kind: 'image' | 'sprite-sheet' | 'frames' | 'data'
  /** Project-relative paths (forward slashes) of every file written. */
  files: string[]
}

export type LandedArtHook = (art: LandedArt) => Promise<void> | void
let landedArtHook: LandedArtHook | null = null
/** Registers the pixel pipeline (one at a time). Returns the uninstall function. */
export function setLandedArtHook(hook: LandedArtHook | null): () => void {
  landedArtHook = hook
  return () => { if (landedArtHook === hook) landedArtHook = null }
}

export interface LandOptions {
  /** Base file name without extension, e.g. "knight". */
  name: string
  /** Project-relative folder; created when missing. */
  folder: string
  pixelsPerUnit?: number
  fps?: number
  source: string
}

export interface LandResult {
  kind: LandedArt['kind']
  files: string[]
  /** Animation names when a sprite sheet was made. */
  animations: string[]
  /** One plain line for the agent. */
  summary: string
}

export class LandError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LandError'
  }
}

export const ZIP_LIMITS = { maxEntries: 800, maxEntryBytes: 32 * 1048576, maxTotalBytes: 200 * 1048576 }
const toPosix = (path: string) => path.split(sep).join('/')

interface Target { projectDir: string; folderPath: string }

async function target(folder: string): Promise<Target> {
  const project = getCurrentProject()
  if (!project) throw new LandError('Open a project first.')
  const clean = folder.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const folderPath = clean === '' ? project.path : resolveInProject(clean)
  if (!folderPath) throw new LandError(`"${folder}" is outside the project.`)
  await mkdir(folderPath, { recursive: true })
  if (!(await stat(folderPath)).isDirectory()) throw new LandError(`"${folder}" is a file, not a folder.`)
  return { projectDir: project.path, folderPath }
}

/** Writes bytes as a new file in `folder` (never replacing one) and returns the project-relative path. */
async function place(t: Target, folderPath: string, fileName: string, data: Buffer | string): Promise<string> {
  const name = safeFileName(fileName)
  const temp = join(folderPath, `${name}.${randomBytes(8).toString('hex')}.tmp`)
  try {
    if (getCurrentProject()?.path !== t.projectDir) throw new LandError('The project was closed while the art was being saved.')
    await writeFile(temp, data, { flag: 'wx' })
    const placed = await placeWithoutOverwrite(temp, folderPath, name)
    return toPosix(relative(t.projectDir, join(folderPath, placed)))
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    if (error instanceof LandError) throw error
    throw new LandError(`Could not save ${name}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`)
  }
}

/** A new sub-folder that did not exist before ("knight", else "knight 2", ...). */
async function freshFolder(parent: string, name: string): Promise<string> {
  const base = safeFileName(name)
  for (let n = 1; n < 1000; n++) {
    const candidate = join(parent, n === 1 ? base : numberedName(base, n))
    try {
      await mkdir(candidate)
      return candidate
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw new LandError(`Could not create the folder ${base}.`)
    }
  }
  throw new LandError('Too many folders with this name already.')
}

// --- sprite sheet layouts -----------------------------------------------------

type Rec = Record<string, unknown>
const rec = (v: unknown): Rec | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : null)
const posInt = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null)

function size2(v: unknown): [number, number] | null {
  if (posInt(v)) return [v as number, v as number]
  if (Array.isArray(v) && posInt(v[0]) && posInt(v[1])) return [v[0] as number, v[1] as number]
  const r = rec(v)
  if (!r) return null
  const w = posInt(r.width ?? r.w)
  const h = posInt(r.height ?? r.h)
  return w && h ? [w, h] : null
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'clip'
}

export interface SheetLayout {
  /** Path of the sheet image inside the archive. */
  image: string
  sheet: SpriteSheet
  animations: string[]
}

/**
 * Reads PixelLab's spritesheet layout JSON (`spritesheet: { path, cell_size,
 * sheet_size, columns, pivot: "cell-center", rows: [{ animation,
 * animation_group_id, direction, frame_count }] }`, row 0 being the
 * rotations for characters) into a sprite sheet. Null when the JSON is not
 * such a layout.
 */
export function layoutToSpriteSheet(layout: unknown, imageWidth: number, imageHeight: number, options: { pixelsPerUnit: number; fps: number; imageName: string }): SheetLayout | null {
  const root = rec(layout)
  const spec = rec(root?.spritesheet) ?? (root && 'rows' in root ? root : null)
  if (!spec) return null
  const cell = size2(spec.cell_size ?? spec.cellSize ?? spec.frame_size)
  const rows = Array.isArray(spec.rows) ? spec.rows : null
  const image = typeof spec.path === 'string' ? spec.path : typeof spec.image === 'string' ? spec.image : null
  if (!cell || !rows || !image) return null
  const [fw, fh] = cell
  const columns = posInt(spec.columns) ?? Math.floor(imageWidth / fw)
  const maxRows = Math.floor(imageHeight / fh)
  if (columns < 1 || maxRows < 1) return null
  const asset = rec(root?.character) ?? rec(root?.object)
  const directionNames = Array.isArray(asset?.directions) ? (asset!.directions as unknown[]).filter((d): d is string => typeof d === 'string') : []

  const animations: SpriteSheet['animations'] = {}
  const names: string[] = []
  const add = (raw: string, frames: number[]) => {
    let name = slug(raw)
    for (let n = 2; animations[name]; n++) name = `${slug(raw)}-${n}`
    animations[name] = { frames, fps: options.fps, loop: true }
    names.push(name)
  }
  rows.slice(0, maxRows).forEach((value, rowIndex) => {
    const row = rec(value) ?? {}
    const count = Math.min(posInt(row.frame_count ?? row.frames) ?? 0, columns)
    if (!count) return
    const frames = Array.from({ length: count }, (_, k) => rowIndex * columns + k)
    const animation = typeof row.animation === 'string' ? row.animation : typeof row.name === 'string' ? row.name : ''
    const direction = typeof row.direction === 'string' ? row.direction : ''
    if (!animation || /^rotations?$/i.test(animation)) {
      // The rotations row: the still poses facing each direction.
      add('turn', frames)
      if (directionNames.length === count) directionNames.forEach((d, k) => add(`face-${d}`, [frames[k]!]))
      return
    }
    add(direction ? `${animation}-${direction}` : animation, frames)
  })
  const sheet = SpriteSheetSchema.parse({
    image: options.imageName,
    pixelsPerUnit: options.pixelsPerUnit,
    filter: 'pixel',
    pivot: [0.5, 0.5],
    frames: { type: 'grid', frameWidth: fw, frameHeight: fh, count: Math.min(columns * maxRows, rows.length * columns) },
    animations,
  })
  return { image, sheet, animations: names }
}

function findLayout(entries: ZipEntry[]): { layout: unknown; image: ZipEntry; json: ZipEntry } | null {
  for (const json of entries.filter((e) => e.path.toLowerCase().endsWith('.json'))) {
    let layout: unknown
    try { layout = JSON.parse(json.data.toString('utf8')) } catch { continue }
    const spec = rec(rec(layout)?.spritesheet) ?? rec(layout)
    const path = typeof spec?.path === 'string' ? spec.path : null
    if (!path || !Array.isArray(spec?.rows)) continue
    const dir = json.path.includes('/') ? json.path.slice(0, json.path.lastIndexOf('/') + 1) : ''
    const image = entries.find((e) => e.path === path || e.path === dir + path || e.path.endsWith(`/${path}`))
    if (image && imageKind(image.data) === 'png') return { layout, image, json }
  }
  return null
}

// --- landing ----------------------------------------------------------------

async function finish(t: Target, kind: LandedArt['kind'], files: string[], source: string, animations: string[], summary: string): Promise<LandResult> {
  if (landedArtHook) {
    try { await landedArtHook({ projectDir: t.projectDir, source, kind, files }) } catch { /* the pipeline must never lose the landed files */ }
  }
  return { kind, files, animations, summary }
}

/** Lands downloaded bytes. `contentType` is the server's; the bytes decide. */
export async function landArt(data: Buffer, contentType: string, options: LandOptions): Promise<LandResult> {
  const t = await target(options.folder)
  const base = options.name.trim() ? options.name.trim().replace(/\.(png|gif|zip|json)$/i, '') : 'art'
  const ppu = options.pixelsPerUnit ?? 32
  const fps = options.fps ?? 10
  const kind = imageKind(data)
  if (kind) {
    if (!imageSize(data)) throw new LandError('The image is damaged or too large.')
    const path = await place(t, t.folderPath, `${base}.${kind}`, data)
    return finish(t, 'image', [path], options.source, [], `Saved ${path}.`)
  }
  if (data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b) {
    let entries: ZipEntry[]
    try { entries = readZip(data, ZIP_LIMITS) } catch (error) { throw new LandError((error as Error).message) }
    const found = findLayout(entries)
    const dims = found ? imageSize(found.image.data) : null
    if (found && dims) {
      const imagePath = await place(t, t.folderPath, `${base}.png`, found.image.data)
      const imageName = imagePath.slice(imagePath.lastIndexOf('/') + 1)
      const layout = layoutToSpriteSheet(found.layout, dims.width, dims.height, { pixelsPerUnit: ppu, fps, imageName })
      if (layout) {
        const stem = imageName.slice(0, imageName.length - extname(imageName).length)
        const sheetPath = await place(t, t.folderPath, `${stem}${SPRITE_FILE_SUFFIX}`, serializeSpriteSheet(layout.sheet))
        const shown = layout.animations.slice(0, 24).join(', ') + (layout.animations.length > 24 ? ', …' : '')
        return finish(t, 'sprite-sheet', [imagePath, sheetPath], options.source, layout.animations,
          `Saved ${imagePath} and the sprite sheet ${sheetPath} (${layout.sheet.frames?.type === 'grid' ? `${layout.sheet.frames.frameWidth}×${layout.sheet.frames.frameHeight} px frames, ` : ''}animations: ${shown || 'none'}).`)
      }
    }
    // A plain archive of frames: keep its folder layout under a new folder.
    const keep = entries.filter((e) => imageKind(e.data) || e.path.toLowerCase().endsWith('.json'))
    if (!keep.length) throw new LandError('The archive has no images in it.')
    const root = await freshFolder(t.folderPath, base)
    const files: string[] = []
    for (const entry of keep) {
      const parts = entry.path.split('/').filter(Boolean)
      const fileName = parts.pop()!
      let dir = root
      for (const part of parts) {
        dir = join(dir, safeFileName(part))
        await mkdir(dir, { recursive: true })
      }
      if (imageKind(entry.data) && !imageSize(entry.data)) continue
      files.push(await place(t, dir, fileName, entry.data))
    }
    const folderRel = toPosix(relative(t.projectDir, root))
    return finish(t, 'frames', files, options.source, [], `Saved ${files.length} file${files.length === 1 ? '' : 's'} in ${folderRel}/.`)
  }
  if (contentType === 'application/json') {
    let text: string
    try { text = JSON.stringify(JSON.parse(data.toString('utf8')), null, 2) } catch { throw new LandError('The data file is damaged.') }
    if (data.length > 4 * 1048576) throw new LandError('The data file is too large.')
    const path = await place(t, t.folderPath, `${base}.json`, `${text}\n`)
    return finish(t, 'data', [path], options.source, [], `Saved ${path}.`)
  }
  throw new LandError('The download is not an image, a ZIP of images or a data file.')
}

