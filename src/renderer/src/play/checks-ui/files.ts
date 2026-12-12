import { slugify } from '@shared/objects/format'
import { parsePlayCheck, type PlayCheck } from '@shared/play-checks'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectStore } from '@/store/project'

const suffix = '.playcheck.json'

export interface SavedCheck {
  path: string
  text: string
  check: PlayCheck
}

export function checkFile(path: string): boolean {
  return path.length <= 260 && /^tests\/(?!\.)[^/\\:\x00-\x1f]+\.playcheck\.json$/.test(path)
}

export function newCheckPath(name: string, paths: readonly string[]): string {
  const taken = new Set(paths.map((path) => path.toLowerCase()))
  let base = slugify(name, 'check')
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/.test(base)) base = 'check-' + base
  let path = 'tests/' + base + suffix
  for (let i = 2; taken.has(path); i++) path = 'tests/' + base + '-' + i + suffix
  return path
}

export async function loadCheck(path: string): Promise<SavedCheck> {
  if (!checkFile(path)) throw new Error('Choose a .playcheck.json file in the tests folder.')
  const text = await readProjectText(path)
  if (text === null) throw new Error('Could not read ' + path + '. It may have moved.')
  let input: unknown
  try { input = JSON.parse(text) } catch { throw new Error('The file ' + path + ' contains invalid JSON.') }
  const parsed = parsePlayCheck(input)
  if (!parsed.ok) throw new Error(path + ' — ' + parsed.error)
  return { path, text, check: parsed.check }
}

/**
 * Keep the exact text we opened. An AI or hand edit while the dialog was
 * open deserves a separate copy, including when the original was removed.
 */
export async function saveCheck(
  projectPath: string, check: PlayCheck, paths: readonly string[], original: SavedCheck | null,
): Promise<SavedCheck | 'conflict'> {
  const parsed = parsePlayCheck(check)
  if (!parsed.ok) throw new Error(parsed.error)
  const path = original?.path ?? newCheckPath(parsed.check.name, paths)
  if (!checkFile(path)) throw new Error('Choose a .playcheck.json file in the tests folder.')
  const text = JSON.stringify(parsed.check, null, 2) + '\n'
  // Run also uses this path when the form is unchanged. Verify that case here
  // without rewriting the file. Actual writes compare in main after staging.
  const unchanged = original !== null && JSON.stringify(original.check) === JSON.stringify(parsed.check)
  if (unchanged && await readProjectText(path) !== original.text) return 'conflict'
  if (projectStore.getState().project?.path !== projectPath) throw new Error('The project changed. Open the check again.')
  if (unchanged) return original
  if (original) {
    const result = await bridge.invoke('project:writeFile', path, text, undefined, { projectPath, text: original.text })
    if (!result.ok && result.conflict) return 'conflict'
    if (!result.ok) throw new Error(result.error)
  } else {
    const result = await bridge.invoke('project:makeFiles', [{ path, text }])
    if (!result.ok) throw new Error(result.error)
  }
  return { path, text, check: parsed.check }
}
