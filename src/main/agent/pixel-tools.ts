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
import { DrawOpSchemas, DrawOrFixOpSchema, FixOpSchemas, FrameSelSchema, PreviewParamsSchema, StructureOpSchemas } from '../../shared/pixel/ops-schema'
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
export const PIXEL_GENERATE_NOTES = `kind "autotile": a complete auto-tiling set from source textures (fill = terrain A, base = terrain B or null for transparent, lip = side-view surface): rule corner16 (16 corner tiles) or blob47 (47 blob tiles), view topdown or side, edge light/shadow, decorated variants, seam check, writes <name>.tileset.json (tile ids, corners/masks, variants) and with map (0/1 rows) paints a map document. Sources: {texture: grass|dirt|stone|sand|water|bricks|planks, ramp} or {doc, layer, rect}. kind "texture": one seamless texture tile (texture, ramp, tile). kind "iso-ground": 2:1 isometric ground tiles (tile = diamond width, depth = side height) as frame variants. kind "effect": effect slash|impact|explosion|smoke|fire|sparkle|magic|splash as a timed clip (size px). kind "directions": per-direction clips "<animation>@<direction>" for a top-down or isometric character (set 4|8|iso4; symmetric mirrors left from right), copied from frames from..to to redraw.`
const PREVIEW_NOTE = 'Preview image returned with the result (default on: the changed frame upscaled plus 1x/2x/3x at game size). false to skip, or options as pixel_preview takes them.'
const StructureOpSchema = z.discriminatedUnion('op', [...StructureOpSchemas])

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

export const pixelSchemas = {
  pixel_create: {
    path: doc,
    width: z.number().int().min(1).max(1024).describe('Canvas width in px (characters 16-48, items 12-24, tiles 16 or 32)'),
    height: z.number().int().min(1).max(1024),
    palette: z.union([z.string().min(1).max(400), z.array(z.strictObject({ name: z.string().min(1).max(60), color: z.string().min(4).max(9), key: z.string().min(1).max(2).optional() })).min(1).max(255)]).optional()
      .describe(`A built-in palette (${BUILTIN_PALETTES.map((p) => p.name).join(', ')}; default meadow), an existing document path to SHARE its palette (do this for every piece of one game), or colors [{name, color:"#rrggbb", key?}] (key = one grid character)`),
    ramps: z.array(z.strictObject({ name: z.string().min(1).max(60), colors: z.array(z.union([z.number().int().min(1).max(255), z.string().min(1).max(60)])).min(1).max(32) })).max(64).optional().describe('Ramps darkest first, by color name or index (built-in palettes have them)'),
    layers: z.array(z.string().min(1).max(80)).min(1).max(64).optional().describe('Layer names, bottom first (default ["Layer 1"])'),
    frames: z.number().int().min(1).max(256).optional(),
    frameDuration: z.number().int().min(10).max(60000).optional().describe('ms per frame (default 100)'),
    pixelsPerUnit: z.number().positive().max(10000).optional().describe('Export pixels per world meter (default 16)'),
    normalMap: z.boolean().optional().describe('Also export a normal map for lit 2D scenes'),
    pivot: z.tuple([z.number(), z.number()]).optional().describe('[0.5,0] bottom-center (default; characters), [0.5,0.5] center (items)'),
    notes: z.string().max(20000).optional(),
    style: z.string().min(1).max(400).optional().describe(`A look for the whole game: ${BUILTIN_STYLES.map((s) => s.name).join(', ')}, or a project *.pixelstyle.json. Sets palette, light, scale and drawing rules (kept in the notes; follow them).`),
    mustBeNew: z.boolean().optional(),
  },
  pixel_inspect: {
    doc: doc.optional().describe('Omit to list the project\'s pixel documents and the built-in palettes'),
    grid: z.strictObject({ layer: layer.optional().describe('Omit for all visible layers merged'), frame: z.number().int().min(0).optional(), rect: rect.optional(), merged: z.boolean().optional() }).optional()
      .describe('Also return pixels as text rows of palette keys (with x ruler and y numbers) for exact reading'),
    checks: z.boolean().optional().describe('Quality checks (default true)'),
    scripts: z.boolean().optional().describe('Include the source of saved scripts'),
  },
  pixel_draw: {
    doc,
    ops: z.array(DrawOrFixOpSchema).min(1).max(500).describe('Applied in order as ONE undo step; any invalid op cancels them all'),
    layer: layer.optional().describe('Default layer for the ops (default: the first unlocked layer)'),
    frames: FrameSelSchema.optional().describe('Default frames (default 0); several frames apply each op to each'),
    preview,
    label: z.string().max(120).optional().describe('Undo label shown to the user'),
  },
  pixel_edit: {
    doc,
    ops: z.array(StructureOpSchema).min(1).max(200).describe('Structure changes in order, ONE undo step'),
    preview,
  },
  pixel_script: {
    doc,
    source: z.string().min(1).max(100_000).optional().describe('JavaScript (API: engine_reference("pixel-script")). Omit to re-run the saved script given by `script`.'),
    script: z.string().min(1).max(80).optional().describe('Saved script id/name to re-run, or to replace with the new source'),
    name: z.string().min(1).max(80).optional().describe('Name to save the script under'),
    seed: z.number().int().optional(),
    layer: layer.optional().describe('Layer that layer() uses when called without a name'),
    uses: z.array(z.string().min(1).max(300)).max(16).optional().describe('Shared project modules (*.paint.js) loaded first; define reusable part functions there'),
    timeoutMs: z.number().int().min(100).max(20000).optional(),
    save: z.boolean().optional().describe('Keep the script with the document (default true)'),
    preview,
  },
  pixel_preview: {
    doc,
    mode: z.enum(['frame', 'frames', 'onion', 'compare', 'context', 'layers', 'tiles', 'reference']).optional()
      .describe('context (default): upscale with coordinates + 1x/2x/3x at game size; frame: one frame with grid and coordinates; frames: labelled strip; onion: frames overlaid (red first, blue last) + changed pixels; compare: before/after (compareSteps back in history); layers: each layer apart; tiles: repeated 3x3 to check seams; reference: drawing next to its reference with a match score'),
    frames: FrameSelSchema.optional(),
    layers: z.array(layer).max(64).optional(),
    region: rect.optional().describe('Zoom into a region'),
    scale: z.number().int().min(1).max(64).optional(),
    grid: z.boolean().optional(),
    coords: z.boolean().optional(),
    background: z.string().min(1).max(20).optional().describe('checker, dark, mid, light or #rrggbb'),
    maxSize: z.number().int().min(128).max(2048).optional(),
    compareSteps: z.number().int().min(1).max(100).optional(),
  },
  pixel_import: {
    source: z.string().min(1).max(400).describe('Project image (png, jpg, webp, gif), sprite sheet (*.sprite.json, keeps frames and animations) or Aseprite file (.aseprite/.ase: layers, frames, tags)'),
    path: doc.optional().describe('Document to create (default next to the source)'),
    width: z.number().int().min(1).max(1024).optional().describe('Convert to this size (pixel-art downscale)'),
    height: z.number().int().min(1).max(1024).optional(),
    palette: z.string().min(1).max(400).optional().describe('Built-in palette or a document to take the palette from (default: the image\'s own colors)'),
    colors: z.number().int().min(2).max(255).optional(),
    into: z.strictObject({ doc, as: z.enum(['layer', 'reference']), frame: z.number().int().min(0).optional() }).optional().describe('Add to an existing document instead'),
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
  },
  pixel_history: {
    doc,
    undo: z.number().int().min(1).max(100).optional(),
    redo: z.number().int().min(1).max(100).optional(),
  },
  pixel_export: { doc, gif: z.boolean().optional().describe('Also write an animated GIF (<name>.gif, 4x) of the first animation, to share'), aseprite: z.boolean().optional().describe('Also write <name>.aseprite (layers, frames, tags) for editing in Aseprite') },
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

const DRAW_DESCRIPTION = `Draw on a pixel document (live in the editor, undoable, auto-saved and exported). ops: [{op, ...fields}] applied in order as ONE undo step; any invalid op cancels them all and the error lists what that op allows. Exact fields of every op: engine_reference("pixel-ops").
Draw: ${opSummary(DrawOpSchemas, ['op', 'layer', 'frames'])}.
Fix: ${opSummary(FixOpSchemas, ['op', 'layer', 'frames'])}.
grid rows are palette keys ("." transparent, "~" keep): best for small precise art, 8-48 px at once. shade before outline; polish re-shades rough art by form (compare before/after). Every op may set layer/frames and paint options (size, shape, mirror, lockAlpha, behind, within). Colors: palette indices, names or grid keys (pixel_inspect lists them); x right, y down from the top-left. Returns what changed, quality warnings and a preview.`

export function pixelTools(invoke: EngineInvoker) {
  return [
    compactTool('pixel_create', 'Create a pixel art document (<name>.pixel.json: layers, frames, animations, palette with ramps). Saving exports a sprite sheet (<name>.png + <name>.sprite.json, optional normal map) that scene sprites use directly. Decide size and palette first; for a game, create later documents with palette: "<first document path>" so all art shares one palette. Opens the document when it exists.', pixelSchemas.pixel_create, { loose: { palette: '', ramps: '' } },
      (p) => pixelCall(invoke, 'pixel.create', p)),
    tool('pixel_inspect', 'Describe a pixel document compactly: size, palette (index, grid key, name, hex) grouped by ramp, layers, frames, animations, references, saved scripts, quality warnings (strays, doubled lines, banding, pillow shading, outline gaps, cut-off art, boiling animation). With grid: the pixels as text rows of palette keys. Without doc: lists the documents and built-in palettes.', pixelSchemas.pixel_inspect,
      (p) => (p.doc ? pixelCall(invoke, 'pixel.inspect', { ...p, doc: p.doc }) : pixelCall(invoke, 'pixel.list', {}))),
    compactTool('pixel_draw', DRAW_DESCRIPTION, pixelSchemas.pixel_draw, { loose: { ops: 'Draw/fix ops, applied in order', preview: PREVIEW_NOTE }, topic: 'pixel-ops' },
      (p) => pixelCall(invoke, 'pixel.apply', p)),
    compactTool('pixel_edit', `Change a pixel document's structure in one undo step. ops: [{op, ...fields}], exact fields: engine_reference("pixel-structure"). Ops: ${opSummary(StructureOpSchemas)}. Layer tags such as "part:arm-left" or "reference"; addFrames copyOf starts the next animation frame from a copy; setColor recolors the art; addRamp builds a hue-shifted ramp from a base color; tuneRamp fixes a straight or uneven ramp (cool shadows, warm lights, even steps).`, pixelSchemas.pixel_edit, { loose: { ops: 'Structure ops, applied in order', preview: PREVIEW_NOTE }, topic: 'pixel-structure' },
      (p) => pixelCall(invoke, 'pixel.apply', { doc: p.doc, ops: p.ops, preview: p.preview ?? false })),
    compactTool('pixel_script', 'Run a paint script: JavaScript that draws layers and frames procedurally (loops, math-driven poses, seeded noise, reusable parts, isometric boxes) in a sandbox. Read the API first: engine_reference("pixel-script"). The script is saved with the document, so "make the scarf longer" is a small edit and a re-run (script: id, source: new version). Use it for anything procedural or repeated across frames; pixel_draw for small precise edits.', pixelSchemas.pixel_script, { loose: { preview: PREVIEW_NOTE } },
      (p) => pixelCall(invoke, 'pixel.script', p)),
    
tool('pixel_preview', 'Look at a pixel document: crisp upscales with optional pixel grid and coordinates, at game size (1x/2x/3x on mid-tone), as a labelled frame strip, onion skin of an animation, before/after an edit, layer by layer, or next to its reference image. Check every piece at 1x as well as upscaled.', pixelSchemas.pixel_preview,
      (p) => pixelCall(invoke, 'pixel.preview', p)),
    tool('pixel_import', 'Make a pixel document from a project image or sprite sheet (frames and animations kept). Upscaled pixel art is detected and reduced to its true pixels; with width/height a picture is converted to pixel art of that size. With into: add an image to an existing document as a layer (mapped to its palette) or as a reference.', pixelSchemas.pixel_import,
      (p) => pixelCall(invoke, 'pixel.import', p)),
    tool('pixel_reference', 'Make a faithful pixel sprite of a reference image (a painting, sketch, AI picture or fake pixel art) and measure how close the drawing is. action "start" (default for a new document) makes an automatic first pass (background removed, hidden pixel grid recovered, feature-preserving downscale, palette, clean-up) and keeps the image as a non-exported reference. Every call returns a match score 0..100, what this size can reach, the regions that differ most (where, shape/tone/detail, how much) and an image: reference | drawing | overlay | differences. Loop: fix the worst region with pixel_draw, then action "score"; stop when it says STOP.', pixelSchemas.pixel_reference,
      (p) => pixelCall(invoke, 'pixel.reference', p)),
    tool('pixel_history', 'Undo or redo steps of a pixel document (the user\'s and yours share one history). Returns a preview.', pixelSchemas.pixel_history,
      (p) => pixelCall(invoke, 'pixel.history', p)),
    tool('pixel_export', 'Save a pixel document now and (re)write its export, returning the sprite sheet path and animation names to use in a scene sprite component. Saving happens automatically; call this before placing the art in a scene.', pixelSchemas.pixel_export,
      (p) => pixelCall(invoke, 'pixel.export', p)),
    tool('pixel_check', 'Craft review of a pixel document by the rules pixel artists use, each finding with an id, severity, where and the fix: colors and ramps, value structure, orphans, doubled corners, jaggies, banding, pillow shading, anti-aliasing, outlines, contrast, and for animations loop closure, A-B-A flicker, volume changes, baseline jitter and timing. Score 0-100; "passed" means no blocking errors. fix: true applies the safe automatic fixes first (orphans, doubled corners, flicker) as one undo step. Use before calling art done.', pixelCraftSchemas['pixel.check'].shape,
      (p) => pixelCall(invoke, 'pixel.check', p)),
    compactTool('pixel_animate', 'Animate by parts without boiling: each layer is a rigid part drawn once (frame from) and placed per new frame by interpolated keys (whole-pixel moves stay pixel-identical, angle turns it with RotSprite about its pivot, scale squashes/stretches, parent follows another part); smears and sub-pixel motion. split first cuts parts out of a layer into "part:<name>" layers. Appends frames (or at: overwrite) and names the clip. How keys, smear and split work: engine_reference("pixel-animate"). For jointed characters (walks, attacks) prefer layered characters: pixel_parts then create_character.', pixelCraftSchemas['pixel.animate'].shape, { loose: { tracks: 'One per part layer; keys {frame, dx?, dy?, angle?, scale?, ease?}', split: 'Cut parts out of a layer first' }, topic: 'pixel-animate' },
      (p) => pixelCall(invoke, 'pixel.animate', p)),
    compactTool('pixel_generate', 'Generate art in a palette or style. kind autotile: a complete auto-tiling set (corner16 or blob47, topdown or side, variants, seam check, <name>.tileset.json; with map paints a map document); texture: one seamless tile; iso-ground: 2:1 isometric ground tiles; effect: slash, impact, explosion, smoke, fire, sparkle, magic or splash as a timed clip; directions: per-direction clips "<animation>@<direction>" for a top-down or isometric character. Fields by kind: engine_reference("pixel-generate").', pixelCraftSchemas['pixel.generate'].shape, { loose: { fill: 'Autotile source (terrain A)', base: 'Terrain B source, null = transparent', lip: 'Side-view surface source' }, topic: 'pixel-generate' },
      (p) => pixelCall(invoke, 'pixel.generate', p)),
    tool('pixel_parts', 'Hand a pixel document over to the layered-character system: writes each "part:<name>" layer (or every visible layer) as a cropped PNG and returns the exact create_character call (pivots from "pivot:x,y" tags, parents from "parent:<name>" tags, draw order, frame size). Draw one layer per body part, call this, then create_character.', pixelCraftSchemas['pixel.parts'].shape,
      (p) => pixelCall(invoke, 'pixel.parts', p)),
  ]
}

/** Titles shown in the agent transcript for the pixel tools (see mapping.ts). */
export function pixelToolLabels(p: Record<string, unknown>): Record<string, string> {
  const d = JSON.stringify(typeof p.doc === 'string' ? p.doc : typeof p.path === 'string' ? p.path : '')
  const n = Array.isArray(p.ops) ? p.ops.length : 0
  return {
    pixel_create: `Create pixel art ${d}`,
    pixel_inspect: p.doc ? `Inspect pixel art ${d}` : 'List pixel art',
    pixel_draw: `Draw on ${d}${n ? ` (${n} op${n === 1 ? '' : 's'})` : ''}`,
    pixel_edit: `Edit pixel art ${d}`,
    pixel_script: `Run paint script on ${d}`,
    pixel_preview: `Look at ${d}`,
    pixel_import: `Import ${JSON.stringify(typeof p.source === 'string' ? p.source : '')} as pixel art`,
    pixel_reference: `Pixel art from ${JSON.stringify(typeof p.image === 'string' ? p.image : '')}`,
    pixel_history: `${p.redo ? 'Redo' : 'Undo'} on ${d}`,
    pixel_export: `Export ${d}`,
    pixel_check: `Check the craft of ${d}`,
    pixel_animate: `Animate parts of ${d}`,
    pixel_generate: `Generate ${typeof p.kind === 'string' ? p.kind : 'pixel art'}${p.effect ? ` (${String(p.effect)})` : ''} ${d}`,
    pixel_parts: `Export parts of ${d}`,
  }
}
