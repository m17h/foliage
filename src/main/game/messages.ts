/** Converts esbuild diagnostics into project-relative `BuildMessage`s. */
import type { Message } from 'esbuild'
import { relative, resolve, sep } from 'node:path'
import type { BuildMessage } from '@shared/play'
import { isInside } from './resolve'
import { explainMissingEngineImport } from './engine-exports'

export const MAX_BUILD_MESSAGES = 100
const MAX_TEXT = 2000
const MAX_LINE_TEXT = 400

const toPosix = (path: string) => path.split(sep).join('/')

export interface MessageContext {
  projectRoot: string
  /** Labels for engine folders, e.g. { "engine runtime": <runtimeDir> }. */
  engineFolders: Record<string, string>
}

export function toBuildMessage(message: Message, context: MessageContext): BuildMessage {
  let text = message.text
  // esbuild puts useful hints ("Did you mean ...?", "The file was not found") in notes.
  const note = message.notes?.find((n) => n.text && !n.location)?.text
  if (note) text = `${text}. ${note}`
  // import { X } from 'engine' that does not exist: what does, and how engine behaviors are used.
  const runtime = context.engineFolders['engine/runtime']
  if (runtime) text = explainMissingEngineImport(text, runtime) ?? text
  text = text.slice(0, MAX_TEXT)
  const location = message.location
  if (!location || !location.file) return { text }
  const namespace = location.namespace || 'file'
  if (namespace !== 'file') return { text }
  const absolute = resolve(context.projectRoot, location.file)
  for (const [label, dir] of Object.entries(context.engineFolders)) {
    if (isInside(dir, absolute)) {
      return { text: `${text} (in ${label}: ${toPosix(relative(dir, absolute))}:${location.line})` }
    }
  }
  if (!isInside(context.projectRoot, absolute)) return { text }
  return {
    text,
    file: toPosix(relative(context.projectRoot, absolute)),
    line: location.line,
    column: location.column + 1,
    lineText: location.lineText ? location.lineText.slice(0, MAX_LINE_TEXT) : undefined,
  }
}

export function toBuildMessages(messages: readonly Message[], context: MessageContext): BuildMessage[] {
  const out: BuildMessage[] = []
  for (const message of messages.slice(0, MAX_BUILD_MESSAGES)) out.push(toBuildMessage(message, context))
  if (messages.length > MAX_BUILD_MESSAGES) out.push({ text: `…and ${messages.length - MAX_BUILD_MESSAGES} more.` })
  return out
}

/** One line per message, e.g. `behaviors/Foo.ts:12:5: Expected ";"`. */
export function formatBuildMessage(message: BuildMessage): string {
  if (!message.file) return message.text
  const position = message.line ? `:${message.line}${message.column ? `:${message.column}` : ''}` : ''
  return `${message.file}${position}: ${message.text}`
}
