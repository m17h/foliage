/** Strict schemas for the craft RPC methods (shared by the renderer handlers and the agent tools). */
import { z } from 'zod'
import { EFFECT_KINDS } from './fx'
import { ColorRefSchema } from './ops-schema'
import type { PixelCraftRpcMethods } from './rpc'

const docRef = z.string().min(1).max(400)
const rect = z.strictObject({ x: z.number().int(), y: z.number().int(), w: z.number().int().positive(), h: z.number().int().positive() })
const vec = z.tuple([z.number(), z.number()])
const ease = z.enum(['linear', 'in', 'out', 'inOut', 'anticipate', 'overshoot', 'snap', 'hold'])
const key = z.strictObject({ frame: z.number().int().min(0).max(64), dx: z.number().min(-512).max(512).optional(), dy: z.number().min(-512).max(512).optional(), angle: z.number().min(-720).max(720).optional(), scale: z.tuple([z.number().min(0.1).max(4), z.number().min(0.1).max(4)]).optional(), ease: ease.optional() })
const tileSourceSchema = z.union([
  z.strictObject({ texture: z.enum(['grass', 'dirt', 'stone', 'sand', 'water', 'bricks', 'planks']), ramp: z.string().min(1).max(60), seed: z.number().int().optional() }),
  z.strictObject({ doc: docRef.optional(), layer: z.string().min(1).max(80).optional(), frame: z.number().int().min(0).optional(), rect: rect.optional() }),
])

export const pixelCraftSchemas = {
  'pixel.check': z.strictObject({ doc: docRef, frames: z.array(z.number().int().min(0)).max(256).optional(), layers: z.array(z.string().min(1).max(80)).max(64).optional(), fix: z.boolean().optional(), tile: z.boolean().optional() }),
  'pixel.animate': z.strictObject({
    doc: docRef,
    from: z.number().int().min(0).optional(),
    frames: z.number().int().min(1).max(64),
    at: z.number().int().min(0).optional(),
    duration: z.union([z.number().int().min(10).max(60000), z.array(z.number().int().min(10).max(60000)).max(64)]).optional(),
    name: z.string().min(1).max(60).optional(),
    loop: z.boolean().optional(),
    wrap: z.boolean().optional(),
    tracks: z.array(z.strictObject({ layer: z.string().min(1).max(80), pivot: vec.optional(), parent: z.string().min(1).max(80).optional(), keys: z.array(key).min(1).max(64), smear: z.number().min(1).max(64).optional(), subpixel: z.boolean().optional() })).min(1).max(32),
    split: z.array(z.strictObject({ name: z.string().min(1).max(60), from: z.string().min(1).max(80).optional(), colors: z.array(ColorRefSchema).max(64).optional(), rect: rect.optional(), pivot: vec.optional() })).max(16).optional(),
    preview: z.boolean().optional(),
  }),
  'pixel.generate': z.strictObject({
    kind: z.enum(['autotile', 'effect', 'texture', 'iso-ground', 'directions']),
    path: docRef.optional(),
    doc: docRef.optional(),
    palette: z.string().min(1).max(400).optional(),
    style: z.string().min(1).max(400).optional(),
    rule: z.enum(['corner16', 'blob47']).optional(),
    view: z.enum(['topdown', 'side']).optional(),
    tile: z.number().int().min(4).max(128).optional(),
    fill: tileSourceSchema.optional(),
    base: tileSourceSchema.nullable().optional(),
    lip: tileSourceSchema.nullable().optional(),
    variants: z.number().int().min(0).max(8).optional(),
    seed: z.number().int().optional(),
    map: z.array(z.array(z.number().int().min(0).max(1)).max(64)).max(64).optional(),
    effect: z.enum(EFFECT_KINDS).optional(),
    size: z.number().int().min(8).max(128).optional(),
    texture: z.enum(['grass', 'dirt', 'stone', 'sand', 'water', 'bricks', 'planks']).optional(),
    ramp: z.string().min(1).max(60).optional(),
    depth: z.number().int().min(0).max(64).optional(),
    animation: z.string().min(1).max(60).optional(),
    from: z.number().int().min(0).optional(),
    to: z.number().int().min(0).optional(),
    set: z.enum(['4', '8', 'iso4']).optional(),
    symmetric: z.boolean().optional(),
  }),
  'pixel.parts': z.strictObject({ doc: docRef, frame: z.number().int().min(0).optional(), folder: z.string().min(1).max(300).optional(), untagged: z.enum(['skip', 'body']).optional().describe('When some layers are tagged part:<name>: visible untagged layers are left out (skip, default) or merged into one "body" part (body)') }),
} satisfies Record<keyof PixelCraftRpcMethods, z.ZodType>

