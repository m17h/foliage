/**
 * The agent's `sliders` tool: the Tuning panel. Make, change, move and remove
 * the project's sliders, switches, choices, colors and buttons in the live
 * editor (one undo step per call), press buttons in the running game, write
 * screen filters (compiled first), and read them with what every target
 * drives now. Fields and examples: engine_reference("sliders") and
 * ("filters"). The files (sliders.json, filters/*.filter.json) can be written
 * directly too; the tool adds checking every address and compiling.
 */
import { slidersRpcSchemas, type SlidersRpcMethods } from '../../shared/sliders/rpc'
import { compactTool } from './compact-tools'
import type { EngineInvoker } from './types'

export function sliderTools(invoke: EngineInvoker) {
  return [
    compactTool(
      'sliders',
      'The Tuning panel: the user\'s own sliders, switches, choices, colors and buttons that tune the game live, in the editor and while playing (fields, examples: engine_reference("sliders")). make: add or replace by id; values: move them like the user, {id: value}; remove: ids (putBack: what they drove goes back); press: buttons, in the running game; filters/removeFilters: screen filters (GLSL: engine_reference("filters")). Returns each control with what every target drives now, or why it matches nothing. No input: list. Locked targets refuse.',
      slidersRpcSchemas['sliders.edit'].shape,
      { loose: { make: 'Sliders {id, label, min, max, targets: [{on, field, map}]...}', filters: 'Filters {id, label, fragment, uniforms}' }, topic: 'sliders' },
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
  const pressed = Array.isArray(p.press) ? p.press.map(String) : []
  const filters = Array.isArray(p.filters) ? p.filters.map((f) => (f && typeof f === 'object' ? String((f as { label?: unknown }).label ?? (f as { id?: unknown }).id ?? '') : '')).filter(Boolean) : []
  const parts = [made.length ? `make ${made.join(', ')}` : '', moved.length ? `move ${moved.join(', ')}` : '', removed.length ? `remove ${removed.join(', ')}` : '', pressed.length ? `press ${pressed.join(', ')}` : '', filters.length ? `filter ${filters.join(', ')}` : ''].filter(Boolean)
  return { sliders: parts.length ? `Tuning · ${parts.join('; ')}` : 'Read the Tuning panel' }
}
