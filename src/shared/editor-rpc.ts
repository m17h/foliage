/**
 * Engine RPC for the editor itself (the agent's `editor_command` and
 * `capture_editor` tools): run any command a person finds with Find (Mod+K)
 * by its id, list what can run right now, and picture any part of the
 * interface. Commands are the same registry people use
 * (`renderer/src/shell/commands.ts`, the Add menu, the inspector's Add), so
 * every present and future command is reachable without a new tool.
 */
import { z } from 'zod'
import type { EngineCapture } from './engine-rpc'

/** Parts of the interface `capture_editor` can picture by name. */
export const EDITOR_AREAS = ['window', 'screen', 'viewport', 'objects', 'inspector', 'assets', 'ai', 'sliders', 'layers', 'dialog'] as const
export type EditorArea = (typeof EDITOR_AREAS)[number]

export const editorRpcSchemas = {
  'editor.commands': z.strictObject({ find: z.string().max(200).optional() }),
  'editor.run': z.strictObject({ id: z.string().min(1).max(600), args: z.record(z.string(), z.unknown()).optional() }),
  'editor.region': z.strictObject({ area: z.enum(EDITOR_AREAS).optional(), find: z.string().min(1).max(200).optional() }),
}

export interface EditorCommandRow {
  id: string
  label: string
  /** Where a person finds it ("Edit menu", "Add menu"...). */
  where: string
  shortcut?: string
  /** Takes arguments: what they are. */
  args?: string
}

/** What a command made (the duplicates): the new objects, the project files made for them. */
export interface EditorMade {
  objects: { id: string; name: string }[]
  files: string[]
}

/** What the editor shows right now (every editor answer carries it). */
export interface EditorStateSummary {
  screen: string
  playing: string
  selection: string[]
  /** Label of the step Undo would take back. */
  undo: string | null
}

export interface EditorRpcMethods {
  /** Commands that can run now (filtered by words in `find`), with the editor's state. */
  'editor.commands': {
    params: { find?: string }
    result: EditorStateSummary & { commands: EditorCommandRow[]; more: number }
  }
  /** Runs one command by id, as choosing it in Find does. */
  'editor.run': {
    params: { id: string; args?: Record<string, unknown> }
    /** `said`: notifications the command showed (what a person would read). */
    result: EditorStateSummary & { ran: string; said?: string[]; made?: EditorMade }
  }
  /** Where a part of the interface is (CSS pixels of the editor page), scrolled into view. */
  'editor.region': {
    params: { area?: EditorArea; find?: string }
    result: { x: number; y: number; width: number; height: number; label: string }
  }
  /** Picture of a part of the interface. Runs in the main process. */
  'editor.capture': {
    params: { area?: EditorArea; find?: string; maxSize?: number }
    result: EngineCapture
  }
}
