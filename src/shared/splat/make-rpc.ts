/**
 * Engine RPC for making and looking at splats (the AI's `make_splat` from the
 * project's own content and `view_splat`; the same code as the editor's
 * "Turn into a splat…"). Training from photos and worlds from a prompt run in
 * the main process (src/main/splat) and place their results with these too.
 */
import { z } from 'zod'
import type { EngineCapture } from '../engine-rpc'

const vec3 = z.tuple([z.number(), z.number(), z.number()])

export const SPLAT_VIEW_NAMES = ['front', 'back', 'left', 'right', 'top', 'corner'] as const

export const splatMakeRpcSchemas = {
  'splat.make': z.strictObject({
    objects: z.array(z.string().min(1)).max(500).optional().describe('Object ids (with children); omitted = the whole scene'),
    quality: z.enum(['quick', 'good', 'best']).optional(),
    name: z.string().min(1).max(80).optional(),
    replace: z.boolean().optional().describe('Turn the originals off (default true)'),
    collider: z.boolean().optional(),
    measure: z.boolean().optional().describe('Verification: compare with the source from 8 new views'),
    cameras: z.array(z.strictObject({ from: vec3, at: vec3, fov: z.number().min(10).max(120).optional() })).max(400).optional().describe('Cameras instead of the planned ones (filmed from inside, a close orbit)'),
    keepDirect: z.boolean().optional(),
    train: z.boolean().optional().describe('Good/Best: train with Brush from the direct result (default true when Brush is there)'),
  }),
  'splat.view': z.strictObject({
    entity: z.string().min(1).optional(),
    file: z.string().min(1).max(500).optional(),
    views: z.array(z.union([z.enum(SPLAT_VIEW_NAMES), z.strictObject({ from: vec3, at: vec3.optional() })])).min(1).max(6).optional(),
    size: z.number().int().min(128).max(1024).optional(),
  }),
  /** Frames of a video in the project, taken with Chromium's own decoder: evenly spaced, the sharpest of each short stretch (JPEG, base64). */
  'splat.frames': z.strictObject({ file: z.string().min(1).max(500), count: z.number().int().min(8).max(400) }),
  /** Places a splat file (training or a world generator made it) as a new object. */
  'splat.place': z.strictObject({
    file: z.string().min(1).max(500),
    name: z.string().min(1).max(80).optional(),
    position: vec3.optional(),
    up: z.enum(['y', '-y', 'z', '-z', 'x', '-x']).optional(),
    scale: z.number().positive().max(10000).optional(),
    followMood: z.boolean().optional(),
    select: z.boolean().optional(),
  }),
}

export interface SplatMakeResult {
  file: string
  collider: string | null
  entity: string | null
  count: number
  /** Brush trained it from the direct result (Good / Best with Brush). */
  trained: boolean
  trainSeconds: number | null
  /** With measure: image difference against the source from 8 new viewpoints. */
  check?: { mae: number; psnr: number; perView: { mae: number; psnr: number }[]; sheet: string }
  spacing: number
  views: number
  bytes: number
  seconds: number
  size: [number, number, number]
  turnedOff: string[]
}

export interface SplatMakeRpcMethods {
  'splat.make': { params: z.infer<(typeof splatMakeRpcSchemas)['splat.make']>; result: SplatMakeResult }
  'splat.view': { params: z.infer<(typeof splatMakeRpcSchemas)['splat.view']>; result: { summary: string; sheet: EngineCapture } }
  'splat.frames': { params: z.infer<(typeof splatMakeRpcSchemas)['splat.frames']>; result: { frames: string[]; width: number; height: number; seconds: number } }
  'splat.place': { params: z.infer<(typeof splatMakeRpcSchemas)['splat.place']>; result: { entity: string; file: string } }
}
