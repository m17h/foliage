/**
 * Agent tools for pixel art (`mcp__engine__pixel_*`). They act on the live
 * editor through Engine RPC and the pixel store, so drawing appears at once,
 * saves and exports the sprite sheet, and can be undone by the user. Most
 * results carry a preview image so "draw, look, fix" takes one call a step.
 *
 * The paint-script API and the exact op fields are served by engine_reference
 * (reference-tool.ts); an invalid op is answered with what that op allows.
 */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { compactTool, opSummary } from './compact-tools'
import { z } from 'zod'
import type { EngineRpcMethod, EngineRpcParams } from '../../shared/engine-rpc'
import { DrawOpSchemas, FixOpSchemas, FrameSelSchema, PreviewParamsSchema, StructureOpSchemas } from '../../shared/pixel/ops-schema'
import type { PixelToolResult } from '../../shared/pixel/rpc'
import { BUILTIN_PALETTES } from '../../shared/pixel/palettes'
import { BUILTIN_STYLES } from '../../shared/pixel/styles'
import { pixelCraftSchemas } from '../../shared/pixel/craft-schema'
import type { EngineInvoker } from './types'

const doc = z.string().min(1).max(400).describe('Pixel document, e.g. "art/hero.pixel.json"')
const layer = z.string().min(1).max(80).describe('Layer id ("l1") or name')
const preview = z.union([z.boolean(), PreviewParamsSchema]).optional()
  .describe('Preview image returned with the result (default on: the changed frame upscaled with coordinates plus 1x/2x/3x at game size; several frames as a strip). false to skip.')
const rect = z.strictObject({ x: z.number(), y: z.number(), w: z.number().positive(), h: z.number().positive() })
/** What the long descriptions said, served by engine_reference with the exact fields. */
export const PIXEL_ANIMATE_NOTES = `Each layer is a rigid part drawn once (frame from) and placed per new frame: whole-pixel moves keep it pixel-identical, angle turns it with RotSprite about its pivot, scale squashes/stretches about the pivot, parent makes it follow another part (eyes on a head). Keys {frame, dx, dy, angle, scale:[sx,sy], ease: linear|in|out|inOut|anticipate|overshoot|snap|hold} are interpolated; loop clips wrap back to the first key. smear: px per frame above which a trail in the part color is drawn; subpixel: sub-pixel offsets move only light tones (reads as half a pixel). split first cuts parts out of a layer by colors and/or rect into "part:<name>" layers. Appends frames (or at: overwrite) and names the clip.`
export const PIXEL_GENERATE_NOTES = `kind "autotile": a complete auto-tiling set from source textures (fill = terrain A, base = terrain B or null for transparent, lip = side-view surface): rule corner16 (16 corner tiles) or blob47 (47 blob tiles), view topdown or side, edge light/shadow, decorated variants, seam check, writes <name>.tileset.json (tile ids, corners/masks, variants) and with map (0/1 rows) paints a map document. Sources: {texture: grass|dirt|stone|sand|water|bricks|planks, ramp} or {doc, layer, rect}. kind "texture": one seamless texture tile (texture, ramp, tile). kind "iso-ground": 2:1 isometric ground tiles (tile = diamond width, depth = side height) as frame variants. kind "effect": effect slash|impact|explosion|smoke|fire|sparkle|magic|splash as a timed clip (size px); use one as a sprite animation, or as a particle picture in an effect file (render.picture { file: "<doc>.pixel.json" }, frames over each particle's life: engine_reference("effects")). kind "directions": per-direction clips "<animation>@<direction>" for a top-down or isometric character (set 4|8|iso4; symmetric mirrors left from right), copied from frames from..to to redraw.`
const PREVIEW_NOTE = 'Preview image returned with the result (default on: the changed frame upscaled plus 1x/2x/3x at game size). false to skip, or picture options as pixel_view takes them.'
/** pixel_draw takes every op: drawing, fixes and structure (layers, frames, palette). */
const AnyOpSchema = z.discriminatedUnion('op', [...DrawOpSchemas, ...FixOpSchemas, ...StructureOpSchemas])

export const PIXEL_SCRIPT_API = `Paint scripts are plain JavaScript, run in an isolated sandbox (no files, network, editor or timers; 5 s default limit). Deterministic: random() and Math.random are seeded (seed param); noise(x, y, scale?, seed?) is smooth 0..1 value noise; hash(x, y, seed?) is 0..1 per cell.
Globals: W, H (canvas size), FRAMES, TAU, PI, light ([x,y], default [-1,-1] top-left), palette ([{index,name,key,hex}]), color(ref) -> index, ramp(name) -> indices darkest first, darker(c, n=1), lighter(c, n=1), addColor(name, hex) -> index, addRamp(name, baseHex, steps=4) -> indices, range(n) / range(a, b, step), lerp, clamp, ease.{in,out,inOut,back,bounce}(t), rng(seed) -> () => 0..1, log(...) (shown in the result).
layer(name?, frame=0, {keep, tags}) -> canvas for that layer and frame. It starts EMPTY and replaces that cel when the script ends (keep: true starts from the current pixels). Unknown names create layers. Drawing on a frame past the end adds frames.
read(name?, frame=0) -> copy of a layer's current pixels (to stamp or inspect). canvas(w, h) -> scratch canvas (a reusable part: draw it once, stamp it in many frames).
frames(n), duration(frame | [frames], ms), animation(name, from, to, {loop, pingpong, fps | ms}).
Canvas methods (colors are palette names, keys or indices; 0 or "." erases; chainable): set(x,y,c,o), pixels([[x,y]...],c,o), line(x0,y0,x1,y1,c,o), polyline(points,c,{closed}), rect(x,y,w,h,c,{fill}), ellipse(x,y,w,h,c,{fill}) (in the box), circle(cx,cy,r,c,{fill}), polygon(points,c,{fill}), fill(x,y,c,{diagonal}), replace(a,b), grid(x,y,rows) (palette keys, "." clear, "~" keep), dither(rect,a,b,amount|[from,to],{pattern:'checker'|'bayer4'|...,direction}), clear(rect?), stamp(canvas,x,y,{flip:'x'|'y',behind}), crop(rect), copy(), flip(axis), shift(dx,dy,wrap), rotated(deg) / scaled(f) (new crisp copies, RotSprite), outline('auto'|'selective'|color,{where:'outside'|'inside',corners}), shade({strength,by:'parts'|'whole',bevel,dither}), cleanup(), get(x,y), nameAt(x,y), bounds().
Draw options o: {size, shape:'round', mirror:'x'|'y'|'xy', axis, lockAlpha, behind, over:[colors], fill, perfect}.
Views: isoBox(x,y,w,d,h,faces) (2:1 isometric; (x,y) = top tip; w down-right, d down-left in iso units of 2x1 px; h px tall; faces = ramp name or {top,left,right,outline,rim}), isoCylinder(cx,cy,r,h,faces), isoTile(x,y,w,d,c,edge), isoStairs(x,y,w,d,h,steps,faces), isoWedge(x,y,w,d,h,faces), block(x,y,w,depth,front,{top,front,outline}) (top-down RPG wall/crate: top face plus front face), shadow(cx,cy,w,c), iso.toScreen(u,v,z).
Example (3 frames of a bobbing slime):
const body = canvas(16, 12); body.ellipse(1, 2, 14, 10, 'leaf3').shade().outline('auto')
for (const f of range(3)) layer('Slime', f).stamp(body, 0, [0, 1, 0][f] + 3)
animation('idle', 0, 2, { fps: 6 })`

/** Picture modes of pixel_view (as the editor's preview takes them). */
const PICTURE_MODES = ['frame', 'frames', 'onion', 'compare', 'context', 'layers', 'tiles', 'cycles', 'reference'] as const
/** pixel_view modes: facts (info), the craft review (check), or a picture. */
export const PIXEL_VIEW_MODES = ['info', 'check', ...PICTURE_MODES] as const

/** Claude gives a plain number (under 2, e.g. 0: a plain picture); the engine takes false for that. */
const rpcPixelSize = (v: number | undefined): number | false | undefined => (v === undefined ? undefined : v < 2 ? false : v)

export const pixelSchemas = {
  pixel_create: {
    path: doc.optional().describe('Document to create, e.g. "art/hero.pixel.json" (with source: default next to it)'),
    source: z.string().min(1).max(400).optional().describe('From a project image, sheet (*.sprite.json) or .aseprite/.ase (frames, layers, tags kept); pixel art drawn big becomes its true pixels'),
    width: z.number().int().min(1).max(1024).optional().describe('px (characters 16-48, items 12-24, tiles 16 or 32); with source: convert to it'),
    height: z.number().int().min(1).max(1024).optional(),
    palette: z.union([z.string().min(1).max(400), z.array(z.strictObject({ name: z.string().min(1).max(60), color: z.string().min(4).max(9), key: z.string().min(1).max(2).optional() })).min(1).max(255)]).optional()
      .describe(`A built-in palette (${BUILTIN_PALETTES.map((p) => p.name).join(', ')}; default meadow; with source: the image's own colors), a document path to SHARE its palette (every piece of one game), or colors [{name, color:"#rrggbb", key?}] (key = one grid character)`),
    colors: z.number().int().min(2).max(255).optional().describe('With source, no palette: colors to keep'),
    pixelSize: z.number().min(0).max(512).optional().describe('AI pixel art drawn big: image px per art pixel if the guess is wrong; 0: a plain picture'),
    removeBackground: z.boolean().optional().describe('Pixel art drawn big: clear its backdrop'),
    into: z.strictObject({ doc, as: z.enum(['layer', 'reference']), frame: z.number().int().min(0).optional() }).optional().describe('With source: into an existing document as a layer (its palette) or reference'),
    ramps: z.array(z.strictObject({ name: z.string().min(1).max(60), colors: z.array(z.union([z.number().int().min(1).max(255), z.string().min(1).max(60)])).min(1).max(32) })).max(64).optional().describe('Ramps darkest first, by color name or index (built-in palettes have them)'),
    layers: z.array(z.string().min(1).max(80)).min(1).max(64).optional().describe('Layer names, bottom first (default ["Layer 1"])'),
    frames: z.number().int().min(1).max(256).optional(),
    frameDuration: z.number().int().min(10).max(60000).optional().describe('ms per frame (default 100)'),
    pixelsPerUnit: z.number().positive().max(10000).optional().describe('Export px per meter (default 16)'),
    normalMap: z.boolean().optional().describe('Also export a normal map (lit 2D)'),
    pivot: z.tuple([z.number(), z.number()]).optional().describe('[0.5,0] bottom-center (default; characters), [0.5,0.5] center (items)'),
    notes: z.string().max(60000).optional(),
    style: z.string().min(1).max(400).optional().describe(`A look for the whole game: ${BUILTIN_STYLES.map((s) => s.name).join(', ')}, or a project *.pixelstyle.json. Sets palette, light, scale and drawing rules (in the notes; follow them).`),
    mustBeNew: z.boolean().optional(),
  },
  pixel_draw: {
    doc,
    ops: z.array(AnyOpSchema).min(1).max(5000).optional().describe('Applied in order as ONE undo step; any invalid op cancels them all'),
    layer: layer.optional().describe('Default layer for the ops (default: the first unlocked layer)'),
    frames: FrameSelSchema.optional().describe('Default frames (default 0); several frames apply each op to each'),
    preview,
    label: z.string().max(120).optional().describe('Undo label shown to the user'),
    undo: z.number().int().min(1).max(100).optional().describe('Instead of ops: steps to undo (one history with the user)'),
    redo: z.number().int().min(1).max(100).optional(),
  },
  pixel_script: {
    doc,
    source: z.string().min(1).max(500_000).optional().describe('JavaScript (API: engine_reference("pixel-script")). Omit to re-run the saved script given by `script`.'),
    script: z.string().min(1).max(80).optional().describe('Saved script id/name to re-run, or to replace with the new source'),
    name: z.string().min(1).max(80).optional().describe('Name to save the script under'),
    seed: z.number().int().optional(),
    layer: layer.optional().describe('Layer that layer() uses when called without a name'),
    uses: z.array(z.string().min(1).max(300)).max(64).optional().describe('Shared project modules (*.paint.js) loaded first; define reusable part functions there'),
    timeoutMs: z.number().int().min(100).max(60000).optional(),
    save: z.boolean().optional().describe('Keep the script with the document (default true)'),
    preview,
  },
  pixel_view: {
    doc: doc.optional().describe('Omit to list the project\'s pixel documents and the built-in palettes'),
    mode: z.enum(PIXEL_VIEW_MODES).optional()
      .describe('info (default): facts; check: craft review; pictures: context (upscale + 1x/2x/3x), frame (grid, coordinates), frames (strip), onion (motion: each frame over a red ghost of the one before, pixels changed per step, motion checks), compare (before/after, compareSteps back), layers, tiles (3x3 seams), reference (beside it, match score)'),
    rows: z.strictObject({ layer: layer.optional().describe('Omit for all visible layers merged'), frame: z.number().int().min(0).optional(), rect: rect.optional(), merged: z.boolean().optional() }).optional()
      .describe('info: the pixels as text rows of palette keys, for exact reading'),
    checks: z.boolean().optional().describe('info: quality warnings (default true)'),
    scripts: z.boolean().optional().describe('info: include the source of saved scripts'),
    frames: FrameSelSchema.optional().describe('Pictures: which frames; check: a list of frame indices'),
    layers: z.array(layer).max(64).optional(),
    fix: z.boolean().optional().describe('check: apply the safe fixes first (orphans, doubled corners, flicker; one undo step)'),
    tile: z.boolean().optional().describe('check: judge it as a repeating tile (seams)'),
    region: rect.optional().describe('Pictures: zoom into a region'),
    scale: z.number().int().min(1).max(64).optional(),
    grid: z.boolean().optional(),
    coords: z.boolean().optional(),
    background: z.string().min(1).max(20).optional().describe('checker, dark, mid, light or #rrggbb'),
    maxSize: z.number().int().min(128).max(2048).optional(),
    compareSteps: z.number().int().min(1).max(100).optional(),
  },
  pixel_reference: {
    image: z.string().min(1).max(400).describe('Project image to make a pixel sprite of (painting, sketch, AI picture, fake pixel art)'),
    doc,
    width: z.number().int().min(4).max(512).optional().describe('Canvas size for a new document (default: the hidden pixel grid of fake pixel art, else 32 on the long side)'),
    height: z.number().int().min(4).max(512).optional(),
    palette: z.string().min(1).max(400).optional().describe('Built-in palette, or a document path to use its palette (keeps a game consistent). Default: extracted from the image.'),
    colors: z.number().int().min(2).max(64).optional().describe('Colors to extract when no palette is given (default 16)'),
    action: z.enum(['start', 'score']).optional().describe('start: automatic first pass (default for a new document); score: compare the current drawing'),
    layer: layer.optional().describe('Layer to draw/compare (default "Art")'),
    frame: z.number().int().min(0).optional(),
    placement: z.strictObject({ x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive(), crop: rect.nullable().optional() }).optional().describe('Where the reference lands on the canvas (default: fit, bottom-aligned)'),
    pixelSize: z.number().min(0).max(512).optional().describe('AI pixel art drawn big: image px per art pixel, if the guess in the reply is wrong; 0: a plain picture'),
    removeBackground: z.boolean().optional().describe('start: make a flat backdrop transparent first (default true)'),
  },
  pixel_export: {
    doc,
    gif: z.boolean().optional().describe('Also write an animated GIF (<name>.gif, 4x) of the first animation, to share'),
    aseprite: z.boolean().optional().describe('Also write <name>.aseprite (layers, frames, tags) for editing in Aseprite'),
    parts: z.union([z.literal(true), pixelCraftSchemas['pixel.parts'].omit({ doc: true })]).optional()
      .describe('For a layered character: write each "part:<name>" layer (or every visible layer) as a cropped PNG and return the exact create_character call (pivots from "pivot:x,y" tags, parents from "parent:<name>" tags, draw order, frame size). true, or {frame?, folder?, untagged?: "skip"|"body"}'),
  },
}

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

/** RPC call -> MCP content (text, then the preview image). Failures become tool errors. */
export async function pixelCall<M extends EngineRpcMethod>(invoke: EngineInvoker, method: M, params: EngineRpcParams<M>): Promise<{ content: Content[]; isError?: boolean }> {
  try {
    const result = (await invoke(method, params)) as unknown as PixelToolResult
    const content: Content[] = [{ type: 'text', text: result.text }]
    if (result.image) content.push({ type: 'image', data: result.image.base64, mimeType: result.image.mimeType })
    return { content }
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }
  }
}

const opName = (o: unknown) => (o as { shape: { op: { value: string } } }).shape.op.value
const STRUCTURE_OPS = new Set(StructureOpSchemas.map(opName))

const DRAW_DESCRIPTION = `Change a pixel document (live in the editor, undoable, auto-saved and exported): draw, fix and structure ops in one list. ops: [{op, ...fields}] applied in order as ONE undo step; any invalid op cancels them all and the error lists what that op allows. Exact fields: engine_reference("pixel-ops") (draw, fix), "pixel-structure" (layers, frames, palette).
Draw: ${opSummary(DrawOpSchemas, ['op', 'layer', 'frames'])}.
Fix: ${opSummary(FixOpSchemas, ['op', 'layer', 'frames'])}.
Structure: ${StructureOpSchemas.map(opName).join(', ')} (tags like "part:arm-left"; addFrames copyOf).
grid rows are palette keys ("." transparent, "~" keep): best for small precise art, 8-48 px at once. shade before outline; polish re-shades rough art by form. Colors: palette indices, names or grid keys (pixel_view lists them); x right, y down from the top-left. Returns what changed, quality warnings and a preview. undo/redo instead of ops steps through the history.`

const fail = (text: string) => Promise.resolve({ isError: true, content: [{ type: 'text' as const, text }] })
const given = (p: Record<string, unknown>, keys: readonly string[]) => keys.filter((k) => p[k] !== undefined)

const BLANK_ONLY = ['ramps', 'layers', 'frames', 'frameDuration', 'pixelsPerUnit', 'normalMap', 'pivot', 'notes', 'style', 'mustBeNew'] as const
const VIEW_FIELDS: Record<'info' | 'check' | 'picture', readonly string[]> = {
  info: ['rows', 'checks', 'scripts'],
  check: ['frames', 'layers', 'fix', 'tile'],
  picture: ['frames', 'layers', 'region', 'scale', 'grid', 'coords', 'background', 'maxSize', 'compareSteps'],
}
const ALL_VIEW_FIELDS = [...new Set(Object.values(VIEW_FIELDS).flat())]

export function pixelTools(invoke: EngineInvoker) {
  return [
    compactTool('pixel_create', 'Create a pixel art document (<name>.pixel.json: layers, frames, animations, palette with ramps), blank (path, width, height) or from a source image, sheet or Aseprite file. Saving exports <name>.png + <name>.sprite.json (+ normal map) for sprites. Decide size and palette first; a game\'s later documents take palette: "<first document path>" to share it. Opens it if it exists.', pixelSchemas.pixel_create, { loose: { palette: '', ramps: '', into: '' } },
      (p) => {
        if (p.source) {
          const blank = given(p, BLANK_ONLY)
          if (blank.length) return fail(`${blank.join(', ')}: only for a blank document. With source, pixel_create takes path, width, height, palette (a name or document), colors, into.`)
          if (Array.isArray(p.palette)) return fail('With source, palette is a built-in palette name or a document path (its palette is used), not a color list.')
          return pixelCall(invoke, 'pixel.import', { source: p.source, path: p.path, width: p.width, height: p.height, palette: p.palette as string | undefined, colors: p.colors, into: p.into, pixelSize: rpcPixelSize(p.pixelSize), removeBackground: p.removeBackground })
        }
        if (!p.path || !p.width || !p.height) return fail('A blank document needs path, width and height (or give source to make it from an image).')
        const fromSource = given(p, ['colors', 'into', 'pixelSize', 'removeBackground'])
        if (fromSource.length) return fail(`${fromSource.join(', ')}: only with source (making a document from an image).`)
        const { source: _source, colors: _colors, into: _into, pixelSize: _pixelSize, removeBackground: _removeBackground, ...create } = p
        return pixelCall(invoke, 'pixel.create', { ...create, path: p.path, width: p.width, height: p.height })
      }),
    compactTool('pixel_draw', DRAW_DESCRIPTION, pixelSchemas.pixel_draw, { loose: { ops: 'Draw, fix and structure ops, applied in order', preview: PREVIEW_NOTE }, topic: 'pixel-ops' },
      (p) => {
        const { doc, ops, undo, redo, ...rest } = p
        if (undo || redo) {
          if (ops) return fail('Give ops, or undo/redo, not both.')
          return pixelCall(invoke, 'pixel.history', { doc, undo, redo })
        }
        if (!ops) return fail('Give ops (draw, fix or structure ops: engine_reference("pixel-ops"), "pixel-structure"), or undo/redo.')
        // Only structure changes (layers, frames, palette): no picture unless asked.
        const structural = ops.every((o) => STRUCTURE_OPS.has((o as { op: string }).op))
        return pixelCall(invoke, 'pixel.apply', { doc, ops: ops as EngineRpcParams<'pixel.apply'>['ops'], ...rest, preview: rest.preview ?? (structural ? false : undefined) })
      }),
    compactTool('pixel_script', 'Run a paint script: JavaScript that draws layers and frames procedurally (loops, math-driven poses, seeded noise, reusable parts, isometric boxes) in a sandbox. Read the API first: engine_reference("pixel-script"). The script is saved with the document, so "make the scarf longer" is a small edit and a re-run (script: id, source: new version). Use it for anything procedural or repeated across frames; pixel_draw for small precise edits.', pixelSchemas.pixel_script, { loose: { preview: PREVIEW_NOTE } },
      (p) => pixelCall(invoke, 'pixel.script', p)),
    compactTool('pixel_view', 'Look at a pixel document. mode info (default): size, palette by ramp (index, grid key, name, hex), layers, frames, animations, scripts, quality warnings (strays, banding, pillow shading, outline gaps, boiling); rows: pixels as text. Pictures: crisp upscale with grid and coordinates, game size, strip, onion skin, before/after, layers, tiled, color cycle steps (mode cycles), beside its reference; check every piece at 1x too. check: the craft review pixel artists use (ramps, values, jaggies, outlines, contrast; animations: loop, flicker, jitter, timing, missing in-betweens, parts that jump, twitches, follow-through, holds), findings with where and the fix, score 0-100, "passed" = no blocking errors: before calling art done. No doc: lists documents and palettes.', pixelSchemas.pixel_view, { loose: { rows: '', region: 'Pictures: zoom into a region' } },
      (p) => {
        const { doc, mode = 'info' } = p
        const fields = given(p, ALL_VIEW_FIELDS)
        if (!doc) return fields.length || p.mode ? fail('Give doc (omit everything to list the documents).') : pixelCall(invoke, 'pixel.list', {})
        const kind = mode === 'info' || mode === 'check' ? mode : 'picture'
        const wrong = fields.filter((f) => !VIEW_FIELDS[kind].includes(f))
        if (wrong.length) return fail(`${wrong.join(', ')}: not for mode "${mode}". It takes ${VIEW_FIELDS[kind].join(', ')}.`)
        if (kind === 'info') return pixelCall(invoke, 'pixel.inspect', { doc, grid: p.rows, checks: p.checks, scripts: p.scripts })
        if (kind === 'check') {
          if (p.frames !== undefined && !(Array.isArray(p.frames) && p.frames.every((f) => typeof f === 'number'))) return fail('check: frames is a list of frame indices, e.g. [0, 1, 2].')
          return pixelCall(invoke, 'pixel.check', { doc, frames: p.frames as number[] | undefined, layers: p.layers, fix: p.fix, tile: p.tile })
        }
        const { rows: _rows, checks: _checks, scripts: _scripts, fix: _fix, tile: _tile, ...picture } = p
        return pixelCall(invoke, 'pixel.preview', { ...picture, doc, mode: mode as (typeof PICTURE_MODES)[number] })
      }),
    tool('pixel_reference', 'Make a faithful pixel sprite of a reference image (painting, sketch, AI picture, fake pixel art) and measure it. action "start" (new documents) does an automatic first pass (background removed, then pixel art drawn big back to its real pixels 1:1 with the doubtful ones listed to fix, else a feature-preserving downscale; palette, clean-up) and keeps the image as a reference. Each call returns a match score 0..100, what this size can reach, the worst regions (where, shape/tone/detail) and reference | drawing | overlay | differences. Loop: fix the worst region with pixel_draw, action "score"; stop at STOP.', pixelSchemas.pixel_reference,
      (p) => pixelCall(invoke, 'pixel.reference', { ...p, pixelSize: rpcPixelSize(p.pixelSize) })),
    tool('pixel_export', 'Save a pixel document now and (re)write its export, returning the sprite sheet path and animation names for a scene sprite component (saving is automatic; call it before placing the art). gif / aseprite: also those files. parts: hand it to the layered-character system: each "part:<name>" layer as a cropped PNG plus the exact create_character call. Draw one layer per body part, export with parts, then create_character.', pixelSchemas.pixel_export,
      async (p) => {
        const { doc, gif, aseprite, parts } = p
        if (!parts) return pixelCall(invoke, 'pixel.export', { doc, gif, aseprite })
        const cut = () => pixelCall(invoke, 'pixel.parts', { doc, ...(parts === true ? {} : parts) })
        if (!gif && !aseprite) return cut()
        const exported = await pixelCall(invoke, 'pixel.export', { doc, gif, aseprite })
        if (exported.isError) return exported
        const cutOut = await cut()
        return { content: [...exported.content, ...cutOut.content], ...(cutOut.isError ? { isError: true } : {}) }
      }),
    compactTool('pixel_animate', 'Animate by parts without boiling: each layer is a rigid part drawn once (frame from) and placed per new frame by interpolated keys (whole-pixel moves stay pixel-identical, angle turns it with RotSprite about its pivot, scale squashes/stretches, parent follows another part); smears and sub-pixel motion. split first cuts parts out of a layer into "part:<name>" layers. Appends frames (or at: overwrite) and names the clip. How keys, smear and split work: engine_reference("pixel-animate"). For jointed characters (walks, attacks) prefer layered characters: pixel_export with parts, then create_character.', pixelCraftSchemas['pixel.animate'].shape, { loose: { tracks: 'One per part layer; keys {frame, dx?, dy?, angle?, scale?, ease?}', split: 'Cut parts out of a layer first' }, topic: 'pixel-animate' },
      (p) => pixelCall(invoke, 'pixel.animate', p)),
    compactTool('pixel_generate', 'Generate art in a palette or style. kind autotile: a complete auto-tiling set (corner16 or blob47, topdown or side, variants, seam check, <name>.tileset.json; with map paints a map document); texture: one seamless tile; iso-ground: 2:1 isometric ground tiles; effect: slash, impact, explosion, smoke, fire, sparkle, magic or splash as a timed clip; directions: per-direction clips "<animation>@<direction>" for a top-down or isometric character. Fields by kind: engine_reference("pixel-generate").', pixelCraftSchemas['pixel.generate'].shape, { loose: { fill: 'Autotile source (terrain A)', base: 'Terrain B source, null = transparent', lip: 'Side-view surface source' }, topic: 'pixel-generate' },
      (p) => pixelCall(invoke, 'pixel.generate', p)),
  ]
}

/** Titles shown in the agent transcript for the pixel tools (see mapping.ts). */
export function pixelToolLabels(p: Record<string, unknown>): Record<string, string> {
  const d = JSON.stringify(typeof p.doc === 'string' ? p.doc : typeof p.path === 'string' ? p.path : '')
  const n = Array.isArray(p.ops) ? p.ops.length : 0
  const mode = typeof p.mode === 'string' ? p.mode : 'info'
  return {
    pixel_create: typeof p.source === 'string' ? `Import ${JSON.stringify(p.source)} as pixel art` : `Create pixel art ${d}`,
    pixel_draw: p.undo || p.redo ? `${p.redo ? 'Redo' : 'Undo'} on ${d}` : `Draw on ${d}${n ? ` (${n} op${n === 1 ? '' : 's'})` : ''}`,
    pixel_script: `Run paint script on ${d}`,
    pixel_view: !p.doc ? 'List pixel art' : mode === 'info' ? `Inspect pixel art ${d}` : mode === 'check' ? `Check the craft of ${d}` : `Look at ${d}`,
    pixel_reference: `Pixel art from ${JSON.stringify(typeof p.image === 'string' ? p.image : '')}`,
    pixel_export: p.parts ? `Export parts of ${d}` : `Export ${d}`,
    pixel_animate: `Animate parts of ${d}`,
    pixel_generate: `Generate ${typeof p.kind === 'string' ? p.kind : 'pixel art'}${p.effect ? ` (${String(p.effect)})` : ''} ${d}`,
  }
}
