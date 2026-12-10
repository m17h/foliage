/**
 * Two general tools that reach the whole editor: `editor_command` runs any
 * command a person finds with Find (Mod+K), by id, so every present and
 * future command works without a tool of its own; `capture_editor` pictures
 * any part of the interface (a screen, a panel, a dialog, an inspector
 * section) so the agent can see what the user sees.
 */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { EDITOR_AREAS, type EditorRpcMethods, type EditorStateSummary } from '../../shared/editor-rpc'
import type { EngineCapture } from '../../shared/engine-rpc'
import type { EngineInvoker } from './types'

const text = (value: string) => ({ content: [{ type: 'text' as const, text: value }] })
const failure = (error: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] })
const state = (s: EditorStateSummary) => `screen ${s.screen}; play ${s.playing}; selection [${s.selection.join(', ')}]; undo ${s.undo ? JSON.stringify(s.undo) : 'none'}`

export function editorTools(invoke: EngineInvoker) {
  return [
    tool(
      'editor_command',
      'Run any editor command by id: the list people search with Find (Ctrl+K): menus, Add (add:<item>, add:<object file>), adding a part to the selection (component:<key>), world tools (align, repeat, group, hide, lock, drop to ground...), screens and panels, play pause/step, undo/redo (your own last step only), file.open {path} (opens Pixel Studio, the character editor, a board...), edit.duplicateUnique {id, name} (a separate variant with its own files). Acts on the selection (select_entities first). No id: what can run now (find: words). Dialogs answer with what to use instead.',
      {
        id: z.string().min(1).max(600).optional(),
        args: z.record(z.string(), z.unknown()).optional().describe('For commands that list args'),
        find: z.string().max(200).optional(),
      },
      async ({ id, args, find }) => {
        try {
          if (!id) {
            const r = (await invoke('editor.commands', { find })) as EditorRpcMethods['editor.commands']['result']
            const lines = r.commands.map((c) => `${c.id}: ${c.label}${c.shortcut ? ` [${c.shortcut}]` : ''}${c.args ? ` args ${c.args}` : ''}`)
            return text(`${state(r)}\n${lines.join('\n')}${r.more ? `\n…${r.more} more (narrow with find)` : ''}`)
          }
          const r = (await invoke('editor.run', { id, args })) as EditorRpcMethods['editor.run']['result']
          const made = r.made ? [...r.made.objects.map((o) => `object ${o.id} ${JSON.stringify(o.name)}`), ...(r.made.files.length ? [`files ${r.made.files.join(', ')}`] : [])] : []
          return text(`Ran ${r.ran}. ${state(r)}${made.length ? `\nMade: ${made.join('; ')}` : ''}${r.said?.length ? `\nShown: ${r.said.join(' | ')}` : ''}`)
        } catch (error) {
          return failure(error)
        }
      },
      { annotations: { openWorldHint: false } },
    ),
    tool(
      'capture_editor',
      'Picture of the editor interface as the user sees it: the window, the screen in front (Plan, Controls, Pixel Studio, character editor...), a panel or an open dialog or menu; find: a heading or label to picture just that part (an inspector section like "Shape"). Use it to see what the user sees and to check interface work.',
      {
        area: z.enum(EDITOR_AREAS).optional(),
        find: z.string().min(1).max(200).optional(),
        maxSize: z.number().int().min(16).max(4096).optional(),
      },
      async (p) => {
        try {
          const shot = (await invoke('editor.capture', p)) as EngineCapture
          return { content: [{ type: 'image' as const, data: shot.base64, mimeType: shot.mimeType }] }
        } catch (error) {
          return failure(error)
        }
      },
      { annotations: { readOnlyHint: true } },
    ),
  ]
}

export function editorToolLabels(p: Record<string, unknown>): Record<string, string> {
  return {
    editor_command: p.id ? `Run ${String(p.id).slice(0, 80)}` : 'List editor commands',
    capture_editor: `Look at ${typeof p.find === 'string' ? JSON.stringify(p.find) : typeof p.area === 'string' ? `the ${p.area}` : 'the editor'}`,
  }
}
