/**
 * After the agent writes or edits a project file, check it as the editor
 * reads it (`shared/file-check.ts`) and answer a wrong one in the agent's own
 * tool result (a PostToolUse hook's additionalContext): which file, which
 * field, what is allowed. Without this a broken file only shows in the editor,
 * where the agent does not look. A game code file is type-checked against the
 * engine's API instead (game/type-report.ts), so a misspelled name is said
 * right after the write, before Play.
 */
import { readFile } from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'
import { checkProjectFile, projectFileKind } from '../../shared/file-check'
import { isGameCodePath } from '../game/type-check'
import { insideProject, object } from './mapping'

const WRITERS = new Set(['Write', 'Edit', 'MultiEdit'])

/** Type errors after code files changed (game/type-report.ts `typeReportAfterChange`), or null. */
export type TypeReport = (root: string, files: readonly string[]) => Promise<string | null>

/** Files that keep a record of what the user set by hand (`hand`): UI documents and effects. */
const HAND_KEEPING = ['.ui.json', '.effect.json']

/**
 * Files whose text before a write matters to the check (UI documents and effects: what the user
 * set by hand must survive Claude's rewrite): read before the tool runs, by its call id.
 */
export class WriteBefore {
  private readonly texts = new Map<string, string | null>()
  async before(toolUseId: string, toolName: string, toolInput: unknown, cwd: string): Promise<void> {
    if (!WRITERS.has(toolName)) return
    const file = object(toolInput).file_path
    if (typeof file !== 'string' || !file || !insideProject(file, cwd) || !HAND_KEEPING.some((suffix) => file.toLowerCase().endsWith(suffix))) return
    if (this.texts.size > 64) this.texts.clear()
    this.texts.set(toolUseId, await readFile(resolve(cwd, file), 'utf8').catch(() => null))
  }
  take(toolUseId: string): string | null {
    const text = this.texts.get(toolUseId) ?? null
    this.texts.delete(toolUseId)
    return text
  }
}

/** `typeReport`: a written game code file is type-checked too (errors in it listed first); `before`: the file's text before the write. */
export async function checkWrittenFile(toolName: string, toolInput: unknown, cwd: string, typeReport?: TypeReport, before?: string | null): Promise<string | null> {
  if (!WRITERS.has(toolName)) return null
  const file = object(toolInput).file_path
  if (typeof file !== 'string' || !file || !insideProject(file, cwd)) return null
  const path = relative(resolve(cwd), resolve(cwd, file)).split(sep).join('/')
  if (!projectFileKind(path)) return typeReport && isGameCodePath(path) ? typeReport(cwd, [path]).catch(() => null) : null
  let text: string
  try {
    text = await readFile(resolve(cwd, file), 'utf8')
  } catch {
    return null
  }
  return checkProjectFile(path, text, before)
}
