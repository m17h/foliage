/**
 * Engine RPC for effects: the AI's `view_effect` tool. An effect cannot be
 * judged from one frame, so this renders a contact sheet (several moments,
 * on a neutral and a dark background) plus facts (particles alive, how high
 * and wide it reaches, problems in the file). With `set` it first changes
 * the effect file, merged (shared/effects/edit.ts `mergeEffect`).
 */
import { z } from 'zod'
import type { EngineCapture } from '../engine-rpc'

export const effectRpcSchemas = {
  'effect.view': z.strictObject({
    effect: z.string().min(1).max(500).optional().describe('builtin:<id> or a project .effect.json path'),
    entity: z.string().min(1).optional().describe('Or an object with an effect component (its settings apply)'),
    times: z.array(z.number().min(0).max(60)).min(1).max(8).optional().describe('Seconds to show (default: across one cycle)'),
    pixel: z.boolean().optional().describe('The 2D pixel-art version'),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    size: z.number().min(0.05).max(50).optional(),
    set: z.record(z.string(), z.unknown()).optional().describe('Change the effect file first: fields merge (emitters by name, null removes); values the user set by hand stay unless force'),
    force: z.boolean().optional(),
    check: z.boolean().optional().describe('Findings with fixes (budget, lingering, colors off the palette, sub-pixel particles, the project style) instead of the numbers line'),
  }),
}

export interface EffectRpcMethods {
  'effect.view': { params: z.infer<(typeof effectRpcSchemas)['effect.view']>; result: { summary: string; sheet: EngineCapture } }
}
