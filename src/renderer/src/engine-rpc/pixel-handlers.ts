/**
 * Engine RPC handlers for pixel art (the agent's pixel tools). Every change
 * goes through the live pixel store, so it appears in the editor at once,
 * saves and exports like the user's own edits, and is undoable ("AI: ...").
 * Results are short text plus, by default, a preview image, so the loop
 * "draw, look, fix" takes one call per step.
 */
import { z } from 'zod'
import { originLabel, originOf } from './origin'
import { checkDocument } from '@shared/pixel/analysis'
import { analyzeMotion, motionText } from '@shared/pixel/motion'
import { flattenFrame, resolveDocRelative } from '@shared/pixel/compose'
import { parseHex, toHex, type Rgba } from '@shared/pixel/color'
import { describeDoc, describeGrid } from '@shared/pixel/describe'
import { exportBaseCandidates, sourceStem } from '@shared/pixel/export-names'
import { createPixelDoc, isPixelDocPath, PIXEL_FILE_SUFFIX, pixelDocBaseName, type PixelDoc } from '@shared/pixel/format'
import { applyPixelOps, compactFrames, resolveFrames, resolveLayer, setCels, type FrameSel } from '@shared/pixel/ops'
import { PixelOpSchema, PreviewParamsSchema, FrameSelSchema } from '@shared/pixel/ops-schema'
import { buildPaletteModel } from '@shared/pixel/palette-model'
import { BUILTIN_PALETTES, builtinPalette } from '@shared/pixel/palettes'
import { checkPixelStyle, defaultPixelStyle } from '@shared/art-guide'
import { BUILTIN_STYLES, PIXEL_STYLE_SUFFIX, builtinStyle, parsePixelStyle, styleNotes, type PixelStyle } from '@shared/pixel/styles'
import { encodePng, type RgbaImage } from '@shared/pixel/png'
import { extractPalette, imageToPixelArt, snapToPalette } from '@shared/pixel/quantize'
import { autoPixelize, compareToReference, describeDoubtful, detailCeiling, recoverPixelArt, referenceToCanvas, removeBackground, type PixelArtRecovery, type ReferencePlacement } from '@shared/pixel/reference'
import { fitImage, renderPreview, renderReferenceCompare, type PreviewMode } from '@shared/pixel/render'
import type { PixelPreviewParams, PixelRpcMethods, PixelToolResult } from '@shared/pixel/rpc'
import { parseSpriteSheet, sheetFrames } from '@shared/sprite'
import type { EngineCapture } from '@shared/engine-rpc'
import { bytesToBase64 } from '@shared/pixel/base64'
import { encodeGif } from '@shared/pixel/gif'
import { readAseprite, writeAseprite } from '@shared/pixel/aseprite'
import type { Rgba8 } from '@shared/pixel/compose'
import {
  applyPixel,
  createPixelDocFile,
  file as pixelFile,
  normalizePath,
  openPixelDoc,
  pixelIo,
  pixelStore,
  redoPixel,
  replacePixelDoc,
  savePixelNow,
  undoPixel,
} from '@/store/pixel'
import { runPixelScript } from '@/store/pixel-script'
import { buildExportAsync } from '@/store/pixel-export'
import { loadProjectImage } from '@/store/pixel-images'
import { fitPixelGridAsync } from '@/store/pixel-grid'

type Handlers = {
  [M in keyof PixelRpcMethods]: (params: PixelRpcMethods[M]['params']) => Promise<PixelToolResult> | PixelToolResult
}

// --- helpers -----------------------------------------------------------------------------------

export function capture(img: Rgba8, maxSize = 1024): EngineCapture {
  const fitted = fitImage(img, maxSize)
  return { mimeType: 'image/png', base64: bytesToBase64(encodePng(fitted, { level: 6 })), width: fitted.width, height: fitted.height }
}

/** "hero", "art/hero", "art/hero.pixel.json" or a unique file name -> the document path. */
export function docPath(ref: string): string {
  let p = normalizePath(ref.trim())
  if (!isPixelDocPath(p)) p += PIXEL_FILE_SUFFIX
  const paths = pixelStore.getState().paths
  if (paths.includes(p) || pixelStore.getState().files[p]) return p
  // A bare name ("hero") may find a document in any folder; a path with folders means exactly that path.
  if (ref.includes('/')) return p
  const base = p.split('/').pop()!
  const byName = paths.filter((x) => x.split('/').pop() === base)
  return byName.length === 1 ? byName[0]! : p
}

export async function openDoc(ref: string): Promise<{ path: string; doc: PixelDoc }> {
  const path = docPath(ref)
  try {
    return { path, doc: await openPixelDoc(path) }
  } catch (err) {
    const known = pixelStore.getState().paths
    const message = err instanceof Error ? err.message : String(err)
    // A document that exists but does not read was almost always edited by hand: say which tool does it.
    const handEdited = !/not (exist|found)|ENOENT|no such/i.test(message)
      ? ' Pixel documents are written only by the pixel tools (cels are compressed): do not edit .pixel.json by hand or with scripts. A blank document of any size: pixel_create {path, width, height, palette: "<other doc>" to share colors, layers: [...]}; drawing, layers, frames, size: pixel_draw (or pixel_script).'
      : ''
    throw new Error(`${message}${handEdited}${known.length ? ` Documents: ${known.slice(0, 20).join(', ')}.` : ' Create one with pixel_create.'}`)
  }
}

/** Path of a project file relative to the document's folder. */
function relativeFromDoc(doc: string, target: string): string {
  const from = doc.split('/').slice(0, -1)
  const to = normalizePath(target).split('/')
  let i = 0
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++
  return [...from.slice(i).map(() => '..'), ...to.slice(i)].join('/')
}

function framesOf(doc: PixelDoc, sel: FrameSel | undefined, fallback: number[]): number[] {
  return resolveFrames(doc, sel, fallback)
}

export function previewFor(path: string, doc: PixelDoc, p: PixelPreviewParams, touchedFrames: number[], touchedLayers?: string[]): EngineCapture | undefined {
  const frames = p.frames !== undefined ? framesOf(doc, p.frames, [0]) : touchedFrames.length ? touchedFrames : [0]
  const mode: PreviewMode = (p.mode === 'reference' ? 'frame' : p.mode) ?? (frames.length > 1 ? 'frames' : 'context')
  const layers = p.layers?.map((l) => resolveLayer(doc, l).id) ?? undefined
  void touchedLayers
  const img = renderPreview(doc, {
    mode,
    frames: mode === 'context' || mode === 'frame' || mode === 'compare' ? [frames[0]!] : frames,
    layers,
    // Compare with the state before the last change (the change that produced this preview).
    before: mode === 'compare' ? pixelFile(path)?.past[pixelFile(path)!.past.length - 1]?.doc : undefined,
    region: p.region,
    scale: p.scale,
    grid: p.grid ?? (mode === 'context' || mode === 'frame'),
    coords: p.coords ?? (mode === 'context' || mode === 'frame' || mode === 'compare'),
    background: p.background,
    maxSize: p.maxSize ?? 1024,
  })
  return capture(img, p.maxSize ?? 1024)
}

function qualityLines(doc: PixelDoc, frames: number[], limit = 4): string[] {
  const report = checkDocument(doc, { frames, palette: false })
  return report.issues.slice(0, limit).map((i) => `- ${i.message}`)
}

export function paletteFromParam(param: PixelRpcMethods['pixel.create']['params']['palette'], fallback = 'meadow'): Promise<{ colors: { name: string; color: string; key?: string }[]; ramps: { name: string; colors: (number | string)[] }[]; from: string }> | { colors: { name: string; color: string; key?: string }[]; ramps: { name: string; colors: (number | string)[] }[]; from: string } {
  if (Array.isArray(param)) return { colors: param, ramps: [], from: 'given colors' }
  const name = param ?? fallback
  const builtin = builtinPalette(name)
  if (builtin) return { colors: builtin.colors, ramps: builtin.ramps, from: `built-in palette "${builtin.name}"` }
  if (isPixelDocPath(name) || name.includes('/')) {
    return openDoc(name).then(({ path, doc }) => ({
      colors: doc.palette.map((p) => ({ name: p.name, color: toHex(p.color), key: p.key })),
      ramps: doc.ramps,
      from: `the palette of ${path}`,
    }))
  }
  throw new Error(`Unknown palette "${name}". Built-in palettes: ${BUILTIN_PALETTES.map((p) => `${p.name} (${p.colors.length}: ${p.mood.split(':')[0]})`).join('; ')}. Or pass a document path to share its palette, or a list of colors.`)
}

export function resolveRampRefs(colors: { name: string }[], ramps: { name: string; colors: (number | string)[] }[]): { name: string; colors: number[] }[] {
  return ramps.map((r) => ({
    name: r.name,
    colors: r.colors.map((c) => {
      if (typeof c === 'number') return c
      const i = colors.findIndex((x) => x.name === c)
      if (i < 0) throw new Error(`Ramp "${r.name}" names an unknown color "${c}".`)
      return i + 1
    }),
  }))
}

/**
 * Default document for an import: "<name>.pixel.json" next to the source, or "<name>-pixel..." when the
 * export that name implies ("<name>.png", "<name>.sprite.json") is the source itself or exists already.
 */
async function safeImportPath(source: string): Promise<string> {
  const folder = source.includes('/') ? source.slice(0, source.lastIndexOf('/') + 1) : ''
  const io = pixelIo()
  const exists = async (p: string) => pixelStore.getState().paths.includes(p) || (await io.read(p)) !== null || (await io.readBytes(p)) !== null
  for (const base of exportBaseCandidates(sourceStem(source))) {
    const doc = `${folder}${base}${PIXEL_FILE_SUFFIX}`
    const image = `${folder}${base}.png`
    const sheet = `${folder}${base}.sprite.json`
    if (image === source || sheet === source) continue
    if (!(await exists(doc)) && !(await exists(image)) && !(await exists(sheet))) return doc
  }
  throw new Error('No free name for the document; give a path.')
}

// --- references ----------------------------------------------------------------------------------

const scoreHistory = new Map<string, number[]>()

async function referenceImage(path: string, doc: PixelDoc, refId?: string): Promise<{ image: RgbaImage; placement: ReferencePlacement; imagePath: string }> {
  const ref = refId ? doc.references.find((r) => r.id === refId) : doc.references[doc.references.length - 1]
  if (!ref) throw new Error(`${path} has no reference image. Start with pixel_reference (image, doc).`)
  const imagePath = resolveDocRelative(path, ref.image)
  if (!imagePath) throw new Error(`Reference ${ref.id} points outside the project.`)
  const raw = await loadProjectImage(imagePath)
  // The comparison uses the subject without its flat backdrop, as the first pass does (areas of
  // the backdrop color inside the subject, like a face in shadow, stay part of it).
  const image = removeBackground(raw, { enclosed: 'keep' }).image
  // Pixel art drawn big, placed pixel for pixel: the drawing should match its recovered pixels,
  // not the blur and backdrop edges of the big picture.
  // The grid is found off the main thread (kept for the image); what follows reuses it.
  if (raw.width > 32 || raw.height > 32) await fitPixelGridAsync(raw)
  const recovery = raw.width > 32 || raw.height > 32 ? recoverPixelArt(raw) : null
  if (recovery && ref.crop) {
    const cell = Math.max(recovery.grid.cellW, recovery.grid.cellH)
    const same = Math.abs(ref.width - recovery.image.width) <= 1 && Math.abs(ref.height - recovery.image.height) <= 1
      && Math.abs(ref.crop.x - recovery.sourceRect.x) < cell && Math.abs(ref.crop.y - recovery.sourceRect.y) < cell
      && Math.abs(ref.crop.w - recovery.sourceRect.w) < cell && Math.abs(ref.crop.h - recovery.sourceRect.h) < cell
    if (same) return { image: recovery.image, placement: { crop: null, x: ref.x, y: ref.y, width: recovery.image.width, height: recovery.image.height }, imagePath }
  }
  return { image, placement: ref, imagePath }
}

async function scoreAgainstReference(path: string, doc: PixelDoc, frame: number, layer?: string) {
  const { image, placement, imagePath } = await referenceImage(path, doc)
  const art = flattenFrame(doc, frame, layer ? { layers: [resolveLayer(doc, layer).id], includeHidden: true } : { forExport: true })
  const ref = referenceToCanvas(image, placement, doc.width, doc.height, 1)
  const comparison = compareToReference(art, ref, { palette: doc.palette.map((p) => p.color), ramps: doc.ramps })
  const ceiling = detailCeiling(image, placement, doc.width, doc.height, doc.palette.map((p) => p.color))
  const history = [...(scoreHistory.get(path) ?? []), comparison.score].slice(-30)
  scoreHistory.set(path, history)
  const scale = Math.max(2, Math.min(16, Math.floor(1500 / (4 * (doc.width + 6))), Math.floor(900 / (doc.height + 12))))
  const picture = renderReferenceCompare({ art, referenceFine: referenceToCanvas(image, placement, doc.width, doc.height, scale), errorMap: comparison.errorMap, regions: comparison.regions, scale, title: `SCORE ${comparison.score}` })
  // Craft: what the score cannot see (a faithful copy can still be badly made pixel art).
  const craft = checkDocument(doc, { frames: [frame], palette: false }).issues.filter((i) => ['stray', 'jaggy', 'translucent', 'banding', 'pillow', 'edge'].includes(i.kind)).map((i) => i.message)
  let edge = 0
  let dark = 0
  for (let y = 0; y < art.height; y++) for (let x = 0; x < art.width; x++) {
    const o = (y * art.width + x) * 4
    if (!art.data[o + 3]) continue
    const outside = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
      const xx = x + dx!
      const yy = y + dy!
      return xx < 0 || yy < 0 || xx >= art.width || yy >= art.height || !art.data[(yy * art.width + xx) * 4 + 3]
    })
    if (!outside) continue
    edge++
    if (0.3 * art.data[o]! + 0.59 * art.data[o + 1]! + 0.11 * art.data[o + 2]! < 75) dark++
  }
  if (edge > 12 && dark / edge < 0.5) craft.unshift('No outline: only ' + Math.round((dark / edge) * 100) + '% of the silhouette edge is dark. Sprites read far better at game size with one: pixel_draw op outline (auto, or selective for a softer lit side).')
  return { comparison, ceiling, history, picture, imagePath, craft }
}

function scoreText(c: Awaited<ReturnType<typeof scoreAgainstReference>>): string {
  const { comparison: r, ceiling, history } = c
  const lines: string[] = []
  const prev = history.length > 1 ? history[history.length - 2]! : null
  lines.push(`Match ${r.score}/100 (silhouette ${r.silhouette}, tone ${r.tone}, detail ${r.detail})${prev !== null ? `, ${r.score >= prev ? '+' : ''}${(r.score - prev).toFixed(1)} since the last score` : ''}. Progress: ${history.map((s) => s.toFixed(0)).join(' > ')}.`)
  lines.push(`At ${'this size'} a faithful sprite can reach about ${ceiling.ceiling} (${Math.round(ceiling.lostShare * 100)}% of the reference's detail is finer than one canvas pixel).${ceiling.suggestedSize ? ` For more detail use about ${ceiling.suggestedSize[0]}x${ceiling.suggestedSize[1]} (pixel_draw op resize, then pixel_reference action "start" again).` : ''}`)
  if (r.regions.length) {
    lines.push('Regions that differ most (canvas coordinates; boxed and numbered in the image):')
    for (const g of r.regions) lines.push(`${g.rank}. [${g.kind}, ${Math.round(g.weight * 100)}% of the difference] ${g.message}`)
  } else lines.push('No region differs noticeably.')
  if (c.craft.length) lines.push('Craft (pixel-art quality the score does not measure):', ...c.craft.slice(0, 4).map((m) => '- ' + m))
  const target = Math.min(90, ceiling.ceiling - 3)
  const stalled = history.length >= 3 && history[history.length - 1]! - history[history.length - 3]! < 1
  if (r.score >= target && c.craft.length) lines.push(`The match is good (${r.score} >= ${target.toFixed(0)}). Fix the craft notes above while keeping the score above ${(target - 3).toFixed(0)}, then animate.`)
  else if (r.score >= target) lines.push(`STOP: the score is at or above ${target.toFixed(0)}, the practical target at this size. Polish by eye (pixel_view pictures), then animate.`)
  else if (stalled) lines.push('STOP or change approach: the last two fixes gained less than 1 point. Look at the comparison image: the remaining difference may be the style simplification pixel art needs; judge by eye.')
  else lines.push(`Next: fix region 1 (and 2 if quick) with pixel_draw, then pixel_reference action "score". Target ${target.toFixed(0)}.`)
  return lines.join('\n')
}

/** What a recovery of pixel art drawn big found, for the AI (sizes, background, doubtful pixels). */
function recoveryText(r: PixelArtRecovery): string {
  const { grid, image } = r
  const lines = [`The image is pixel art drawn big: recovered its ${image.width}x${image.height} pixels (each about ${grid.cellW.toFixed(1)}x${grid.cellH.toFixed(1)} image px; sure: ${Math.round(grid.confidence * 100)}%).`]
  if (r.background.removed) lines.push(`Removed its flat background${r.background.kept.length ? `; kept ${r.background.kept.length} area${r.background.kept.length === 1 ? '' : 's'} of the backdrop color inside the subject (erase any that are holes)` : ''}.`)
  lines.push(recoveryHint(r.doubtful, r))
  return lines.join(' ')
}

function recoveryHint(doubtful: PixelArtRecovery['doubtful'], r: PixelArtRecovery): string {
  const sizes = r.grid.fit?.alternatives.slice(0, 2).map((a) => `${a.cellW.toFixed(1)} (${a.columns}x${a.rows} for the whole image)`)
  return [
    doubtful.length
      ? `${doubtful.length} doubtful pixel${doubtful.length === 1 ? '' : 's'} (the cell held more than one color, or is the backdrop color): ${describeDoubtful(doubtful)}. Check these with pixel_view and fix only them; the rest is the artist's.`
      : 'No doubtful pixels.',
    `If the pixel size looks wrong, call again with pixelSize${sizes?.length ? ` (other fits: ${sizes.join(', ')})` : ''}.`,
  ].join(' ')
}

// --- handlers -------------------------------------------------------------------------------------

export const pixelHandlers: Handlers = {
  async 'pixel.list'() {
    const { paths, connected } = pixelStore.getState()
    if (!connected) throw new Error('No project is open in the editor.')
    const lines = [paths.length ? `Pixel documents: ${paths.join(', ')}` : 'No pixel documents yet. Create one with pixel_create (also from an image with source) or pixel_reference.']
    lines.push(`Built-in palettes: ${BUILTIN_PALETTES.map((p) => `${p.name} (${p.colors.length} colors) ${p.mood}`).join(' | ')}`)
    lines.push(`Built-in styles (pixel_create style): ${BUILTIN_STYLES.map((s) => `${s.name}: ${s.description}`).join(' | ')}`)
    return { text: lines.join('\n') }
  },

  async 'pixel.create'(params) {
    const path = docPath(params.path)
    const exists = pixelStore.getState().paths.includes(path) || (await pixelIo().read(path)) !== null
    if (exists) {
      if (params.mustBeNew) throw new Error(`${path} exists already.`)
      const { doc } = await openDoc(path)
      return { text: `${path} exists already; opened it.\n${describeDoc(doc, path)}` }
    }
    let style: PixelStyle | null = null
    if (!params.style && !params.palette && !params.ramps) {
      const name = await defaultPixelStyle(pixelIo().read)
      if (name) style = builtinStyle(name) ?? null
    }
    if (params.style) {
      if (params.style.toLowerCase().endsWith(PIXEL_STYLE_SUFFIX)) {
        const text = await pixelIo().read(normalizePath(params.style))
        if (text === null) throw new Error(`The style ${params.style} does not exist.`)
        const parsed = parsePixelStyle(text)
        if (!parsed.ok) throw new Error(`${params.style} is not a valid style: ${parsed.error}`)
        style = parsed.style
      } else {
        style = builtinStyle(params.style) ?? null
        if (!style) throw new Error(`Unknown style "${params.style}". Built-in styles: ${BUILTIN_STYLES.map((s) => s.name).join(', ')}; or a project *${PIXEL_STYLE_SUFFIX} file.`)
      }
    }
    const pal = await paletteFromParam(params.palette ?? style?.palette)
    const ramps = resolveRampRefs(pal.colors, params.ramps ?? pal.ramps)
    const doc = createPixelDoc({
      width: params.width,
      height: params.height,
      palette: pal.colors,
      ramps,
      layers: params.layers,
      frames: params.frames,
      frameDuration: params.frameDuration,
      base: pixelDocBaseName(path),
      normalMap: params.normalMap,
      pixelsPerUnit: params.pixelsPerUnit ?? style?.pixelsPerUnit,
      pivot: params.pivot,
    })
    if (style) {
      doc.light = [style.light[0], style.light[1]]
      doc.notes = styleNotes(style)
    }
    if (params.notes) doc.notes = doc.notes ? `${doc.notes}
${params.notes}` : params.notes
    await createPixelDocFile(path, doc)
    return { text: `Created ${path} with ${pal.from}.\n${describeDoc(doc, path, { checks: false })}` }
  },

  async 'pixel.inspect'(params) {
    const { path, doc } = await openDoc(params.doc)
    const f = pixelFile(path)
    let text = describeDoc(doc, path, { checks: params.checks, scripts: params.scripts })
    const style = params.checks === false ? undefined : await defaultPixelStyle(pixelIo().read)
    if (style) {
      const checks = checkPixelStyle(doc, { style })
      text += '\nArt direction (' + style + '): ' + checks.map((r) => r.label + (r.match ? ' matches' : ' differs · ' + r.detail)).join(', ')
    }
    if (f?.warnings.length) text += `\nRepaired when read: ${f.warnings.join(' ')}`
    if (f?.conflicts.length) text += `\nLast merge with the file kept the editor's version of: ${f.conflicts.join(', ')}`
    if (params.grid) {
      const layer = params.grid.layer ? resolveLayer(doc, params.grid.layer).id : undefined
      text += `\n${describeGrid(doc, { layer, frame: params.grid.frame, rect: params.grid.rect, merged: params.grid.merged || !layer })}`
    }
    if (f && (f.past.length || f.future.length)) text += `\nHistory: ${f.past.length} step${f.past.length === 1 ? '' : 's'} to undo (last: ${f.past[f.past.length - 1]?.label ?? '-'}), ${f.future.length} to redo.`
    return { text }
  },

  async 'pixel.apply'(params) {
    const { path, doc: before } = await openDoc(params.doc)
    const result = applyPixel(path, params.ops, { target: { layer: params.layer, frames: params.frames }, label: params.label, source: 'ai' })
    const doc = result.doc
    const frames = [...new Set(result.cels.map((c) => c.frame))].sort((a, b) => a - b)
    const lines = [...result.summary]
    if (!result.cels.length && !result.structure) lines.push('Nothing changed (the pixels were already like that, or the shape was outside the canvas or the mask).')
    const checked = frames.length ? frames.slice(0, 8) : []
    const issues = checked.length ? qualityLines(doc, checked) : []
    if (issues.length) lines.push('Quality checks on the changed frames:', ...issues)
    void before
    const preview = params.preview === false ? undefined : previewFor(path, doc, typeof params.preview === 'object' ? params.preview : {}, frames)
    return { text: lines.join('\n'), image: preview, data: { cels: result.cels, pixels: result.pixels } }
  },

  async 'pixel.script'(params) {
    const { path } = await openDoc(params.doc)
    const run = await runPixelScript(path, { source: params.source, script: params.script, name: params.name, seed: params.seed, layer: params.layer, uses: params.uses, timeoutMs: params.timeoutMs, save: params.save, source_: 'ai' })
    const doc = run.result.doc
    const frames = [...new Set(run.result.cels.map((c) => c.frame))].sort((a, b) => a - b)
    const lines = [`Ran in ${run.ms} ms.`, ...run.summary]
    if (run.logs.length) lines.push(`log(): ${run.logs.slice(0, 20).join(' | ')}`)
    const issues = frames.length ? qualityLines(doc, frames.slice(0, 8)) : []
    if (issues.length) lines.push('Quality checks:', ...issues)
    const preview = params.preview === false ? undefined : previewFor(path, doc, typeof params.preview === 'object' ? params.preview : {}, frames)
    return { text: lines.join('\n'), image: preview }
  },

  async 'pixel.preview'(params) {
    const { path, doc } = await openDoc(params.doc)
    if (params.mode === 'reference') {
      const frame = framesOf(doc, params.frames, [0])[0]!
      const scored = await scoreAgainstReference(path, doc, frame, params.layers?.[0])
      return { text: scoreText(scored), image: capture(scored.picture, 1600) }
    }
    if (params.mode === 'compare') {
      const f = pixelFile(path)!
      const steps = Math.max(1, params.compareSteps ?? 1)
      const before = f.past[f.past.length - steps]?.doc ?? f.past[0]?.doc
      if (!before) return { text: 'There is no earlier version to compare with yet.', image: previewFor(path, doc, { ...params, mode: 'context' }, [0]) }
      const frames = framesOf(doc, params.frames, [0])
      const img = renderPreview(doc, { mode: 'compare', before, frames, layers: params.layers?.map((l) => resolveLayer(doc, l).id), region: params.region, scale: params.scale, grid: params.grid, coords: params.coords, background: params.background, maxSize: params.maxSize })
      return { text: `Before: ${f.past[f.past.length - steps]?.label ?? 'the first version'}; after: now.`, image: capture(img, (params.maxSize ?? 1024) * 2) }
    }
    const frames = framesOf(doc, params.frames, params.mode === 'frames' || params.mode === 'onion' ? doc.frames.map((_, i) => i) : [0])
    const image = previewFor(path, doc, params, frames)
    let text = `${path}: ${params.mode ?? (frames.length > 1 ? 'frames' : 'context')} preview of frame${frames.length > 1 ? 's' : ''} ${compactFrames(frames)}.`
    // The motion picture: step sizes and the motion checks for the frames shown (as one clip, or the animation they are).
    if (params.mode === 'onion' && frames.length > 1) {
      const anim = doc.animations.find((a) => a.from === frames[0] && a.to === frames[frames.length - 1])
      const motion = motionText([analyzeMotion(doc, anim ?? { name: 'frames', loop: true }, frames.slice(0, 64), { layers: params.layers?.map((l) => resolveLayer(doc, l).id) })])
      if (motion) text += `\n${motion}`
    }
    return { text, image }
  },

  async 'pixel.import'(params) {
    const source = normalizePath(params.source)
    if (/.(ase|aseprite)$/i.test(source) && !params.into) {
      const bytes = await pixelIo().readBytes(source)
      if (!bytes) throw new Error(`${source} does not exist.`)
      const path = params.path ? docPath(params.path) : await safeImportPath(source)
      if (pixelStore.getState().paths.includes(path) || (await pixelIo().read(path)) !== null) throw new Error(`${path} exists already; give another path.`)
      const { doc, warnings } = readAseprite(bytes, pixelDocBaseName(path))
      await createPixelDocFile(path, doc)
      return { text: `Created ${path} from the Aseprite file ${source}. ${warnings.join(' ')}
${describeDoc(doc, path)}`, image: previewFor(path, doc, {}, doc.frames.length > 1 ? doc.frames.map((_, i) => i) : [0]) }
    }
    let image: RgbaImage
    let frameRects: { x: number; y: number; width: number; height: number }[] | null = null
    let animations: { name: string; frames: (number | string)[]; fps: number; loop: boolean }[] = []
    let ppu: number | undefined
    let pivot: [number, number] | undefined
    if (source.toLowerCase().endsWith('.sprite.json')) {
      const text = await pixelIo().read(source)
      if (text === null) throw new Error(`${source} does not exist.`)
      const parsed = parseSpriteSheet(text)
      if (!parsed.ok) throw new Error(`${source} is not a valid sprite sheet: ${parsed.error}`)
      const imagePath = resolveDocRelative(source, parsed.sheet.image)
      if (!imagePath) throw new Error('The sheet image is outside the project.')
      image = await loadProjectImage(imagePath)
      frameRects = sheetFrames(parsed.sheet, image.width, image.height)
      animations = Object.entries(parsed.sheet.animations).map(([name, a]) => ({ name, frames: a.frames, fps: a.fps, loop: a.loop }))
      ppu = parsed.sheet.pixelsPerUnit
      pivot = parsed.sheet.pivot
    } else {
      image = await loadProjectImage(source)
      if (params.frames) {
        const outside = params.frames.find((r) => r.x + r.width > image.width || r.y + r.height > image.height)
        if (outside) throw new Error(`Frame ${outside.x},${outside.y} ${outside.width}x${outside.height} lies outside the ${image.width}x${image.height} image.`)
        if (params.frames.some((r) => r.width !== params.frames![0]!.width || r.height !== params.frames![0]!.height)) throw new Error('All frames must have the same size.')
        frameRects = params.frames
      }
    }

    // Pixel art drawn big (AI "pixel art", resized exports): recover its true pixels first.
    const notes: string[] = []
    let recovered = false
    if (!frameRects && !params.width && !params.height && params.pixelSize !== false) {
      await fitPixelGridAsync(image, { cell: params.pixelSize || undefined })
      const recovery = recoverPixelArt(image, { cell: params.pixelSize || undefined, removeBackground: params.removeBackground === true })
      if (recovery && recovery.image.width >= 4 && recovery.image.height >= 4) {
        image = recovery.image
        recovered = true
        notes.push(recoveryText(recovery))
      }
    }
    const fw = frameRects?.[0]?.width ?? image.width
    const fh = frameRects?.[0]?.height ?? image.height
    const width = params.width ?? fw
    const height = params.height ?? fh
    if (width > 1024 || height > 1024) throw new Error(`The result would be ${width}x${height}; give width/height of at most 1024 to convert it down.${!recovered && !frameRects ? ' (It does not look like pixel art drawn big; if it is, give pixelSize: the size of one of its pixels in image pixels.)' : ''}`)
    const crops = frameRects ?? [{ x: 0, y: 0, width: image.width, height: image.height }]
    const crop = (r: { x: number; y: number; width: number; height: number }): RgbaImage => {
      const out = new Uint8ClampedArray(r.width * r.height * 4)
      for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
        const s = ((r.y + y) * image.width + r.x + x) * 4
        out.set(image.data.subarray(s, s + 4), (y * r.width + x) * 4)
      }
      return { width: r.width, height: r.height, data: out }
    }
    const pieces = crops.map(crop)
    // Palette: a named one, or the image's own colors (exact when there are few).
    let palette: Rgba[]
    let paletteFrom: string
    if (params.palette) {
      const pal = await paletteFromParam(params.palette)
      palette = pal.colors.map((c) => parseHex(c.color))
      paletteFrom = pal.from
    } else {
      const all = { width: image.width, height: image.height, data: image.data }
      palette = extractPalette(all, params.colors ?? 32)
      paletteFrom = `${palette.length} colors from the image`
    }
    const rasters = pieces.map((p) => (width === p.width && height === p.height ? snapToPalette(p, palette) : imageToPixelArt(p, { width, height, palette }).raster))
    if (params.into) {
      const { path, doc } = await openDoc(params.into.doc)
      if (params.into.as === 'reference') {
        const r = applyPixel(path, [{ op: 'addReference', image: relativeFromDoc(path, source) }], { source: originOf(params), label: 'Add reference' })
        return { text: `${r.summary.join(' ')}`, image: previewFor(path, r.doc, { mode: 'frame' }, [0]) }
      }
      // As a layer: colors are mapped to the document's palette.
      const target = doc.palette.map((p) => p.color)
      const name = source.split('/').pop()!.replace(/\.[^.]+$/, '')
      let next = applyPixelOps(doc, [{ op: 'addLayer', name }]).doc
      const layer = next.layers[next.layers.length - 1]!
      const updates = pieces.slice(0, next.frames.length).map((p, i) => {
        const fitted = imageToPixelArt(p, { width: Math.min(width, doc.width), height: Math.min(height, doc.height), palette: target }).raster
        const data = new Uint8Array(doc.width * doc.height)
        for (let y = 0; y < fitted.height; y++) for (let x = 0; x < fitted.width; x++) data[y * doc.width + x] = fitted.data[y * fitted.width + x]!
        return { layer: layer.id, frame: (params.into!.frame ?? 0) + i, data }
      }).filter((u) => u.frame < next.frames.length)
      next = setCels(next, updates).doc
      replacePixelDoc(path, next, originLabel(params, `import ${source}`), originOf(params))
      return { text: `Imported ${source} into ${path} as layer ${layer.id} "${name}" (${updates.length} frame${updates.length === 1 ? '' : 's'}, mapped to the document's palette).`, image: previewFor(path, next, {}, updates.map((u) => u.frame)) }
    }
    const path = params.path ? docPath(params.path) : await safeImportPath(source)
    if (pixelStore.getState().paths.includes(path) || (await pixelIo().read(path)) !== null) throw new Error(`${path} exists already; give another path.`)
    const doc = createPixelDoc({ width, height, palette: palette.map((c, i) => ({ name: `c${i + 1}`, color: c })), frames: rasters.length, base: pixelDocBaseName(path), pixelsPerUnit: ppu, pivot, layers: ['Art'] })
    const model = buildPaletteModel(palette)
    doc.ramps = model.ramps.filter((r) => r.length > 1).map((r, i) => ({ name: `ramp${i + 1}`, colors: r }))
    doc.cels.l1 = rasters.map((r) => (r.data.some((v) => v) ? r.data : null))
    // Animations: consecutive frame runs keep their names; others are dropped with a note.
    for (const a of animations) {
      const idx = a.frames.map((f) => (typeof f === 'number' ? f : -1))
      const from = Math.min(...idx)
      const to = Math.max(...idx)
      if (from >= 0 && idx.every((f, i) => f === from + i)) {
        doc.animations.push({ name: a.name, from, to, loop: a.loop, direction: 'forward' })
        for (let f = from; f <= to; f++) doc.frames[f] = { duration: Math.round(1000 / a.fps) }
      } else notes.push(`Animation "${a.name}" uses frames out of order; recreate it with setAnimation after reordering frames.`)
    }
    if (params.export) doc.export = applyPixelOps(doc, [{ op: 'setExport', ...params.export }]).doc.export
    await createPixelDocFile(path, doc, { exportOver: !!params.export })
    const created = pixelFile(path)?.doc
    if (created && !params.export && created.export.image !== doc.export.image) notes.push(`Exports to ${created.export.image} (the usual name was taken; existing files are never replaced).`)
    return { text: `Created ${path} from ${source}: ${width}x${height}, ${rasters.length} frame${rasters.length === 1 ? '' : 's'}, palette: ${paletteFrom}. ${notes.join(' ')}\n${describeDoc(doc, path, { checks: true })}`, image: previewFor(path, doc, {}, rasters.length > 1 ? doc.frames.map((_, i) => i) : [0]) }
  },

  async 'pixel.reference'(params) {
    const imagePath = normalizePath(params.image)
    const raw = await loadProjectImage(imagePath)
    const path = docPath(params.doc)
    const exists = pixelStore.getState().paths.includes(path) || (await pixelIo().read(path)) !== null
    const action = params.action ?? (exists ? 'score' : 'start')
    const layerName = params.layer ?? 'Art'
    const frame = params.frame ?? 0
    let doc: PixelDoc
    const notes: string[] = []
    // Pixels of a recovered sprite worth a second look (canvas coordinates), for the editor to ring.
    let doubtful: [number, number][] = []
    if (!exists) {
      // Size: given, or the recovered pixels of pixel art drawn big (plus a pixel of room), or 32 px on the long side.
      if (params.pixelSize !== false) await fitPixelGridAsync(raw, { cell: params.pixelSize || undefined })
      const recovery = params.pixelSize === false ? null : recoverPixelArt(raw, { cell: params.pixelSize || undefined, removeBackground: params.removeBackground !== false })
      let width = params.width
      let height = params.height
      if (!width || !height) {
        const aspect = raw.width / raw.height
        if (recovery && recovery.image.width <= 256 && recovery.image.height <= 256) {
          width ??= recovery.image.width + 2
          height ??= recovery.image.height + 1
        } else {
          width ??= aspect >= 1 ? 32 : Math.max(8, Math.round(32 * aspect))
          height ??= aspect >= 1 ? Math.max(8, Math.round(32 / aspect)) : 32
        }
      }
      let colors: { name: string; color: string }[]
      let ramps: { name: string; colors: number[] }[] = []
      let from: string
      if (params.palette) {
        const pal = await paletteFromParam(params.palette)
        colors = pal.colors
        ramps = resolveRampRefs(pal.colors, pal.ramps)
        from = pal.from
      } else {
        const extracted = recovery ? extractPalette(recovery.image, params.colors ?? Math.min(64, Math.max(16, recovery.colors))) : extractPalette(removeBackground(raw, { enclosed: 'keep' }).image, params.colors ?? 16)
        colors = extracted.map((c, i) => ({ name: `c${i + 1}`, color: toHex(c) }))
        ramps = buildPaletteModel(extracted).ramps.filter((r) => r.length > 1).map((r, i) => ({ name: `ramp${i + 1}`, colors: r }))
        from = `${colors.length} colors extracted from the reference`
      }
      doc = createPixelDoc({ width, height, palette: colors, ramps, layers: [layerName], base: pixelDocBaseName(path) })
      await createPixelDocFile(path, doc)
      notes.push(`Created ${path} (${width}x${height}, ${from}).`)
    } else doc = (await openDoc(path)).doc
    if (action === 'start') {
      if (params.pixelSize !== false) await fitPixelGridAsync(raw, { cell: params.pixelSize || undefined })
      const layer = doc.layers.find((l) => l.name === layerName || l.id === layerName)
      const result = autoPixelize(raw, {
        width: doc.width,
        height: doc.height,
        palette: doc.palette.map((p) => p.color),
        ramps: doc.ramps,
        placement: params.placement ? { crop: params.placement.crop ?? null, x: params.placement.x, y: params.placement.y, width: params.placement.width, height: params.placement.height } : undefined,
        pixelSize: params.pixelSize,
        removeBackground: params.removeBackground,
      })
      notes.push(...result.notes)
      if (result.recovery) notes.push(recoveryHint(result.doubtful, result.recovery))
      doubtful = result.doubtful.map((d) => [d.x, d.y])
      const ops: Parameters<typeof applyPixelOps>[1][number][] = []
      if (!layer) ops.push({ op: 'addLayer', name: layerName })
      const relative = relativeFromDoc(path, imagePath)
      const existing = doc.references.find((r) => r.image === relative)
      const placement = { x: result.placement.x, y: result.placement.y, width: result.placement.width, height: result.placement.height, crop: result.placement.crop }
      ops.push(existing ? { op: 'updateReference', id: existing.id, ...placement } : { op: 'addReference', image: relative, ...placement })
      let next = applyPixelOps(doc, ops).doc
      const id = next.layers.find((l) => l.name === layerName || l.id === layerName)!.id
      next = setCels(next, [{ layer: id, frame, data: result.raster.data }]).doc
      replacePixelDoc(path, next, originLabel(params, 'first pass from reference'), originOf(params))
      doc = next
      scoreHistory.delete(path)
    }
    const scored = await scoreAgainstReference(path, doc, frame)
    const intro = action === 'start' ? `First pass from ${imagePath} on layer "${layerName}" frame ${frame}. ${notes.join(' ')}` : `Compared ${path} frame ${frame} with ${scored.imagePath}.`
    return { text: `${intro}\n${scoreText(scored)}`, image: capture(scored.picture, 1600), data: { score: scored.comparison.score, regions: scored.comparison.regions, ...(doubtful.length ? { doubtful } : {}) } }
  },

  async 'pixel.history'(params) {
    const { path } = await openDoc(params.doc)
    const undone = params.undo ? undoPixel(path, params.undo) : 0
    const redone = params.redo ? redoPixel(path, params.redo) : 0
    const f = pixelFile(path)!
    return { text: `${undone ? `Undid ${undone} step${undone === 1 ? '' : 's'}. ` : ''}${redone ? `Redid ${redone} step${redone === 1 ? '' : 's'}. ` : ''}${f.past.length} step${f.past.length === 1 ? '' : 's'} left to undo${f.past.length ? ` (last: ${f.past[f.past.length - 1]!.label})` : ''}, ${f.future.length} to redo.`, image: previewFor(path, f.doc!, {}, [0]) }
  },

  async 'pixel.export'(params) {
    const { path, doc } = await openDoc(params.doc)
    await savePixelNow(path)
    const files = await buildExportAsync(doc, path)
    const f = pixelFile(path)
    const lines = [`Saved ${path} and exported ${files.image.path} (${doc.frames.length} frame${doc.frames.length === 1 ? '' : 's'} in ${files.columns} column${files.columns === 1 ? '' : 's'})${files.sheet ? `, ${files.sheet.path}` : ' (image only, no sprite sheet)'}${files.normal ? `, ${files.normal.path}` : ''}.`]
    const anims = Object.keys(files.sheetData.animations)
    const used = files.sheet?.path ?? files.image.path
    if (anims.length && files.sheet) lines.push(`Animations in the sheet: ${anims.join(', ')}. Use the sheet in a scene: sprite component { "image": "${used}", "animation": "${anims[0]}", "lit": true }.`)
    else lines.push(`Use it in a scene: sprite component { "image": "${used}", "lit": true }.`)
    if (params.gif) {
      const anim = doc.animations[0]
      const frames = anim ? Array.from({ length: anim.to - anim.from + 1 }, (_, i) => anim.from + i) : doc.frames.map((_, i) => i)
      const gif = encodeGif(frames.map((fr) => flattenFrame(doc, fr, { forExport: true })), { delays: frames.map((fr) => doc.frames[fr]!.duration), scale: 4 })
      const gifPath = path.replace(/.pixel.json$/i, '.gif')
      const written = await pixelIo().writeBytes(gifPath, gif)
      lines.push(written.ok ? `Wrote ${gifPath} (${frames.length} frame${frames.length === 1 ? '' : 's'}, 4x).` : `The GIF could not be written: ${written.error}`)
    }
    if (params.aseprite) {
      const asePath = path.replace(/.pixel.json$/i, '.aseprite')
      const written = await pixelIo().writeBytes(asePath, writeAseprite(doc))
      lines.push(written.ok ? `Wrote ${asePath} (opens in Aseprite with layers, frames and tags).` : `The Aseprite file could not be written: ${written.error}`)
    }
    if (f?.exportError) lines.push(`Export problem: ${f.exportError}`)
    if (f?.saveError) lines.push(`Save problem: ${f.saveError}`)
    return { text: lines.join('\n') }
  },
}

// --- schemas ------------------------------------------------------------------------------------------

const docRef = z.string().min(1).max(400)
const color = z.strictObject({ name: z.string().min(1).max(60), color: z.string().min(4).max(9), key: z.string().min(1).max(2).optional() })
const previewParam = z.union([z.boolean(), PreviewParamsSchema]).optional()
const rect = z.strictObject({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() })

export const pixelSchemas = {
  'pixel.list': z.strictObject({}),
  'pixel.create': z.strictObject({
    path: docRef,
    width: z.number().int().min(1).max(1024),
    height: z.number().int().min(1).max(1024),
    palette: z.union([z.string().min(1).max(400), z.array(color).min(1).max(255)]).optional(),
    ramps: z.array(z.strictObject({ name: z.string().min(1).max(60), colors: z.array(z.union([z.number().int().min(1).max(255), z.string().min(1).max(60)])).min(1).max(32) })).max(64).optional(),
    layers: z.array(z.string().min(1).max(80)).min(1).max(64).optional(),
    frames: z.number().int().min(1).max(256).optional(),
    frameDuration: z.number().int().min(10).max(60000).optional(),
    pixelsPerUnit: z.number().positive().max(10000).optional(),
    normalMap: z.boolean().optional(),
    pivot: z.tuple([z.number(), z.number()]).optional(),
    notes: z.string().max(20000).optional(),
    style: z.string().min(1).max(400).optional(),
    mustBeNew: z.boolean().optional(),
  }),
  'pixel.inspect': z.strictObject({
    doc: docRef,
    grid: z.strictObject({ layer: z.string().min(1).max(80).optional(), frame: z.number().int().min(0).optional(), rect: rect.optional(), merged: z.boolean().optional() }).optional(),
    checks: z.boolean().optional(),
    scripts: z.boolean().optional(),
  }),
  'pixel.apply': z.strictObject({ doc: docRef, ops: z.array(PixelOpSchema).min(1).max(500), layer: z.string().min(1).max(80).optional(), frames: FrameSelSchema.optional(), preview: previewParam, label: z.string().max(120).optional() }),
  'pixel.script': z.strictObject({
    doc: docRef,
    source: z.string().min(1).max(100_000).optional(),
    script: z.string().min(1).max(80).optional(),
    name: z.string().min(1).max(80).optional(),
    seed: z.number().int().optional(),
    layer: z.string().min(1).max(80).optional(),
    uses: z.array(z.string().min(1).max(300)).max(16).optional(),
    timeoutMs: z.number().int().min(100).max(20000).optional(),
    preview: previewParam,
    save: z.boolean().optional(),
  }),
  'pixel.preview': PreviewParamsSchema.extend({ doc: docRef, compareSteps: z.number().int().min(1).max(100).optional() }),
  'pixel.import': z.strictObject({
    source: z.string().min(1).max(400),
    path: docRef.optional(),
    width: z.number().int().min(1).max(1024).optional(),
    height: z.number().int().min(1).max(1024).optional(),
    palette: z.string().min(1).max(400).optional(),
    colors: z.number().int().min(2).max(255).optional(),
    into: z.strictObject({ doc: docRef, as: z.enum(['layer', 'reference']), frame: z.number().int().min(0).optional() }).optional(),
    export: z.strictObject({ image: z.string().min(5).max(300).optional(), sheet: z.string().min(13).max(300).optional(), imageOnly: z.boolean().optional(), columns: z.number().int().min(0).max(256).optional() }).optional().describe('Export names relative to the document; naming the source image writes edits back into it'),
    frames: z.array(z.strictObject({ x: z.number().int().min(0), y: z.number().int().min(0), width: z.number().int().positive(), height: z.number().int().positive() })).min(1).max(1024).optional(),
    pixelSize: z.union([z.number().min(2).max(512), z.literal(false)]).optional(),
    removeBackground: z.boolean().optional(),
  }),
  'pixel.reference': z.strictObject({
    image: z.string().min(1).max(400),
    doc: docRef,
    width: z.number().int().min(4).max(512).optional(),
    height: z.number().int().min(4).max(512).optional(),
    palette: z.string().min(1).max(400).optional(),
    colors: z.number().int().min(2).max(64).optional(),
    action: z.enum(['start', 'score']).optional(),
    layer: z.string().min(1).max(80).optional(),
    frame: z.number().int().min(0).optional(),
    placement: z.strictObject({ x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive(), crop: rect.nullable().optional() }).optional(),
    pixelSize: z.union([z.number().min(2).max(512), z.literal(false)]).optional(),
    removeBackground: z.boolean().optional(),
  }),
  'pixel.history': z.strictObject({ doc: docRef, undo: z.number().int().min(1).max(100).optional(), redo: z.number().int().min(1).max(100).optional() }),
  'pixel.export': z.strictObject({ doc: docRef, gif: z.boolean().optional(), aseprite: z.boolean().optional() }),
} satisfies Record<keyof PixelRpcMethods, z.ZodType>

