/**
 * The agent's `sliders` tool: make, change, move and remove the project's
 * sliders in the live editor (one undo step per call), and read them with
 * what every target drives now. Fields and examples:
 * engine_reference("sliders"). The file (sliders.json) can be written
 * directly too; the tool adds checking every address against the scene.
 */
import { slidersRpcSchemas, type SlidersRpcMethods } from '../../shared/sliders/rpc'
import { compactTool } from './compact-tools'
import type { EngineInvoker } from './types'

export function sliderTools(invoke: EngineInvoker) {
  return [
    compactTool(
      'sliders',
      'The project\'s sliders: controls the user drags to tune the game, in the editor and while playing (fields, targets, examples: engine_reference("sliders")). make: add or replace by id; values: move them like the user, {id: value}; remove: ids (putBack: what they drove goes back). Returns each slider with what every target drives now, or why it matches nothing. No input: list. Locked targets refuse.',
      slidersRpcSchemas['sliders.edit'].shape,
      { loose: { make: 'Sliders {id, label, min, max, targets: [{on, field, map}]...}' }, topic: 'sliders' },
      async (p) => {
        try {
          const r = (await invoke('sliders.edit', p)) as SlidersRpcMethods['sliders.edit']['result']
          return { content: [{ type: 'text' as const, text: r.summary }] }
        } catch (error) {
          return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
        }
      },
    ),
  ]
}

export function sliderToolLabels(p: Record<string, unknown>): Record<string, string> {
  const made = Array.isArray(p.make) ? p.make.map((s) => (s && typeof s === 'object' ? String((s as { label?: unknown }).label ?? (s as { id?: unknown }).id ?? '') : '')).filter(Boolean) : []
  const moved = p.values && typeof p.values === 'object' ? Object.keys(p.values) : []
  const removed = Array.isArray(p.remove) ? p.remove.map(String) : []
  const parts = [made.length ? `make ${made.join(', ')}` : '', moved.length ? `move ${moved.join(', ')}` : '', removed.length ? `remove ${removed.join(', ')}` : ''].filter(Boolean)
  return { sliders: parts.length ? `Sliders · ${parts.join('; ')}` : 'Read the sliders' }
}
