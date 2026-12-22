/** Whether the open project wants only instruments that need no credit (the switch on the Sounds page). */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseSoundBook, SOUND_BOOK_FILE } from '@shared/sound/book'
import { getCurrentProject } from '../project/state'

export async function creditFreeOnly(root = getCurrentProject()?.path): Promise<boolean> {
  if (!root) return false
  const text = await readFile(join(root, SOUND_BOOK_FILE), 'utf8').catch(() => null)
  const parsed = text === null ? null : parseSoundBook(text)
  return !!parsed?.ok && !!parsed.book.creditFree
}
