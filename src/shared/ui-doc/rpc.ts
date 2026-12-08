/**
 * Engine RPC for UI documents (Claude's `ui_screen` tool). Runs in the live
 * editor: makes a document from a template or a built-in screen, changes it
 * field by field (keeping what the user set by hand), and draws it with sample
 * values for a picture with the nodes' boxes and what looks wrong.
 */
import { z } from 'zod'
import { OWN_SCREENS } from './own'
import { UI_TEMPLATES } from './templates'

export const UI_SCREEN_FROM = [...OWN_SCREENS, ...UI_TEMPLATES] as const

export const uiRpcSchemas = {
  'ui.screen': z.strictObject({
    file: z.string().min(1).max(300).describe('The UI document, "ui/<name>.ui.json"'),
    from: z
      .enum(UI_SCREEN_FROM)
      .optional()
      .describe('Start it: a built-in screen equal to what the game shows (title, pause, win, lose, hud: GameRules/Hud then use this file) or a template (menu, shop, hud-panel, settings, dialog). An existing file needs force'),
    set: z
      .array(z.record(z.string(), z.unknown()))
      .max(80)
      .optional()
      .describe('Changes merged in order: {node: id, ...fields} ("@doc" for the document); a new id with type (and parent, index) adds a node; remove: true; null clears a field. Fields: engine_reference("ui")'),
    force: z.boolean().optional().describe('Also change what the user set by hand (only when they asked for exactly that)'),
    view: z.boolean().optional().describe('A picture with sample values and node boxes, and lint (text that overflows, nodes off screen, low contrast)'),
  }),
}

export interface UiRpcMethods {
  'ui.screen': {
    params: z.infer<(typeof uiRpcSchemas)['ui.screen']>
    result: { summary: string; image?: { base64: string; mimeType: 'image/png' } }
  }
}
