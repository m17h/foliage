/**
 * The agent's `ui_screen` tool: menus, HUD panels and screens as UI
 * documents (`ui/<name>.ui.json`) the user can change by hand. Start one
 * from a template or from a built-in screen ("make it my own"), change it
 * field by field without losing what the user set by hand, and see it with
 * sample values and lint. The format: engine_reference("ui"); the file can
 * be written directly too (the file check keeps hand-set values).
 */
import { uiRpcSchemas, type UiRpcMethods } from '../../shared/ui-doc/rpc'
import { compactTool } from './compact-tools'
import type { EngineInvoker } from './types'

export function uiTools(invoke: EngineInvoker) {
  return [
    compactTool(
      'ui_screen',
      'Menus, HUD panels and screens as UI documents (ui/<name>.ui.json) the user moves, sizes and restyles by hand; fields, paths, actions: engine_reference("ui"). from: start it (a template, or a built-in GameRules/Hud screen to make your own); set: change nodes, keeping what the user set by hand; view: a picture with sample values, node boxes and lint. Returns its outline.',
      uiRpcSchemas['ui.screen'].shape,
      { loose: { set: 'Changes [{node, ...fields}]' }, topic: 'ui' },
      async (p) => {
        try {
          const r = (await invoke('ui.screen', p)) as UiRpcMethods['ui.screen']['result']
          return { content: [{ type: 'text' as const, text: r.summary }, ...(r.image ? [{ type: 'image' as const, data: r.image.base64, mimeType: r.image.mimeType }] : [])] }
        } catch (error) {
          return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
        }
      },
    ),
  ]
}

export function uiToolLabels(p: Record<string, unknown>): Record<string, string> {
  const file = typeof p.file === 'string' ? p.file : ''
  const what = p.from ? `make ${file} from ${String(p.from)}` : Array.isArray(p.set) && p.set.length ? `change ${file}` : `read ${file}`
  return { ui_screen: `Screen · ${what}${p.view ? ' and look at it' : ''}` }
}
