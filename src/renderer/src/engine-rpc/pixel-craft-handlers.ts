/**
 * Engine RPC handlers for the craft half of the pixel tools: craft checks
 * with automatic fixes, animation by parts, generators (auto-tile sets,
 * textures, isometric ground, effects, direction clips) and the hand-over of
 * part layers to layered characters. Everything goes through the pixel
 * store (one undo step per call), like the other pixel handlers.
 */
import { animateParts } from '@shared/pixel/animate'
import { missingRampMessage } from '@shared/pixel/palettes'
import { didYouMean } from '@shared/nearest'
import { originLabel, originOf } from './origin'
import { craftReport, deflickerCels, formatCraft } from '@shared/pixel/craft'
import { addDirectionalClips, type DirectionSet } from '@shared/pixel/directions'
import { createPixelDoc, pixelDocBaseName, type PixelDoc } from '@shared/pixel/format'
import { EFFECT_KINDS, makeEffect } from '@shared/pixel/fx'
import { applyPixelOps, resolveColor, resolveLayer, setCels, type OpTarget, type PixelOp } from '@shared/pixel/ops'
import { buildPaletteModel } from '@shared/pixel/palette-model'
import { pixelDocParts, untaggedLayers } from '@shared/pixel/parts'
import { encodePng } from '@shared/pixel/png'
import type { Rect, Raster } from '@shared/pixel/raster'
import { renderPreview } from '@shared/pixel/render'
import { defaultPixelStyle } from '@shared/art-guide'
import { BUILTIN_STYLES, builtinStyle, styleNotes } from '@shared/pixel/styles'
import { autotileSet, checkTileSeams, isoGroundTile, makeTexture, makeTextureVariants, paintTileMap, textureBanding, textureField, tilesetJson, TEXTURE_BANDING_LIMIT } from '@shared/pixel/tiles'
import type { PixelCraftRpcMethods, PixelToolResult } from '@shared/pixel/rpc'
import { createPixelDocFile, pixelIo, replacePixelDoc } from '@/store/pixel'
import { capture, docPath, openDoc, paletteFromParam, previewFor, resolveRampRefs } from './pixel-handlers'

type TileSource = NonNullable<PixelCraftRpcMethods['pixel.generate']['params']['fill']>
type Handlers = { [M in keyof PixelCraftRpcMethods]: (params: PixelCraftRpcMethods[M]['params']) => Promise<PixelToolResult> }

// --- helpers ---------------------------------------------------------------------------------------

/** Palette for a new document: a style's, a built-in or another document's (default meadow). */
async function newPalette(palette: string | undefined, style: string | undefined) {
  if (!style && !palette) style = await defaultPixelStyle(pixelIo().read)
  const st = style ? builtinStyle(style) : undefined
  if (style && !st) throw new Error(`Unknown style "${style}". Built-in styles: ${BUILTIN_STYLES.map((s) => s.name).join(', ')}.`)
  const pal = await paletteFromParam(palette ?? st?.palette)
  const ramps = resolveRampRefs(pal.colors, pal.ramps)
  return { pal, ramps, style: st }
}

function modelOf(doc: PixelDoc) {
  return buildPaletteModel(doc.palette.map((p) => p.color), doc.ramps)
}

async function makeDoc(path: string, width: number, height: number, palette: string | undefined, style: string | undefined, layers: string[], frames = 1): Promise<{ path: string; doc: PixelDoc }> {
  const p = docPath(path)
  const { pal, ramps, style: st } = await newPalette(palette, style)
  const doc = createPixelDoc({ width, height, palette: pal.colors, ramps, layers, frames, base: pixelDocBaseName(p), normalMap: false, pixelsPerUnit: st?.pixelsPerUnit })
  if (st) {
    doc.light = [st.light[0], st.light[1]]
    doc.notes = styleNotes(st)
  }
  return { path: p, doc }
}

/** A tile-sized texture from a source: generated from a ramp, or cut from a document's layer. */
async function tileSource(src: TileSource, size: number, doc: PixelDoc): Promise<Raster> {
  if ('texture' in src) {
    const ramp = doc.ramps.find((r) => r.name === src.ramp)
    if (!ramp) throw new Error(missingRampMessage(src.ramp, doc.ramps.map((r) => r.name), didYouMean))
    return makeTexture(size, ramp.colors, src.texture, src.seed ?? 1)
  }
  const { doc: from } = src.doc ? await openDoc(src.doc) : { doc }
  if (from.palette.length !== doc.palette.length || from.palette.some((p, i) => p.color.join() !== doc.palette[i]!.color.join())) throw new Error('Tile sources must share the palette of the set (create the set with palette: "<source doc>").')
  const layer = resolveLayer(from, src.layer)
  const cel = from.cels[layer.id]?.[src.frame ?? 0]
  if (!cel) throw new Error(`Layer "${layer.name}" frame ${src.frame ?? 0} is empty.`)
  const rect = src.rect ?? { x: 0, y: 0, w: size, h: size }
  const out: Raster = { width: size, height: size, data: new Uint8Array(size * size) }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sx = rect.x + (x % rect.w)
    const sy = rect.y + (y % rect.h)
    if (sx < from.width && sy < from.height) out.data[y * size + x] = cel[sy * from.width + sx]!
  }
  return out
}

/**
 * A seamless field of terrain A several tiles square (autotile `fillField`), so whole tiles are laid out
 * by position and big areas show no tile grid: a generated texture is made 4 tiles square; a source cut
 * from a document is used as a field when its rect is a square of 2 or more whole tiles.
 */
async function tileField(src: TileSource, size: number, doc: PixelDoc): Promise<Raster | undefined> {
  if ('texture' in src) {
    const ramp = doc.ramps.find((r) => r.name === src.ramp)
    return ramp ? makeTexture(size * 4, ramp.colors, src.texture, src.seed ?? 1) : undefined
  }
  const rect = src.rect
  if (!rect || rect.w !== rect.h || rect.w < size * 2 || rect.w % size !== 0) return undefined
  return tileSource(src, rect.w, doc)
}

/** Texture variants for a generated source (none for a source cut from a document). */
function tileVariants(src: TileSource | null | undefined, size: number, doc: PixelDoc, count: number): Raster[] {
  if (!src || !('texture' in src)) return []
  const ramp = doc.ramps.find((r) => r.name === src.ramp)
  return ramp ? makeTextureVariants(size, ramp.colors, src.texture, count, src.seed ?? 1) : []
}

function stripPreview(doc: PixelDoc, frames: number[]) {
  return capture(renderPreview(doc, { mode: 'frames', frames, scale: Math.max(2, Math.min(8, Math.floor(512 / Math.max(doc.width, doc.height)))), maxSize: 1400 }), 1400)
}

// --- handlers --------------------------------------------------------------------------------------

/** `file` relative to the folder of `base` (both project paths). */
function relativeFrom(base: string, file: string): string {
  const from = base.split('/').slice(0, -1)
  const to = file.split('/')
  let i = 0
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++
  return [...from.slice(i).map(() => '..'), ...to.slice(i)].join('/')
}

export const pixelCraftHandlers: Handlers = {
  async 'pixel.check'(params) {
    const { path, doc } = await openDoc(params.doc)
    const lines: string[] = []
    let current = doc
    if (params.fix) {
      // Safe automatic fixes on every unlocked visible layer, then A-B-A flicker repair per clip; one undo step.
      const ops: (PixelOp & OpTarget)[] = doc.layers.filter((l) => !l.locked && l.visible && !l.tags.some((t) => ['reference', 'guide'].includes(t))).map((l) => ({ op: 'cleanup', layer: l.id, frames: 'all' }))
      let next = ops.length ? applyPixelOps(doc, ops).doc : doc
      let deflickered = 0
      for (const a of next.animations) {
        const frames = Array.from({ length: a.to - a.from + 1 }, (_, i) => a.from + i)
        for (const l of next.layers) {
          if (l.locked) continue
          const ups = deflickerCels(next, l.id, frames, a.loop)
          if (ups.length) {
            next = setCels(next, ups.map((u) => ({ layer: l.id, frame: u.frame, data: u.data }))).doc
            deflickered += ups.length
          }
        }
      }
      if (next !== doc) {
        replacePixelDoc(path, next, originLabel(params, 'craft auto-fixes'), originOf(params))
        current = next
        lines.push(`Applied the automatic fixes (orphans, doubled corners${deflickered ? `, flicker in ${deflickered} cel${deflickered === 1 ? '' : 's'}` : ''}).`)
      } else lines.push('Automatic fixes changed nothing.')
    }
    const report = craftReport(current, { frames: params.frames, layers: params.layers?.map((l) => resolveLayer(current, l).id), tile: params.tile })
    lines.push(formatCraft(report))
    return { text: lines.join('\n'), image: previewFor(path, current, {}, current.frames.length > 1 ? current.frames.map((_, i) => i).slice(0, 12) : [0]), data: { score: report.score, passed: report.passed, findings: report.findings.map((f) => f.id) } }
  },

  async 'pixel.animate'(params) {
    const { path, doc } = await openDoc(params.doc)
    let work = doc
    const lines: string[] = []
    // Split parts out of a layer first (by colors and/or a rectangle), each into its own tagged layer.
    if (params.split?.length) {
      const from = params.from ?? 0
      for (const s of params.split) {
        const src = resolveLayer(work, s.from)
        const cel = work.cels[src.id]?.[from]
        if (!cel) throw new Error(`Layer "${src.name}" is empty in frame ${from}.`)
        const values = s.colors?.map((c) => resolveColor(work, c))
        const tags = [`part:${s.name}`, ...(s.pivot ? [`pivot:${s.pivot[0]},${s.pivot[1]}`] : [])]
        work = applyPixelOps(work, [{ op: 'addLayer', name: s.name, above: src.id, tags }]).doc
        const target = work.layers.find((l) => l.name === s.name && l.tags.includes(`part:${s.name}`))!
        const moved = new Uint8Array(cel.length)
        const left = cel.slice()
        let n = 0
        for (let i = 0; i < cel.length; i++) {
          const v = cel[i]!
          if (!v) continue
          const x = i % work.width
          const y = (i - x) / work.width
          if (values && !values.includes(v)) continue
          if (s.rect && (x < s.rect.x || y < s.rect.y || x >= s.rect.x + s.rect.w || y >= s.rect.y + s.rect.h)) continue
          moved[i] = v
          left[i] = 0
          n++
        }
        work = setCels(work, [{ layer: target.id, frame: from, data: moved }, { layer: src.id, frame: from, data: left }]).doc
        lines.push(`Split ${n} px of "${src.name}" into part layer "${s.name}".`)
      }
    }
    const res = animateParts(work, { ...params, tracks: params.tracks })
    replacePixelDoc(path, res.doc, originLabel(params, `animate ${params.name ?? 'parts'}`), originOf(params))
    lines.push(res.summary)
    const report = craftReport(res.doc, { frames: res.frames })
    const anim = report.findings.filter((f) => f.id.startsWith('A'))
    if (anim.length) lines.push('Animation checks:', ...anim.slice(0, 5).map((f) => `- [${f.id}] ${f.message}`))
    return { text: lines.join('\n'), image: params.preview === false ? undefined : stripPreview(res.doc, res.frames.slice(0, 16)) }
  },

  async 'pixel.generate'(params) {
    switch (params.kind) {
      case 'texture': {
        const size = params.size ?? params.tile ?? 16
        const { path, doc } = await makeDoc(params.path ?? 'art/texture', size, size, params.palette, params.style, ['Texture'])
        const ramp = doc.ramps.find((r) => r.name === params.ramp) ?? doc.ramps[0]
        if (!ramp) throw new Error('The palette has no ramps.')
        const kind = params.texture ?? 'grass'
        const tex = makeTexture(size, ramp.colors, kind, params.seed ?? 1)
        const vars = makeTextureVariants(size, ramp.colors, kind, params.variants ?? 6, params.seed ?? 1)
        let next = vars.length ? applyPixelOps(doc, [{ op: 'addFrames', count: vars.length }]).doc : doc
        next = setCels(next, [tex, ...vars].map((t, k) => ({ layer: next.layers[0]!.id, frame: k, data: t.data }))).doc
        await createPixelDocFile(path, next)
        const field = textureField(tex, vars, Math.max(4, Math.round(320 / size)), Math.max(3, Math.round(192 / size)), params.seed ?? 1, 0.3)
        const band = textureBanding(field, size, modelOf(next).light)
        const fieldDoc = setCels(createPixelDoc({ width: field.width, height: field.height, palette: next.palette.map((p) => ({ name: p.name, color: `#${p.color.slice(0, 3).map((c) => c.toString(16).padStart(2, '0')).join('')}` })), layers: ['Field'] }), [{ layer: 'l1', frame: 0, data: field.data }]).doc
        return {
          text: `Created ${path}: a seamless ${kind} texture (${size} px) from ramp "${ramp.name}": frame 0 is the base tile, frames 1-${vars.length} are variants (all meet each other without seams). Preview: a field of them. Banding at the tile period ${band.score.toFixed(2)} (${band.score < TEXTURE_BANDING_LIMIT ? 'passes' : 'FAILS'}, limit ${TEXTURE_BANDING_LIMIT}).`,
          image: capture(renderPreview(fieldDoc, { mode: 'frame', frames: [0], scale: 3, grid: false, coords: false }), 1024),
        }
      }
      case 'autotile': {
        const T = params.tile ?? 16
        const rule = params.rule ?? 'corner16'
        // Build the set in a scratch document with the chosen palette, then size the real one to the sheet.
        const scratch = await makeDoc(params.path ?? 'art/terrain', T, T, params.palette, params.style, ['Tiles'])
        const model = modelOf(scratch.doc)
        if (!params.fill) throw new Error('fill is required: { texture: "grass", ramp: "<ramp name>" } or { doc, layer, rect }.')
        const fill = await tileSource(params.fill, T, scratch.doc)
        const base = params.base ? await tileSource(params.base, T, scratch.doc) : null
        const lip = params.lip ? await tileSource(params.lip, T, scratch.doc) : null
        const nVar = params.variants ?? 6
        const fillVariants = tileVariants(params.fill, T, scratch.doc, nVar)
        const baseVariants = tileVariants(params.base, T, scratch.doc, nVar)
        const fillField = await tileField(params.fill, T, scratch.doc)
        const set = autotileSet({ rule, tile: T, view: params.view ?? 'topdown', fill, base, lip, variants: nVar, fillVariants, baseVariants, seed: params.seed, light: scratch.doc.light, fillField }, model)
        const { path } = scratch
        const doc = createPixelDoc({ width: set.image.width, height: set.image.height, palette: scratch.doc.palette.map((p) => ({ name: p.name, color: `#${p.color.slice(0, 3).map((c) => c.toString(16).padStart(2, '0')).join('')}`, key: p.key })), ramps: scratch.doc.ramps, layers: ['Tiles'], base: pixelDocBaseName(path), normalMap: false, pixelsPerUnit: T })
        doc.light = scratch.doc.light
        doc.notes = `Auto-tile set (${rule}, ${T} px, ${params.view ?? 'topdown'}): see ${path.replace(/\.pixel\.json$/i, '.tileset.json')}.${scratch.doc.notes ? `\n${scratch.doc.notes}` : ''}`
        const next = setCels(doc, [{ layer: doc.layers[0]!.id, frame: 0, data: set.image.data }]).doc
        await createPixelDocFile(path, next)
        const base64Name = pixelDocBaseName(path)
        const tsPath = path.replace(/\.pixel\.json$/i, '.tileset.json')
        const written = await pixelIo().write(tsPath, `${JSON.stringify(tilesetJson(set, `${base64Name}.png`), null, 1)}\n`)
        const seams = checkTileSeams(set)
        const lines = [
          `Created ${path}: ${set.tiles.length} tiles (${rule === 'corner16' ? '16 corner tiles' : '47 blob tiles'}${set.tiles.length > (rule === 'corner16' ? 16 : 47) ? ' + variants' : ''}), ${set.columns} per row, ${T} px.`,
          written.ok ? `Layout for tile painters: ${tsPath} (tile ids, ${rule === 'corner16' ? 'corners [NW, NE, SW, SE]' : 'neighbour masks N=1 NE=2 E=4 SE=8 S=16 SW=32 W=64 NW=128'}, variants).` : `The layout could not be written: ${written.error}`,
          `Seam check: ${seams.pairs} allowed neighbour pairs, ${seams.mismatched.length ? `${seams.mismatched.length} mismatched (${seams.mismatched.slice(0, 5).join(', ')})` : 'all meet exactly'}.`,
          set.pattern ? `Inside an area the whole tiles come from one seamless field ${set.pattern.size} tiles square, laid out by position (the tileset's "pattern"), so big areas show no tile grid.` : 'Whole tiles: the plain one and its variants, picked per cell (give fill a texture recipe, or a doc rect 2-4 tiles square, for a seamless field without a grid).',
        ]
        let image = capture(renderPreview(next, { mode: 'frame', frames: [0], scale: Math.max(2, Math.floor(1024 / set.image.width)), grid: false, coords: false }), 1400)
        if (params.map?.length) {
          const map = paintTileMap(set, params.map, params.seed ?? 1)
          const mapPath = path.replace(/\.pixel\.json$/i, '-map.pixel.json')
          const mdoc = createPixelDoc({ width: map.image.width, height: map.image.height, palette: doc.palette.map((p) => ({ name: p.name, color: `#${p.color.slice(0, 3).map((c) => c.toString(16).padStart(2, '0')).join('')}`, key: p.key })), ramps: doc.ramps, layers: ['Map'], base: pixelDocBaseName(mapPath), normalMap: true, pixelsPerUnit: T })
          mdoc.light = doc.light
          const mnext = setCels(mdoc, [{ layer: mdoc.layers[0]!.id, frame: 0, data: map.image.data }]).doc
          await createPixelDocFile(mapPath, mnext)
          lines.push(`Painted the map into ${mapPath} (${map.ids[0]?.length ?? 0}x${map.ids.length} tiles, random variants).`)
          image = capture(renderPreview(mnext, { mode: 'frame', frames: [0], scale: Math.max(1, Math.floor(1200 / map.image.width)), grid: false, coords: false }), 1400)
        }
        return { text: lines.join('\n'), image, data: { tiles: set.tiles.length, seams: seams.mismatched.length } }
      }
      case 'iso-ground': {
        const W = params.tile ?? 32
        const n = Math.max(1, Math.min(8, (params.variants ?? 3) + 1))
        const depth = params.depth ?? 0
        const made = await makeDoc(params.path ?? 'art/iso-ground', W, W / 2 + depth, params.palette, params.style, ['Ground'], n)
        const model = modelOf(made.doc)
        if (!params.fill) throw new Error('fill is required: { texture: "grass", ramp: "<ramp name>" }.')
        const tex = await tileSource(params.fill, 16, made.doc)
        const ups = Array.from({ length: n }, (_, k) => ({ layer: made.doc.layers[0]!.id, frame: k, data: isoGroundTile(W, tex, model, { depth, offset: [k * 5, k * 3] }).data }))
        const next = setCels(made.doc, ups).doc
        await createPixelDocFile(made.path, next)
        return { text: `Created ${made.path}: ${n} isometric ground tile variant${n === 1 ? '' : 's'} (${W}x${W / 2} diamond${depth ? `, ${depth} px sides` : ''}) as frames; the top texture continues across neighbours.`, image: stripPreview(next, ups.map((u) => u.frame)) }
      }
      case 'effect': {
        const kind = params.effect ?? 'impact'
        if (!EFFECT_KINDS.includes(kind)) throw new Error(`Unknown effect "${kind}". Effects: ${EFFECT_KINDS.join(', ')}.`)
        const size = params.size ?? 32
        const probe = await makeDoc(params.path ?? `art/fx-${kind}`, size, size, params.palette, params.style, ['FX'])
        const fx = makeEffect(kind, size, modelOf(probe.doc), { seed: params.seed })
        const made = await makeDoc(probe.path, size, size, params.palette, params.style, ['FX'], fx.frames.length)
        let next = setCels(made.doc, fx.frames.map((f, k) => ({ layer: made.doc.layers[0]!.id, frame: k, data: f.data }))).doc
        next = applyPixelOps(next, [...fx.durations.map((d, k) => ({ op: 'setDuration' as const, frames: k, duration: d })), { op: 'setAnimation', name: kind, from: 0, to: fx.frames.length - 1, loop: fx.loop }]).doc
        next = { ...next, pivot: [0.5, 0.5] }
        await createPixelDocFile(made.path, next)
        return { text: `Created ${made.path}: "${kind}" effect, ${fx.frames.length} frames (${fx.durations.join('/')} ms), ${fx.loop ? 'looping' : 'plays once'}. Redraw or polish frames like any document.`, image: stripPreview(next, next.frames.map((_, i) => i)) }
      }
      case 'directions': {
        if (!params.doc) throw new Error('doc is required.')
        const { path, doc } = await openDoc(params.doc)
        const anim = doc.animations.find((a) => a.name === params.animation)
        const from = params.from ?? anim?.from ?? 0
        const to = params.to ?? anim?.to ?? from
        const res = addDirectionalClips(doc, { animation: params.animation ?? anim?.name ?? 'idle', from, to, set: params.set, symmetric: params.symmetric })
        const next = { ...res.doc, export: { ...res.doc.export, mirror: params.symmetric !== false } }
        replacePixelDoc(path, next, originLabel(params, 'direction clips'), originOf(params))
        const list = Object.entries(res.clips).map(([d, [a, b]]) => `${params.animation ?? anim?.name ?? 'idle'}@${d}: frames ${a}-${b}`)
        const mirrors = Object.entries(res.mirror).map(([m, d]) => `${m} mirrors ${d}`)
        return { text: `Added ${list.length} direction clips (copies of frames ${from}-${to} to redraw for each facing):\n${list.join('\n')}${mirrors.length ? `\nShown by mirroring (no frames needed): ${mirrors.join(', ')}.` : ''}\nThe exported sheet lists "directions"${mirrors.length ? ' and "mirror"' : ''}; a sprite facing a direction plays "<clip>@<direction>".`, image: stripPreview(next, Object.values(res.clips).map(([a]) => a)) }
      }
    }
  },

  async 'pixel.parts'(params) {
    const { path, doc } = await openDoc(params.doc)
    const frame = params.frame ?? 0
    const parts = pixelDocParts(doc, { frame, untagged: params.untagged })
    if (!parts.length) throw new Error('No parts: tag layers part:<name> (one body part per layer), or draw on visible layers.')
    const base = pixelDocBaseName(path)
    const dir = path.split('/').slice(0, -1).join('/')
    const folder = params.folder ?? `${dir ? `${dir}/` : ''}${base}-parts`
    const pivotOf = (layerId: string, rect: Rect): [number, number] => {
      const tag = doc.layers.find((l) => l.id === layerId)?.tags.find((t) => t.startsWith('pivot:'))
      if (tag) {
        const [x, y] = tag.slice(6).split(',').map(Number)
        if (Number.isFinite(x) && Number.isFinite(y)) return [x!, y!]
      }
      return [rect.x + rect.w / 2, rect.y + rect.h / 2]
    }
    const parentOf = (layerId: string) => doc.layers.find((l) => l.id === layerId)?.tags.find((t) => t.startsWith('parent:'))?.slice(7) ?? null
    const rigPath = `${dir ? `${dir}/` : ''}${base}.rig.json`
    const out: Record<string, unknown>[] = []
    const byName = new Map(parts.map((p) => [p.name, p]))
    const root = parts.find((p) => !parentOf(p.layerId)) ?? parts[0]!
    for (const p of parts) {
      const file = `${folder}/${p.name}.png`
      const res = await pixelIo().writeBytes(file, encodePng(p.image))
      if (!res.ok) throw new Error(`Could not write ${file}: ${res.error}`)
      const pivot = pivotOf(p.layerId, p.rect)
      const parentName = p === root ? null : parentOf(p.layerId) ?? root.name
      const parent = parentName ? byName.get(parentName) : undefined
      const at: [number, number] = parent ? [pivot[0] - pivotOf(parent.layerId, parent.rect)[0], pivot[1] - pivotOf(parent.layerId, parent.rect)[1]] : [pivot[0] - doc.width / 2, pivot[1] - doc.height]
      // Character files name their images relative to themselves ("hero-parts/head.png" next to art/hero.rig.json).
      out.push({ name: p.name, ...(parentName ? { parent: parentName } : {}), image: relativeFrom(rigPath, file), pivot: [pivot[0] - p.rect.x, pivot[1] - p.rect.y], at, order: p.order * 10 })
    }
    const call = { path: rigPath, size: [doc.width, doc.height], parts: out, starterMotions: true }
    const left = params.untagged === 'body' ? [] : untaggedLayers(doc, frame)
    return {
      text: `${left.length ? `Left out (visible, but not tagged part:<name>): ${left.join(', ')}. Pass untagged: "body" to merge them into one body part, or tag them.
` : ''}Wrote ${parts.length} part image${parts.length === 1 ? '' : 's'} to ${folder}/ (frame ${frame}). Pivots come from "pivot:x,y" layer tags (canvas pixels; default the part's centre), parents from "parent:<name>" tags (default the first part).\nNext, one call makes the layered character:\ncreate_character ${JSON.stringify(call)}`,
      data: { createCharacter: call },
    }
  },
}

export { pixelCraftSchemas } from '@shared/pixel/craft-schema'
