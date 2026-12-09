/**
 * The last valid text of each file that keeps a record of what the user set by
 * hand (effects, UI documents: shared/file-check.ts `keepsHandRecord`), seen
 * before or after Claude's writes and commands. A write is compared with the
 * text before it to tell Claude what of the user's it dropped; when that text
 * was broken (an earlier write that did not read), it says nothing of the
 * user's marks, so the write is compared with the last valid text instead and
 * a retry that drops hand-set values is still reported.
 *
 * Kept for the app's life (across turns), at most MAX_FILES files.
 */
import { resolve } from 'node:path'
import { keepsHandRecord, validHandText } from '../../shared/file-check'

const MAX_FILES = 256
/** Texts longer than this are not kept (effects and UI documents are small). */
const MAX_TEXT = 512 * 1024

const keyOf = (file: string) => {
  const full = resolve(file)
  return process.platform === 'win32' || process.platform === 'darwin' ? full.toLowerCase() : full
}

export class HandBaselines {
  private readonly texts = new Map<string, string>()

  /** Notes a file's text when it is valid (`path`: project-relative, for its kind; `file`: where it is). */
  remember(file: string, path: string, text: string | null): void {
    if (text === null || text.length > MAX_TEXT || !keepsHandRecord(path) || !validHandText(path, text)) return
    const key = keyOf(file)
    this.texts.delete(key)
    this.texts.set(key, text)
    if (this.texts.size > MAX_FILES) this.texts.delete(this.texts.keys().next().value!)
  }

  /**
   * The text to compare a write of this file with: `before` when it is valid (and noted), else
   * the last valid text seen. Null when there was no file before (nothing of the user's to lose).
   */
  baseline(file: string, path: string, before: string | null): string | null {
    if (before === null || !keepsHandRecord(path)) return before
    if (validHandText(path, before)) {
      this.remember(file, path, before)
      return before
    }
    return this.texts.get(keyOf(file)) ?? before
  }

  /** For tests. */
  clear(): void {
    this.texts.clear()
  }
}

/** The app's one record (writes and commands of every conversation). */
export const handBaselines = new HandBaselines()
