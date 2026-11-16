/**
 * Agent tools for "3D to pixel art": one call from a model file to finished,
 * animated sprite sheets in every direction (`model_to_pixel_art`), then
 * adjusting the recipe (`adjust_pixel_art`), looking closely
 * (`preview_pixel_art`) and painting corrections on single frames
 * (`touch_up_pixel_art`). Every call answers with facts and pictures
 * (contact sheets at real size and enlarged), so the agent can judge the
 * result the way an artist would.
 */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { compactTool } from './compact-tools'
import { z } from 'zod'
import { BAKE_DETAIL, BAKE_LIGHTS, BAKE_MOTION, BAKE_OUTLINES, BAKE_SHADING, BAKE_VIEWS } from '../../shared/bake/recipe'
import type { BakeToolResult } from '../../shared/bake/rpc'
import { BUILTIN_STYLES } from '../../shared/pixel/styles'
import type { EngineRpcMethod, EngineRpcParams } from '../../shared/engine-rpc'
import type { EngineInvoker } from './types'

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/)

/** Recipe settings (all optional; null in adjust_pixel_art restores the default). */
export const bakeSettingsInput = z
  .object({
    clips: z.array(z.object({ clip: z.string().describe('Animation of the model'), name: z.string().optional().describe('Name in the sheet, as game code plays it (default: the clip\'s), e.g. { "clip": "Walk_Loop", "name": "walk" }'), frames: z.number().int().min(1).max(48).optional().describe('Drawings (default: from key poses)'), loop: z.boolean().optional() }).strict()).optional().describe('Animations to bake (default: all of the model\'s, including clips from its motion libraries). List them to bake only what the game uses, under the names its code plays'),
    view: z.enum(BAKE_VIEWS).optional().describe('side (platformer), topdown (3/4 RPG), isometric (2:1), overhead. Default from the scene: 2D with gravity = side, without = topdown'),
    directions: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8)]).optional().describe('1 (side view: one facing, flipped by the engine), 4 or 8'),
    mirror: z.enum(['auto', 'always', 'never']).optional().describe('Left-facing directions as mirror images of right-facing ones: auto = only when the model is symmetric (a sword hand never swaps sides silently)'),
    turn: z.number().min(-360).max(360).optional().describe('Turn the model before baking, degrees (props: pick the best side)'),
    height: z.number().int().min(8).max(256).optional().describe('Model height in sprite pixels (characters: the style\'s height; 24-48 typical)'),
    pixelsPerUnit: z.number().positive().optional().describe('Sprite pixels per world meter (default: the style / 2D camera / 16)'),
    style: z.string().optional().describe(`"model" (the model's own colors, default), a built-in style (${BUILTIN_STYLES.map((s) => s.name).join(', ')}) or a project *.pixelstyle.json`),
    outline: z.enum(BAKE_OUTLINES).optional().describe('auto (each part in a deep tone of its own color), selective (lighter on the lit side), dark (one color), none'),
    innerLines: z.boolean().optional().describe('Lines where parts overlap (default true)'),
    shading: z.enum(BAKE_SHADING).optional().describe('flat, hard (2 tones), medium (3, default), soft (4)'),
    light: z.union([z.enum(BAKE_LIGHTS), z.tuple([z.number(), z.number(), z.number()])]).optional().describe('Where light comes from on screen (default top-left), or [x right, y up, z toward viewer]'),
    highlights: z.boolean().optional().describe('Bright pixels on edges facing the light (default true)'),
    detail: z.enum(BAKE_DETAIL).optional().describe('How many separate colors survive: low 6, medium 10, high 16 (+ crease lines)'),
    chunky: z.boolean().optional().describe('Bigger head and hands (readability at small sizes)'),
    motion: z.enum(BAKE_MOTION).optional().describe('snappy (fewer drawings held longer), normal, smooth'),
    colors: z.record(z.string(), z.object({ becomes: hex.optional(), ramp: z.array(hex).min(2).max(8).optional(), emissive: z.boolean().optional() }).strict()).optional().describe('Per model color ("#2fa7a0", as the report lists them) or "material:<name>": becomes (another base color), ramp (exact tones, darkest first: line, shadows..., base, highlight), emissive (glows)'),
    thin: z.array(z.string()).optional().describe('Bones/meshes to keep visible however thin (found automatically; add when a blade or strap breaks up)'),
  })
  .strict()

const nullable = z.object(Object.fromEntries(Object.entries(bakeSettingsInput.shape).map(([k, v]) => [k, (v as z.ZodOptional<z.ZodType>).unwrap().nullable().optional()]))).strict()

export const bakeToolSchemas = {
  model_to_pixel_art: {
    model: z.string().min(1).max(500).optional().describe('Project-relative .glb or .gltf, e.g. "assets/models/hero.glb"'),
    name: z.string().min(1).max(300).optional().describe('Recipe path without suffix (default "<model folder>/<model>-<view>")'),
    settings: bakeSettingsInput.optional().describe('Leave out for good defaults; set only what the game needs (view, directions, height, style)'),
    models: z.array(z.object({ model: z.string().min(1).max(500), name: z.string().min(1).max(300).optional(), settings: bakeSettingsInput.optional() }).strict()).min(1).max(40).optional()
      .describe('Several models in one call (props of a set): each {model, name?, settings?}; top-level settings apply to all, their own on top'),
  },
  adjust_pixel_art: {
    recipe: z.string().min(1).max(500).describe('The *.bake.json recipe'),
    settings: nullable.describe('Fields to change; null restores the default'),
  },
  preview_pixel_art: {
    recipe: z.string().min(1).max(500),
    animation: z.string().max(60).optional().describe('Default: walk/run or the first'),
    direction: z.string().max(40).optional().describe('One direction only (default: all as rows)'),
    scale: z.number().int().min(1).max(12).optional().describe('Enlargement (default fits ~1500 px)'),
    stability: z.boolean().optional().describe('Also show the frames without the anti-flicker pass (top) vs as baked (bottom)'),
  },
  touch_up_pixel_art: {
    recipe: z.string().min(1).max(500),
    animation: z.string().min(1).max(60),
    direction: z.string().max(40).optional().describe('Direction name ("" or omitted for one-facing art); not a mirrored one'),
    frame: z.number().int().min(0).max(255).describe('Drawing index within the animation (0-based, as the contact sheet shows them left to right)'),
    pixels: z.array(z.tuple([z.number().int().min(0), z.number().int().min(0), z.string()])).max(4096).optional().describe('[x, y, "#rrggbb"] (or "" to erase), frame coordinates from the top-left'),
    clear: z.boolean().optional().describe('Remove this drawing\'s touch-ups instead'),
  },
}

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

async function bakeCall<M extends EngineRpcMethod>(invoke: EngineInvoker, method: M, params: EngineRpcParams<M>): Promise<{ content: Content[]; isError?: boolean }> {
  try {
    const result = (await invoke(method, params)) as unknown as BakeToolResult
    return { content: [{ type: 'text', text: result.text }, ...result.images.map((i) => ({ type: 'image' as const, data: i.base64, mimeType: i.mimeType }))] }
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }
  }
}

type Item = { model: string; name?: string; settings?: z.infer<typeof bakeSettingsInput> }

/** Several bakes in one call: every report, and each result's real-size picture (one per model). */
export async function bakeMany(invoke: EngineInvoker, items: Item[], shared?: z.infer<typeof bakeSettingsInput>): Promise<{ content: Content[]; isError?: boolean }> {
  const content: Content[] = []
  let failed = 0
  for (const item of items) {
    const settings = shared || item.settings ? { ...shared, ...item.settings } : undefined
    const one = await bakeCall(invoke, 'bake.create', { model: item.model, name: item.name, settings })
    if (one.isError) failed++
    const text = one.content.find((c) => c.type === 'text') as { text: string } | undefined
    content.push({ type: 'text', text: `${one.isError ? 'FAILED ' : ''}${item.model}: ${text?.text ?? ''}` })
    const picture = one.content.find((c) => c.type === 'image')
    if (picture) content.push(picture)
  }
  content.unshift({ type: 'text', text: `Baked ${items.length - failed} of ${items.length} models${failed ? ` (${failed} failed: fix and call again with just those)` : ''}. Place them with place_objects (2D: the .sprite.json paths).` })
  return { content, ...(failed === items.length ? { isError: true } : {}) }
}

export function bakeTools(invoke: EngineInvoker) {
  return [
    compactTool(
      'model_to_pixel_art',
      'Turn 3D models (.glb/.gltf; one, or many with models) into finished pixel-art sprite sheets: every animation, in every direction the view needs, shaded in clean color ramps, outlined, flicker-free, with a normal map. Writes <name>.bake.json (the recipe) and its outputs <name>.png, <name>.normal.png, <name>.sprite.json beside it; when the model, recipe or style changes later, the editor re-bakes by itself. Returns facts (frame size, animations, directions, colors, warnings) and pictures at real size and enlarged; look at them before using the sprite. Good defaults: pass only what the game needs. Settings: engine_reference("bake-settings").',
      bakeToolSchemas.model_to_pixel_art, { loose: { settings: 'Leave out for good defaults; set only what the game needs (view, directions, height, style). With models: applies to all.', models: 'Several models in ONE call (every prop of a set): [{model, name?, settings?}]' }, topic: 'bake-settings' },
      async (p) => {
        if (!p.models) {
          if (!p.model) return { isError: true, content: [{ type: 'text', text: 'Give model (one) or models (several).' }] }
          return bakeCall(invoke, 'bake.create', { model: p.model, name: p.name, settings: p.settings })
        }
        return bakeMany(invoke, [...(p.model ? [{ model: p.model, name: p.name }] : []), ...p.models], p.settings)
      },
    ),
    compactTool(
      'adjust_pixel_art',
      'Change a pixel-art bake recipe (size, view, directions, style, outline, shading, detail, colors, animations and their drawing counts...) and bake again now. Same report and pictures as model_to_pixel_art. Change one or two things at a time and compare. Settings: engine_reference("bake-settings").',
      bakeToolSchemas.adjust_pixel_art, { loose: { settings: 'Fields to change; null restores the default.' }, topic: 'bake-settings' },
      (p) => bakeCall(invoke, 'bake.update', { recipe: p.recipe, settings: p.settings as Record<string, unknown> }),
    ),
    tool(
      'preview_pixel_art',
      'Look closely at one animation of a bake: rows = directions, drawings left to right, real size on top and enlarged below; per direction the flicker repaired, boil and pose fingerprints. stability: true adds the same frames without the anti-flicker pass for comparison.',
      bakeToolSchemas.preview_pixel_art,
      (p) => bakeCall(invoke, 'bake.preview', p),
    ),
    tool(
      'touch_up_pixel_art',
      'Paint pixel corrections on one drawing of a baked animation (a face, a hand, a weapon smear). Kept in the recipe and reapplied on every re-bake while that drawing\'s pose is unchanged (reported as stale otherwise). Returns the drawing before and after, enlarged.',
      bakeToolSchemas.touch_up_pixel_art,
      (p) => bakeCall(invoke, 'bake.touchUp', p),
    ),
  ]
}

export function bakeToolLabels(p: Record<string, unknown>): Record<string, string> {
  const file = (v: unknown) => JSON.stringify(typeof v === 'string' ? v.split('/').pop() : '')
  return {
    model_to_pixel_art: Array.isArray(p.models) ? `Pixel art from ${p.models.length + (p.model ? 1 : 0)} models` : `Pixel art from ${file(p.model)}`,
    adjust_pixel_art: `Adjust pixel art ${file(p.recipe)}`,
    preview_pixel_art: `Look at pixel art ${file(p.recipe)}`,
    touch_up_pixel_art: `Touch up pixel art ${file(p.recipe)}`,
  }
}
