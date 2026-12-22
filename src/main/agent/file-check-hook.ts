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
import { handBaselines } from './hand-baselines'

const WRITERS = new Set(['Write', 'Edit', 'MultiEdit'])

/** Type errors after code files changed (game/type-report.ts `typeReportAfterChange`), or null. */
export type TypeReport = (root: string, files: readonly string[]) => Promise<string | null>

/** Files that keep a record of what the user set by hand (`hand`): UI documents, effects and songs. */
const HAND_KEEPING = ['.ui.json', '.effect.json', '.song.json', '.sound.json']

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
    const text = await readFile(resolve(cwd, file), 'utf8').catch(() => null)
    // A broken text says nothing of what the user set by hand: the write is compared with the last valid one.
    this.texts.set(toolUseId, handBaselines.baseline(resolve(cwd, file), projectPath(file, cwd), text))
  }
  take(toolUseId: string): string | null {
    const text = this.texts.get(toolUseId) ?? null
    this.texts.delete(toolUseId)
    return text
  }
}

const projectPath = (file: string, cwd: string) => relative(resolve(cwd), resolve(cwd, file)).split(sep).join('/')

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
  // A valid result is what the next write of it is compared with, if that one follows a broken write.
  handBaselines.remember(resolve(cwd, file), path, text)
  return checkProjectFile(path, text, before)
}
