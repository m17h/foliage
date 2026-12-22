/**
 * Strict schemas of the document operations (`ops.ts`), used to validate
 * agent tool input (main process) and engine RPC params (editor) alike.
 */
import { z } from 'zod'
import { BLEND_MODES } from './format'
import { CYCLE_MODES } from '../color-cycle'
import { DITHER_PATTERNS } from './raster'

const n = z.number()
const int = z.number().int()
const point = z.tuple([n, n]).describe('[x, y] in canvas pixels, origin top-left')
const rect = z.strictObject({ x: n, y: n, w: n.positive(), h: n.positive() }).describe('{x, y, w, h} in canvas pixels')
export const ColorRefSchema = z.union([int.min(0).max(255), z.string().min(1).max(60)]).describe('Palette index, color name, grid key or exact hex; 0 / "." / "transparent" erases')
const color = ColorRefSchema
export const FrameSelSchema = z.union([
  int.min(0),
  z.array(int.min(0)).max(256),
  z.literal('all'),
  z.strictObject({ from: int.min(0), to: int.min(0) }),
  z.string().min(1).max(60),
]).describe('Frame index, list, "all", {from,to}, "2-5" or an animation name')

const targetFields = {
  layer: z.string().min(1).max(80).optional().describe('Layer id or name for this op (overrides the call\'s layer)'),
  frames: FrameSelSchema.optional(),
}
const paint = {
  size: int.min(1).max(64).optional().describe('Brush size (strokes)'),
  shape: z.enum(['square', 'round']).optional(),
  mirror: z.enum(['x', 'y', 'xy']).optional().describe('Mirror across the canvas center'),
  lockAlpha: z.boolean().optional().describe('Only paint over drawn pixels'),
  behind: z.boolean().optional().describe('Only paint into empty pixels'),
  within: z.strictObject({ rect: rect.optional(), colors: z.array(color).max(64).optional() }).optional().describe('Limit to a rect and/or pixels of these colors'),
}
const op = <T extends string, S extends z.ZodRawShape>(name: T, shape: S, description: string) =>
  z.strictObject({ op: z.literal(name), ...targetFields, ...shape }).describe(description)

export const DrawOpSchemas = [
  op('pixels', { points: z.array(point).min(1).max(65_536), color, ...paint }, 'Set single pixels'),
  op('line', { from: point, to: point, color, perfect: z.boolean().optional().describe('Pixel-perfect (no L corners), default true'), ...paint }, 'Line'),
  op('polyline', { points: z.array(point).min(1).max(8192), color, closed: z.boolean().optional(), ...paint }, 'Connected strokes'),
  op('rect', { x: n, y: n, w: n.positive(), h: n.positive(), color, fill: z.boolean().optional().describe('Default true'), ...paint }, 'Rectangle'),
  op('ellipse', { x: n, y: n, w: n.positive(), h: n.positive(), color, fill: z.boolean().optional(), ...paint }, 'Ellipse inside the box x,y,w,h'),
  op('circle', { cx: n, cy: n, r: n.min(0), color, fill: z.boolean().optional(), ...paint }, 'Circle of diameter 2r+1 centered on a pixel'),
  op('polygon', { points: z.array(point).min(2).max(8192), color, fill: z.boolean().optional(), ...paint }, 'Polygon (edges included)'),
  op('fill', { x: n, y: n, color, diagonal: z.boolean().optional(), global: z.boolean().optional().describe('Every pixel of that color, not just connected'), ...paint }, 'Bucket fill'),
  op('replace', { from: color, to: color, ...paint }, 'Replace a color'),
  op('grid', { x: n.optional(), y: n.optional(), rows: z.array(z.string().max(1024)).min(1).max(1024).describe('Rows of palette keys; "." transparent, "~" keep'), ...paint }, 'Text grid at x,y'),
  op('erase', { rect: rect.optional(), colors: z.array(color).max(64).optional() }, 'Clear pixels (all, a rect, or some colors)'),
  op('copy', { rect, to: point, fromFrame: int.min(0).optional(), fromLayer: z.string().min(1).max(80).optional(), flip: z.enum(['x', 'y']).optional() }, 'Copy a region (optionally from another frame/layer)'),
  op('move', { rect, to: point, fromFrame: int.min(0).optional(), fromLayer: z.string().min(1).max(80).optional(), flip: z.enum(['x', 'y']).optional() }, 'Move a region'),
  op('flip', { axis: z.enum(['x', 'y']), rect: rect.optional() }, 'Flip the cel or a region'),
  op('rotate', { turns: int.min(-3).max(3).optional(), angle: n.min(-360).max(360).optional().describe('Degrees clockwise (RotSprite, crisp)'), rect: rect.optional(), method: z.enum(['rotsprite', 'nearest']).optional() }, 'Rotate the cel or a region'),
  op('scale', { factor: z.union([n.positive().max(16), z.tuple([n.positive().max(16), n.positive().max(16)])]), rect: rect.optional(), anchor: z.enum(['center', 'bottom', 'topleft']).optional() }, 'Scale crisply'),
  op('shift', { dx: int, dy: int, wrap: z.boolean().optional().describe('Wrap around (seamless tiles)') }, 'Move every pixel'),
  op('dither', { rect, colors: z.tuple([color, color]), pattern: z.enum(DITHER_PATTERNS).optional(), amount: z.union([n.min(0).max(1), z.tuple([n.min(0).max(1), n.min(0).max(1)])]).describe('Share of the second color, or a gradient [start,end]'), direction: z.enum(['x', 'y']).optional(), ...paint }, 'Dithered blend'),
] as const

export const FixOpSchemas = [
  op('outline', { color: z.union([z.literal('auto'), z.literal('selective'), color]).optional().describe('auto = darkest of the neighbouring ramp (default); selective = softer on the lit side; or a color'), where: z.enum(['outside', 'inside']).optional(), corners: z.boolean().optional().describe('8-connected (fills corners); default false'), within: z.strictObject({ rect: rect.optional() }).optional() }, 'Outline everything drawn'),
  op('shade', { light: point.optional().describe('Light direction, default the document light [-1,-1] (top-left)'), strength: n.min(0).max(4).optional().describe('Ramp steps, default 1.5'), by: z.enum(['parts', 'whole']).optional(), bevel: n.min(0).max(16).optional(), dither: z.boolean().optional(), highlights: z.boolean().optional(), shadows: z.boolean().optional(), skip: z.array(color).max(32).optional(), within: z.strictObject({ rect: rect.optional(), colors: z.array(color).max(64).optional() }).optional() }, 'Shade flat colors along their ramps from the light'),
  op('removeStrays', { mode: z.enum(['noise', 'all']).optional(), keep: z.array(color).max(32).optional() }, 'Remove lone pixels'),
  op('fixJaggies', { colors: z.array(color).max(32).optional() }, 'Remove doubled corners on lines'),
  op('removeAntiAliasing', {}, 'Snap in-between edge colors and semi-transparent edges'),
  op('remap', { map: z.record(z.string(), color) }, 'Recolor pixels {"from": "to"} (palette swap on the art)'),
  op('polish', { light: point.optional().describe('Default the document light'), outline: z.enum(['auto', 'selective', 'dark', 'keep', 'none']).optional().describe('auto (default): re-color an existing outline selectively, else add one when there is room'), strength: n.min(1).max(2).optional().describe('2 (default) adds a core shadow where the ramp allows'), highlights: z.boolean().optional(), reflected: z.boolean().optional(), occlusion: z.boolean().optional(), flatten: z.boolean().optional().describe('Collapse existing shading first (default true)'), minCluster: int.min(1).max(8).optional(), keep: z.array(color).max(32).optional().describe('Colors never changed (eyes, accents)'), ramps: z.boolean().optional().describe('Build missing ramps first (default true)') }, 'Re-shade rough art by form like a pixel artist: flat materials, light from the style direction, clean clusters, core shadow, reflected light, highlight, occlusion, selective outline'),
  op('cleanup', { keep: z.array(color).max(32).optional() }, 'Safe automatic craft fixes: orphan pixels to their neighbours, doubled corners on lines'),
] as const

const ref = z.string().min(1).max(80)
/** Structure ops act on the whole document: no layer/frames target. */
const sop = <T extends string, S extends z.ZodRawShape>(name: T, shape: S, description: string) =>
  z.strictObject({ op: z.literal(name), ...shape }).describe(description)
export const StructureOpSchemas = [
  sop('addLayer', { name: z.string().min(1).max(80), above: ref.optional(), tags: z.array(z.string().min(1).max(60)).max(16).optional(), copyOf: ref.optional(), opacity: n.min(0).max(1).optional(), blend: z.enum(BLEND_MODES).optional() }, 'New layer (top by default)'),
  sop('updateLayer', { layer: ref, name: z.string().min(1).max(80).optional(), visible: z.boolean().optional(), opacity: n.min(0).max(1).optional(), blend: z.enum(BLEND_MODES).optional(), locked: z.boolean().optional(), tags: z.array(z.string().min(1).max(60)).max(16).optional() }, 'Change a layer'),
  sop('removeLayer', { layer: ref }, 'Delete a layer'),
  sop('moveLayer', { layer: ref, index: int.min(0) }, 'Reorder (0 = bottom)'),
  sop('mergeDown', { layer: ref }, 'Merge into the layer below'),
  sop('addFrames', { count: int.min(1).max(256).optional(), at: int.min(0).optional(), copyOf: int.min(0).optional(), duration: int.min(10).max(60000).optional() }, 'Insert frames (empty or copies)'),
  sop('removeFrames', { frames: FrameSelSchema }, 'Delete frames'),
  sop('moveFrame', { from: int.min(0), to: int.min(0) }, 'Reorder a frame'),
  sop('setDuration', { frames: FrameSelSchema, duration: int.min(10).max(60000) }, 'Frame time in ms'),
  sop('setAnimation', { name: z.string().min(1).max(60), from: int.min(0), to: int.min(0), loop: z.boolean().optional(), direction: z.enum(['forward', 'pingpong']).optional() }, 'Create or change a named animation'),
  sop('removeAnimation', { name: z.string().min(1).max(60) }, 'Delete an animation'),
  sop('addColor', { name: z.string().min(1).max(60), color: z.string().min(4).max(9), key: z.string().min(1).max(2).optional() }, 'Add a palette color'),
  sop('setColor', { color, value: z.string().min(4).max(9).optional(), name: z.string().min(1).max(60).optional(), key: z.string().min(1).max(2).optional() }, 'Change a palette color (recolors every pixel using it)'),
  sop('removeColor', { color, replaceWith: color.optional() }, 'Remove a palette color'),
  sop('moveColor', { color, index: int.min(1).max(255).describe('New palette position (1-based)') }, 'Reorder the palette; pixels and ramps follow their colors exactly'),
  sop('setRamp', { name: z.string().min(1).max(60), colors: z.array(color).min(1).max(32) }, 'Define a ramp, darkest first'),
  sop('cycleRamp', {
    name: z.string().min(1).max(60),
    cycle: z.union([
      z.strictObject({
        speed: n.min(0).max(60).optional().describe('Steps per second (default 8; water 6-10, lava 3-5, runes 2-4)'),
        mode: z.enum(CYCLE_MODES).optional().describe('loop (default: water, belts) or back-and-forth (pulsing runes, breathing lava)'),
        unevenness: n.min(0).max(1).optional().describe('0 steady (default) .. 1 uneven timing (fire, flicker)'),
        smooth: z.boolean().optional().describe('Blend between steps (default false; whole-color swaps suit pixel art)'),
        reverse: z.boolean().optional().describe('Flow from the last color towards the first'),
        on: z.boolean().optional(),
      }),
      z.null(),
    ]).describe('Cycle settings, merged into the current ones (null: stop cycling)'),
  }, 'Color cycling: the ramp colors move along it over time (pixels drawn in its colors, in ramp order, flow from the first color to the last). Exported into the sheet; check with pixel_view mode "cycles"'),
  sop('removeRamp', { name: z.string().min(1).max(60) }, 'Delete a ramp'),
  sop('addRamp', { name: z.string().min(1).max(40), base: z.string().min(4).max(9), steps: int.min(2).max(12).optional(), at: int.min(0).optional(), hueShift: n.min(0).max(120).optional() }, 'Generate a hue-shifted ramp around a base color'),
  sop('setPalette', { palette: z.union([z.string().min(1).max(60), z.array(z.strictObject({ name: z.string().min(1).max(60), color: z.string().min(4).max(9), key: z.string().min(1).max(2).optional() })).max(255)]), ramps: z.array(z.strictObject({ name: z.string().min(1).max(60), colors: z.array(int.min(1).max(255)).max(32) })).max(64).optional(), remap: z.enum(['nearest', 'index']).optional() }, 'Replace the palette (built-in name or colors)'),
  sop('resize', { width: int.min(1).max(1024), height: int.min(1).max(1024), anchor: z.enum(['center', 'bottom', 'top', 'left', 'right', 'topleft', 'bottomleft']).optional() }, 'Canvas size (content kept)'),
  sop('setPivot', { pivot: point.describe('[0,0] bottom-left .. [1,1] top-right') }, 'Sprite pivot'),
  sop('setLight', { light: point }, 'Light direction'),
  sop('tuneRamp', { name: z.string().min(1).max(60), hueShift: n.min(0).max(90).optional().describe('Degrees toward cool shadows and warm lights (default 30)'), even: z.boolean().optional().describe('Even lightness steps (default true)') }, 'Fix a straight or uneven ramp: hue-shift and even its steps'),
  sop('setExport', { image: z.string().min(5).max(300).optional().describe('Image file, relative to the document'), sheet: z.string().min(13).max(300).optional().describe('Sheet file (*.sprite.json), relative to the document'), imageOnly: z.boolean().optional().describe('Write only the image, no sprite sheet'), pixelsPerUnit: n.positive().max(10000).optional(), normalMap: z.boolean().optional(), columns: int.min(0).max(256).optional(), enabled: z.boolean().optional(), normal: z.strictObject({ bevel: n.min(0).max(16).optional(), detail: n.min(0).max(4).optional(), strength: n.min(0).max(16).optional() }).optional() }, 'Export settings'),
  sop('setNotes', { notes: z.string().max(20000) }, 'Notes'),
  sop('addReference', { image: z.string().min(1).max(300), x: n.optional(), y: n.optional(), width: n.positive().optional(), height: n.positive().optional(), crop: rect.nullable().optional(), opacity: n.min(0).max(1).optional(), frame: int.min(0).nullable().optional() }, 'Add a reference image (not exported)'),
  sop('updateReference', { id: ref, x: n.optional(), y: n.optional(), width: n.positive().optional(), height: n.positive().optional(), crop: rect.nullable().optional(), opacity: n.min(0).max(1).optional(), visible: z.boolean().optional(), frame: int.min(0).nullable().optional() }, 'Move or crop a reference'),
  sop('removeReference', { id: ref }, 'Remove a reference'),
] as const

export const PixelOpSchema = z.discriminatedUnion('op', [...DrawOpSchemas, ...FixOpSchemas, ...StructureOpSchemas])
export const DrawOrFixOpSchema = z.discriminatedUnion('op', [...DrawOpSchemas, ...FixOpSchemas])

export const PreviewParamsSchema = z.strictObject({
  mode: z.enum(['frame', 'frames', 'onion', 'compare', 'context', 'layers', 'tiles', 'cycles', 'reference']).optional(),
  frames: FrameSelSchema.optional(),
  layers: z.array(ref).max(64).optional(),
  region: rect.optional(),
  scale: int.min(1).max(64).optional(),
  grid: z.boolean().optional(),
  coords: z.boolean().optional(),
  background: z.string().min(1).max(20).optional(),
  maxSize: int.min(128).max(2048).optional(),
})
