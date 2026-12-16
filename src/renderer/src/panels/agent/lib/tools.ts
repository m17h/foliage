/**
 * Interprets tool calls for display. Tool inputs come straight from the
 * provider, so every accessor here is defensive about shapes.
 */
import {
  Bot,
  Box,
  Camera,
  FilePen,
  FileText,
  Globe,
  ListChecks,
  MousePointer2,
  Palette,
  Search,
  SquareTerminal,
  Sun,
  Trash2,
  Wrench,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { AgentToolKind } from '@shared/agent'
import { connectionForTool } from '@shared/connections'
import type { ChatItem } from '@/store/agent'
import { diffLines } from './diff'
import type { DiffResult } from './diff'

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>

type Rec = Record<string, unknown>

export function asRecord(value: unknown): Rec | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : null
}

export function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

const KIND_ICONS: Record<AgentToolKind, LucideIcon> = {
  read: FileText,
  edit: FilePen,
  command: SquareTerminal,
  search: Search,
  web: Globe,
  engine: Box,
  task: Bot,
  other: Wrench,
}

/** Engine tool name without the MCP prefix, e.g. "create_entity". */
export function engineAction(name: string): string {
  const index = name.lastIndexOf('__')
  return index >= 0 ? name.slice(index + 2) : name
}

export function toolIcon(item: ToolItem): LucideIcon {
  if (item.toolKind === 'engine') {
    const action = engineAction(item.name)
    if (action === 'capture_viewport') return Camera
    if (action === 'delete_entities') return Trash2
    if (action === 'set_environment') return Sun
    if (action === 'select_entities') return MousePointer2
  }
  if (item.name === 'TodoWrite') return ListChecks
  if (connectionForTool(item.name) || item.name.endsWith('__import_pixellab_art')) return Palette
  return KIND_ICONS[item.toolKind] ?? Wrench
}

/** How the target part of a title should be typeset. */
export type TitleTarget = 'path' | 'code' | 'text'

export interface TitleParts {
  verb: string
  target: string
  targetStyle: TitleTarget
}

/** Splits "Edit scenes/main.scene.json" into a verb and a typeset target. */
export function splitTitle(item: ToolItem): TitleParts {
  const title = item.title.trim() || item.name
  const space = title.indexOf(' ')
  if (space < 0) return { verb: title, target: '', targetStyle: 'text' }
  const verb = title.slice(0, space)
  const target = title.slice(space + 1).trim()
  if (item.toolKind === 'read' || item.toolKind === 'edit') {
    return { verb, target, targetStyle: /[\\/.]/.test(target) ? 'path' : 'text' }
  }
  if (item.toolKind === 'command') return { verb, target, targetStyle: 'code' }
  if (item.toolKind === 'search' && !/^the web\b/i.test(target)) return { verb, target, targetStyle: 'code' }
  // Prose titles ("Create entity "Tree"") read best as one phrase.
  return { verb: title, target: '', targetStyle: 'text' }
}

/** Splits a path so the directory can truncate while the file name stays visible. */
export function splitPath(path: string): { dir: string; base: string } {
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (index < 0) return { dir: '', base: path }
  return { dir: path.slice(0, index + 1), base: path.slice(index + 1) }
}

/** The sub-agents a call starts, when it starts them by name (Codex: several in one call). */
export function subAgentTasks(input: unknown): { title: string; task: string }[] {
  const agents = asRecord(input)?.agents
  if (!Array.isArray(agents)) return []
  return agents.flatMap((a) => {
    const title = str(asRecord(a)?.title)
    return title ? [{ title, task: str(asRecord(a)?.task) ?? '' }] : []
  })
}

/** The npm packages a call adds and removes; null for any other call. */
export function packageChange(item: ToolItem): { add: string[]; remove: string[] } | null {
  if (item.name !== 'mcp__engine__install_packages') return null
  const input = asRecord(item.input)
  const names = (value: unknown) => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
  return { add: names(input?.packages), remove: names(input?.remove) }
}

// --- edits -----------------------------------------------------------------

export interface EditPreview {
  path: string | null
  /** True when the whole file is being written. */
  isWrite: boolean
  diff: DiffResult
}

const editCache = new WeakMap<object, EditPreview | null>()

/** Diff for Edit / MultiEdit / Write inputs, or null when the input has no text to compare. */
export function editPreview(item: ToolItem): EditPreview | null {
  const input = asRecord(item.input)
  if (!input) return null
  const cached = editCache.get(input)
  if (cached !== undefined) return cached

  const path = str(input.file_path) ?? str(input.path) ?? str(input.notebook_path)
  let result: EditPreview | null = null
  const content = str(input.content)
  const oldString = str(input.old_string)
  const newString = str(input.new_string)
  if (content !== null && oldString === null) {
    result = { path, isWrite: true, diff: diffLines('', content) }
  } else if (oldString !== null || newString !== null) {
    result = { path, isWrite: false, diff: diffLines(oldString ?? '', newString ?? '') }
  } else if (Array.isArray(input.edits)) {
    // MultiEdit: concatenate each hunk.
    const lines: DiffResult['lines'] = []
    let added = 0
    let removed = 0
    input.edits.forEach((edit, index) => {
      const e = asRecord(edit)
      if (!e) return
      const d = diffLines(str(e.old_string) ?? '', str(e.new_string) ?? '')
      if (index > 0 && lines.length) lines.push({ type: 'same', text: '⋯' })
      lines.push(...d.lines)
      added += d.added
      removed += d.removed
    })
    if (lines.length) result = { path, isWrite: false, diff: { lines, added, removed } }
  }
  editCache.set(input, result)
  return result
}

// --- commands --------------------------------------------------------------

export function commandOf(item: ToolItem): { command: string | null; description: string | null } {
  const input = asRecord(item.input)
  return {
    command: str(input?.command) ?? str(input?.cmd),
    description: str(input?.description),
  }
}

// --- todos -----------------------------------------------------------------

export interface Todo {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
}

export function todosOf(item: ToolItem): Todo[] | null {
  const input = asRecord(item.input)
  if (!input || !Array.isArray(input.todos)) return null
  return input.todos.flatMap((todo): Todo[] => {
    const t = asRecord(todo)
    const content = str(t?.content) ?? str(t?.activeForm)
    if (!content) return []
    const status = t?.status === 'completed' || t?.status === 'in_progress' ? t.status : 'pending'
    return [{ content, status }]
  })
}

// --- generic key/value summary ---------------------------------------------

export interface KeyValue {
  key: string
  value: string
  mono: boolean
}

function humanKey(key: string): string {
  const spaced = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function formatValue(value: unknown): { text: string; mono: boolean } {
  if (typeof value === 'string') return { text: value, mono: false }
  if (typeof value === 'number' || typeof value === 'boolean') return { text: String(value), mono: true }
  if (value === null || value === undefined) return { text: '—', mono: false }
  if (Array.isArray(value) && value.every((v) => typeof v === 'number')) {
    return { text: value.map((v) => (Number.isInteger(v) ? v : Number(v.toFixed(3)))).join(', '), mono: true }
  }
  if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
    return { text: value.join(', '), mono: false }
  }
  try {
    const json = JSON.stringify(value)
    return { text: json.length > 400 ? `${json.slice(0, 399)}…` : json, mono: true }
  } catch {
    return { text: String(value), mono: false }
  }
}

/** Flat, readable summary of a tool input (one row per top-level key). */
export function keyValues(input: unknown, skip: readonly string[] = []): KeyValue[] {
  const record = asRecord(input)
  if (!record) return []
  return Object.entries(record)
    .filter(([key, value]) => !skip.includes(key) && value !== undefined)
    .map(([key, value]) => {
      const { text, mono } = formatValue(value)
      return { key: humanKey(key), value: text, mono }
    })
}

/** First non-empty line of a tool output, for one-line error reasons. */
export function firstLine(text: string): string {
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed) return trimmed.length > 200 ? `${trimmed.slice(0, 199)}…` : trimmed
  }
  return ''
}

/** True when the call failed because the turn ended or the user denied it, not because the tool errored. */
export function endedWithoutResult(item: ToolItem): boolean {
  return item.status === 'error' && !item.output.trim()
}
