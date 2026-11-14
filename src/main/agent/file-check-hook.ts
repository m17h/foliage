/**
 * After the agent writes or edits a project file, check it as the editor
 * reads it (`shared/file-check.ts`) and answer a wrong one in the agent's own
 * tool result (a PostToolUse hook's additionalContext): which file, which
 * field, what is allowed. Without this a broken file only shows in the editor,
 * where the agent does not look.
 */
import { readFile } from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'
import { checkProjectFile, projectFileKind } from '../../shared/file-check'
import { insideProject, object } from './mapping'

const WRITERS = new Set(['Write', 'Edit', 'MultiEdit'])

export async function checkWrittenFile(toolName: string, toolInput: unknown, cwd: string): Promise<string | null> {
  if (!WRITERS.has(toolName)) return null
  const file = object(toolInput).file_path
  if (typeof file !== 'string' || !file || !insideProject(file, cwd)) return null
  const path = relative(resolve(cwd), resolve(cwd, file)).split(sep).join('/')
  if (!projectFileKind(path)) return null
  let text: string
  try {
    text = await readFile(resolve(cwd, file), 'utf8')
  } catch {
    return null
  }
  return checkProjectFile(path, text)
}
