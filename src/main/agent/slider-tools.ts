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
import { BEHAVIOR_NOT_KNOWN_YET } from '../../shared/sliders/apply'
import type { EngineInvoker } from './types'
import type { EngineCapture } from '../../shared/engine-rpc'

export function sliderTools(invoke: EngineInvoker) {
  return [
    compactTool(
      'sliders',
      'The Tuning panel: the user\'s own sliders, switches, choices, colors and buttons that tune the game live, in the editor and while playing (fields, examples: engine_reference("sliders")). make: add or replace by id; values: move them like the user, {id: value}; remove: ids (putBack: what they drove goes back); press: buttons, in the running game; filters/removeFilters: screen filters (GLSL: engine_reference("filters")). Returns each control with what every target drives now, or why it matches nothing. No input: list. Locked targets refuse. The panel files each control by its targets: Game (every scene, filters, code-only) or Here (one object or scene).',
      slidersRpcSchemas['sliders.edit'].shape,
      { loose: { make: 'Sliders {id, label, min, max, targets: [{on, field, map}]...}', filters: 'Filters {id, label, fragment, uniforms}' }, topic: 'sliders', topics: { filters: 'filters', removeFilters: 'filters' } },
      async (p) => {
        try {
          const r = await editBuildingFirst(invoke, p)
          const content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[] = [{ type: 'text', text: r.summary }]
          // Buttons whose handlers ran: a picture of the game a moment later shows what they did.
          if (r.pressed?.length) content.push(...(await pictureAfterPress(invoke)))
          return { content }
        } catch (error) {
          return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
        }
      },
    ),
  ]
}

/**
 * sliders.edit; when a behavior's settings are not known yet (its code was just written and the
 * build has not come round), the code is built now and the call tried once more.
 */
export async function editBuildingFirst(invoke: EngineInvoker, p: SlidersRpcMethods['sliders.edit']['params']): Promise<SlidersRpcMethods['sliders.edit']['result']> {
  try {
    return (await invoke('sliders.edit', p)) as SlidersRpcMethods['sliders.edit']['result']
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes(BEHAVIOR_NOT_KNOWN_YET)) throw error
    await invoke('game.check', {}).catch(() => undefined)
    return (await invoke('sliders.edit', p)) as SlidersRpcMethods['sliders.edit']['result']
  }
}

async function pictureAfterPress(invoke: EngineInvoker): Promise<({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]> {
  await new Promise((resolve) => setTimeout(resolve, 150))
  try {
    const shot = (await invoke('game.capture', { maxSize: 960 })) as EngineCapture
    return [{ type: 'text', text: 'The game after the press:' }, { type: 'image', data: shot.base64, mimeType: shot.mimeType }]
  } catch (error) {
    return [{ type: 'text', text: `No picture of the game after the press (${error instanceof Error ? error.message : String(error)}); play_game({capture: true}) takes one.` }]
  }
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
