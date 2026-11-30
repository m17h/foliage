/**
 * A game's own id, for its saved progress: exported web games on one site
 * (itch.io serves every HTML game from one origin) and desktop builds keep
 * their save under it (runtime/save.ts `saveKey`), so two games never share
 * one, and renaming a project or exporting it again (an update) keeps the
 * players' saves.
 *
 * Made once, at the project's first export, and kept in its manifest
 * (`gameId` in foliage.project.json) so it travels with the project. Games
 * exported before it existed kept their save under the project's name; the
 * runtime still reads that one when the new key is empty.
 */
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { GAME_ID_PATTERN } from '@shared/project'
import { manifestPathOf } from '../project/migrate'

/** A new game id ("g-" and 32 hex digits). */
export function newGameId(): string {
  return `g-${randomUUID().replace(/-/g, '')}`
}

/**
 * The project's game id, made and written into its manifest the first time.
 * Other fields and their order are kept; a manifest that can't be read or
 * written gives a fresh id for this export only (saves then won't follow the
 * next export, which is said in `note`).
 */
export async function ensureGameId(projectRoot: string): Promise<{ id: string; created: boolean; note?: string }> {
  const path = manifestPathOf(projectRoot)
  if (!path) return { id: newGameId(), created: false, note: 'The project has no manifest, so its saved games won’t carry over to the next export.' }
  let text: string
  let doc: Record<string, unknown>
  try {
    text = await readFile(path, 'utf8')
    const parsed = JSON.parse(text) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    doc = parsed as Record<string, unknown>
  } catch {
    return { id: newGameId(), created: false, note: 'The project’s manifest could not be read, so its saved games won’t carry over to the next export.' }
  }
  if (typeof doc.gameId === 'string' && GAME_ID_PATTERN.test(doc.gameId)) return { id: doc.gameId, created: false }
  const id = newGameId()
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  try {
    await writeFile(path, `${JSON.stringify({ ...doc, gameId: id }, null, 2).replace(/\n/g, eol)}${eol}`, 'utf8')
  } catch {
    return { id, created: false, note: 'The game’s id could not be written into the project, so its saved games won’t carry over to the next export.' }
  }
  return { id, created: true }
}
