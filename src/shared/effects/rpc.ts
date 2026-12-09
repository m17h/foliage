/**
 * Engine RPC for effects: the AI's `view_effect` tool. An effect cannot be
 * judged from one frame, so this renders a contact sheet (several moments,
 * on a neutral and a dark background, more of them just after bursts, and a
 * cell at the effect's size in the game) plus facts (particles alive, how
 * high and wide it reaches, problems in the file). It is drawn by the same
 * stage as the person's effect workbench: bloom as in the game, the scene's
 * pixels per meter, and `motion` moves the effect so trails show. With `set`
 * it first changes the effect file, merged (shared/effects/edit.ts `mergeEffect`).
 */
import { z } from 'zod'
import type { EngineCapture } from '../engine-rpc'
import { MAX_VARIANTS } from './takes'

export const effectRpcSchemas = {
  'effect.view': z.strictObject({
    effect: z.string().min(1).max(500).optional().describe('builtin:<id> or a project .effect.json path'),
    entity: z.string().min(1).optional().describe('Or an object with an effect component'),
    times: z.array(z.number().min(0).max(60)).min(1).max(8).optional().describe('Seconds to show'),
    pixel: z.boolean().optional().describe('The 2D pixel-art version'),
    motion: z
      .strictObject({
        path: z.enum(['line', 'circle', 'swing']),
        speed: z.number().min(0.1).max(60).default(4).describe('m/s'),
      })
      .optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    size: z.number().min(0.05).max(50).optional(),
    copyTo: z.string().min(1).max(300).optional().describe('First copy it to this new project .effect.json'),
    use: z.string().regex(/^[A-Za-z_$][\w$]*\.[A-Za-z_$][\w$]*$/).optional().describe('With copyTo and entity: the behavior setting to repoint, "Health.hurtEffect"'),
    set: z.record(z.string(), z.unknown()).optional().describe('Merged into the file first'),
    force: z.boolean().optional(),
    check: z.boolean().optional().describe('Findings with fixes'),
    source: z.boolean().optional().describe('Its JSON too'),
    variants: z.array(z.record(z.string(), z.unknown())).min(1).max(MAX_VARIANTS).optional().describe('Takes: set patches, not written'),
  }),
}

export interface EffectRpcMethods {
  'effect.view': { params: z.infer<(typeof effectRpcSchemas)['effect.view']>; result: { summary: string; sheet: EngineCapture } }
}
