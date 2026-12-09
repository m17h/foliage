/**
 * The AI's one effect tool: see an effect move. Effects are made by writing
 * `*.effect.json` files and `effect` components (engine_reference("effects"));
 * this renders a contact sheet over time so the AI can judge motion, which
 * one frame cannot show. `set` changes the file first, merged with what is
 * there (values the user tuned by hand in the Particles section stay).
 */
import { effectRpcSchemas, type EffectRpcMethods } from '../../shared/effects/rpc'
import { compactTool } from './compact-tools'
import type { EngineInvoker } from './types'

export function effectTools(invoke: EngineInvoker) {
  return [
    compactTool(
      'view_effect',
      'See a particle effect move: a contact sheet of moments over time on a neutral and a dark background, with particle counts and reach. Pass a builtin:<id>, an .effect.json path or an object id. set changes the file first, merged (the quick way to tune an effect; keeps values the user set by hand). Shows its own particle pictures (render.picture) as drawn, re-read each call; pixel: true shows the 2D pixel-art version. Reports numbers (peak particles vs the project budget, lingering, colors off the palette, sub-pixel particles) and the project effect style; check: true lists findings, each with a fix (a set patch). Check every effect you write; format: engine_reference("effects").',
      effectRpcSchemas['effect.view'].shape,
      {},
      async (p) => {
        try {
          const r = (await invoke('effect.view', p)) as EffectRpcMethods['effect.view']['result']
          return { content: [{ type: 'text' as const, text: r.summary }, { type: 'image' as const, data: r.sheet.base64, mimeType: r.sheet.mimeType }] }
        } catch (error) {
          return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
        }
      },
    ),
  ]
}

export function effectToolLabels(p: Record<string, unknown>): Record<string, string> {
  return { view_effect: `${p.set ? 'Change' : p.check ? 'Check' : 'View'} effect ${JSON.stringify(typeof p.effect === 'string' ? p.effect : typeof p.entity === 'string' ? p.entity : '')}` }
}
