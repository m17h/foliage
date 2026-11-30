/**
 * Opening an ordinary image in the Pixel Studio. An image that a pixel
 * document beside it already exports is edited through that document.
 * Otherwise a document is made from the image through the core's import
 * (the AI's `pixel_create` with a source):
 *
 * - `writeBack` (parts of layered characters, touch-ups, small pixel art):
 *   the document exports to that same image, so the file keeps its name and
 *   place and everything using it updates. Only done when the conversion is
 *   exact (at most 255 colors, no partly transparent pixels) or asked for.
 * - otherwise (photos, paintings): a new `<name>-pixel` document and image
 *   next to it, leaving the original untouched. Pixel art drawn big (AI
 *   "pixel art", resized exports) is shown as the real sprite it holds,
 *   with its pixel size and backdrop adjustable; a big picture that is not
 *   pixel art is offered a plain shrink.
 *
 * A sprite sheet keeps its frames: when a `*.sprite.json` beside the image
 * uses it, the document is made from that sheet (frames and animations, and
 * written back to both files); otherwise, when the sheet editor's automatic
 * grid finds clean cuts between drawings, the user sees that cut and chooses
 * frames or one picture.
 */
import { toast } from '@/components/ui'
import { byUser } from '@/engine-rpc/origin'
import { resolveDocRelative } from '@shared/pixel/compose'
import { isPixelDocPath, PIXEL_FILE_SUFFIX } from '@shared/pixel/format'
import { pixelHandlers } from '@/engine-rpc/pixel-handlers'
import { loadProjectImage } from '@/store/pixel-images'
import { openPixelDoc, pixelIo, pixelStore } from '@/store/pixel'
import { bridge } from '@/lib/bridge'
import { parseSpriteSheet } from '@shared/sprite'
import type { FileNode } from '@shared/project'
import { autoCut } from '@/panels/sprites/sheet-analysis'
import { friendlyError } from './actions'
import { askSheetCut } from './SheetCutDialog'
import { askPixelArt } from './PixelArtDialog'
import { setPendingFindings } from './pending-findings'
import { recoverPixelArtAsync } from '@/store/pixel-grid'

/** At most this many pixels to check are ringed on the canvas (the AI gets the whole list). */
const RINGS = 30

const folderOf = (p: string) => p.split('/').slice(0, -1).join('/')
const stem = (p: string) => p.split('/').pop()!.replace(/\.[^.]+$/, '')

/** The document beside the image that exports to it, if any. */
export async function documentExporting(imagePath: string): Promise<string | null> {
  const folder = folderOf(imagePath)
  const candidates = pixelStore.getState().paths.filter((p) => folderOf(p) === folder)
  // The likely one first ("arm-front.pixel.json" for "arm-front.png").
  candidates.sort((a, b) => Number(stem(b).startsWith(stem(imagePath))) - Number(stem(a).startsWith(stem(imagePath))))
  for (const p of candidates) {
    try {
      const doc = await openPixelDoc(p)
      if (resolveDocRelative(p, doc.export.image) === imagePath) return p
    } catch {
      // A broken document can't be the one.
    }
  }
  return null
}

/** True when the image converts to an indexed document without losing anything. */
export async function convertsExactly(imagePath: string): Promise<boolean> {
  const image = await loadProjectImage(imagePath)
  const colors = new Set<number>()
  const d = image.data
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]!
    if (a === 0) continue
    if (a !== 255) return false
    colors.add((d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!)
    if (colors.size > 255) return false
  }
  return image.width <= 1024 && image.height <= 1024
}

/** The `*.sprite.json` beside the image that cuts it into frames, if any ("<name>.sprite.json" first). */
export async function sheetUsing(imagePath: string): Promise<string | null> {
  const folder = folderOf(imagePath)
  const files: string[] = []
  const walk = (nodes: FileNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'directory') { if (n.path === folder || folder.startsWith(`${n.path}/`)) walk(n.children ?? []) }
      else if (folderOf(n.path) === folder && n.path.toLowerCase().endsWith('.sprite.json')) files.push(n.path)
    }
  }
  walk(await bridge.invoke('project:listFiles').catch(() => [] as FileNode[]))
  const own = `${folder ? `${folder}/` : ''}${stem(imagePath)}.sprite.json`
  files.sort((a, b) => Number(b === own) - Number(a === own))
  for (const path of files) {
    const text = await pixelIo().read(path).catch(() => null)
    const parsed = text === null ? null : parseSpriteSheet(text)
    if (parsed?.ok && resolveDocRelative(path, parsed.sheet.image) === imagePath) return path
  }
  return null
}

async function freeDocPath(base: string): Promise<string> {
  const taken = async (p: string) => pixelStore.getState().paths.includes(p) || (await pixelIo().read(p)) !== null
  let path = `${base}${PIXEL_FILE_SUFFIX}`
  for (let n = 2; await taken(path); n++) path = `${base} ${n}${PIXEL_FILE_SUFFIX}`
  return path
}

/**
 * The pixel document to edit `imagePath` with (found or created). Null
 * after telling the user why when it can't be made.
 */
export async function documentForImage(imagePath: string, options: { writeBack?: boolean | 'auto' } = {}): Promise<string | null> {
  if (isPixelDocPath(imagePath)) return imagePath
  try {
    const existing = await documentExporting(imagePath)
    if (existing) return existing
    const image = await loadProjectImage(imagePath)
    const exact = await convertsExactly(imagePath)
    let writeBack = options.writeBack === 'auto' || options.writeBack === undefined ? exact : options.writeBack
    const folder = folderOf(imagePath)
    const prefix = folder ? `${folder}/` : ''
    const file = (p: string) => p.split('/').pop()!

    // A sprite sheet: its frames and animations, written back to the image and the sheet.
    const sheet = await sheetUsing(imagePath)
    if (sheet) {
      const path = await freeDocPath(`${prefix}${stem(imagePath)}${writeBack ? '' : '-pixel'}`)
      await pixelHandlers['pixel.import'](byUser({ source: sheet, path, ...(writeBack ? { colors: 255, export: { image: file(imagePath), sheet: file(sheet) } } : {}) }))
      toast.info(`Opened ${file(imagePath)} with its frames`, { description: writeBack ? `Frames and animations come from ${file(sheet)}; saving updates both files.` : `Frames and animations come from ${file(sheet)}. It has more colors or soft edges than pixel art keeps, so it was converted into ${file(path)}; the originals stay as they were.` })
      return path
    }
    // Looks like a sheet without one: the user confirms the sheet editor's cut.
    const cut = autoCut(image)
    let frames: { x: number; y: number; width: number; height: number }[] | undefined
    if (cut) {
      const choice = await askSheetCut({ imagePath, image, frames: cut.frames, columns: cut.grid.columns, rows: cut.grid.rows })
      if (choice === null) return null
      if (choice === 'frames') {
        frames = cut.frames
        // Written back only when the image keeps its layout (no gutters to restore).
        if (cut.grid.margin || cut.grid.spacing) writeBack = false
      }
    }
    // Pixel art drawn big, or a picture too big to edit pixel by pixel: show what it becomes first.
    let convert: { pixelSize?: number | false; removeBackground?: boolean; width?: number; height?: number } | null = null
    let toCheck: [number, number][] = []
    let total = 0
    if (!writeBack && !frames) {
      // Looked at off the main thread. A big picture gets the dialog at once (it shows a calm
      // "looking" state); a small one only when it turns out to be pixel art drawn big.
      const looking = recoverPixelArtAsync(image)
      const big = image.width > 256 || image.height > 256
      if (big || (await looking)) {
        const choice = await askPixelArt({ imagePath, image, recovery: looking, mode: 'open' })
        if (choice === null) return null
        if (choice.kind === 'sprite') {
          convert = { pixelSize: choice.pixelSize, removeBackground: choice.removeBackground }
          // The most doubtful first; a few dozen rings is what a person can go through.
          total = choice.recovery.doubtful.length
          toCheck = choice.recovery.doubtful.slice(0, RINGS).map((d) => [d.x, d.y])
        } else convert = { pixelSize: false, width: choice.width, height: choice.height }
      }
    }
    const path = await freeDocPath(`${prefix}${stem(imagePath)}${writeBack ? '' : '-pixel'}`)
    if (frames) {
      const sheetName = `${stem(imagePath)}.sprite.json`
      const sheetFree = (await pixelIo().read(`${prefix}${sheetName}`)) === null
      await pixelHandlers['pixel.import'](byUser({
        source: imagePath, path, frames,
        ...(writeBack ? { colors: 255, export: { image: file(imagePath), columns: cut!.grid.columns, ...(sheetFree ? { sheet: sheetName } : { imageOnly: true }) } } : image.width > 256 || image.height > 256 ? {} : { colors: 32 }),
      }))
      toast.info(`Made ${file(path)} with ${frames.length} frames`, { description: writeBack ? `Saving writes the frames back into ${file(imagePath)}${sheetFree ? ` and adds ${sheetName} so the game can play them` : ''}.` : `${file(imagePath)} stays as it was.` })
      return path
    }
    await pixelHandlers['pixel.import'](byUser({
      source: imagePath,
      path,
      // Writing back: the image's own size (no pixel-grid recovery) and only the image itself, so the file
      // keeps its name, place and layout and no sprite sheet is added beside it. Otherwise the export gets
      // names of its own (the store never writes over existing files).
      ...(writeBack
        ? { width: image.width, height: image.height, colors: 255, export: { image: imagePath.split('/').pop()!, imageOnly: true } }
        : convert ?? (image.width > 256 || image.height > 256 ? {} : { colors: 32 })),
    }))
    if (convert && convert.pixelSize !== false) {
      const made = pixelStore.getState().files[path]?.doc
      setPendingFindings(path, toCheck)
      toast.info(`Made ${path.split('/').pop()}${made ? `, a ${made.width} × ${made.height} sprite` : ''}`, {
        description: toCheck.length
          ? `${toCheck.length} pixel${toCheck.length === 1 ? '' : 's'} worth a second look ${toCheck.length === 1 ? 'is' : 'are'} ringed on the canvas${total > toCheck.length ? ` (the most doubtful of ${total})` : ''}: check ${toCheck.length === 1 ? 'it' : 'them'}, or ask the AI to fix just those. Esc hides the rings. ${imagePath.split('/').pop()} stays as it was.`
          : `Every pixel came out clean. ${imagePath.split('/').pop()} stays as it was.`,
      })
      return path
    }
    if (writeBack && !exact) toast.info(`Simplified ${imagePath.split('/').pop()} to pixel art`, { description: 'It had more than 255 colors or soft see-through edges. Saving writes the simplified version into the same file; Undo in the studio does not bring the original back, so keep a copy if it matters.' })
    if (!writeBack) toast.info(`Made ${path.split('/').pop()}`, { description: `${imagePath.split('/').pop()} has more colors or soft edges than pixel art keeps, so it was converted into a new picture${convert?.width ? ` of ${convert.width} × ${convert.height}` : ''}; the original stays as it was.` })
    return path
  } catch (err) {
    toast.error('That image can’t be opened as pixel art', { description: friendlyError(err) })
    return null
  }
}
