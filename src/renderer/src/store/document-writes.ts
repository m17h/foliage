/**
 * HUDs, menus and game data save immediately, with one writer per path. Keep a
 * failed edit here even if its entry disappeared (a failed delete or rename).
 * Waiting for the writer to finish does not mean the edit reached the disk.
 */
type Result = { ok: true } | { ok: false; error: string }

interface IO {
  read(path: string): Promise<string | null>
  write(path: string, text: string): Promise<Result>
  /** Create exclusively when retrying a failed new file. */
  create?(path: string, text: string): Promise<Result>
  remove?(path: string): Promise<Result>
}

export interface DocumentWrite {
  disk: string | null
  echoes: string[]
  writing: Promise<void> | null
  /** undefined means nothing queued, null means remove. */
  pending?: string | null
  failure?: { text: string | null; error: string }
}

export function saveMessage(files: Map<string, DocumentWrite>): string | null {
  for (const [path, f] of files) {
    if (f.failure) return `${path} could not be ${f.failure.text === null ? 'removed' : 'saved'}: ${f.failure.error}`
  }
  return null
}

export function unsavedWrites(files: Map<string, DocumentWrite>, drag: string | null) {
  const out: { path: string; error: string }[] = []
  for (const [path, f] of files) {
    if (f.failure) out.push({ path, error: f.failure.error })
    else if (f.writing || f.pending !== undefined) out.push({ path, error: 'still being saved' })
  }
  if (drag && !out.some((f) => f.path === drag)) out.push({ path: drag, error: 'still being dragged' })
  return out
}

/** Queue the latest text, then drain it before the writer settles. */
export function writeDocument(
  f: DocumentWrite, path: string, text: string | null, io: IO | null,
  current: () => boolean, notify: () => void, refresh: (path: string) => Promise<void>,
): void {
  if (f.writing) {
    f.pending = text
    return
  }
  const clearFailure = (undone: boolean) => {
    if (f.failure) {
      delete f.failure
      notify()
      // The watcher protected our local edit while it was unsaved. Once
      // undone, show any outside change it left alone.
      if (undone) void refresh(path)
    }
  }
  if (text === f.disk) {
    clearFailure(true)
    return
  }
  const write = async (value: string | null): Promise<Result> => {
    if (!io) return { ok: false, error: 'no project is open' }
    if (f.failure) {
      // A retry can be a long time after the edit. Don't overwrite a file
      // changed outside the app in the meantime, even before its watcher ran.
      const disk = await io.read(path)
      if (!current() || f.pending !== undefined) return { ok: false, error: 'a newer edit is waiting' }
      if (disk !== null && disk === value) return { ok: true }
      if (disk !== f.disk) return { ok: false, error: 'The file changed outside the editor or could not be read. Undo the unsaved change or restore the original file.' }
      if (disk === null && value !== null && io.create) return io.create(path, value)
    }
    if (value === null) return io.remove ? io.remove(path) : { ok: false, error: 'cannot remove this file' }
    return io.write(path, value)
  }
  const drain = async () => {
    let value: string | null | undefined = text
    while (value !== undefined && current()) {
      const undone = value === f.disk
      const result = undone ? { ok: true as const } : await write(value).catch((error: unknown) => ({ ok: false as const, error: String(error) }))
      if (!current()) return
      if (result.ok) {
        f.disk = value
        if (!undone && value !== null) f.echoes = [...f.echoes.slice(-7), value]
        clearFailure(undone)
      } else {
        f.failure = { text: value, error: result.error }
        notify()
      }
      value = f.pending
      delete f.pending
    }
    f.writing = null
  }
  f.writing = drain()
}

/** Retry prior failures once. New failures are reported, never spun on. */
export async function flushWrites(files: Map<string, DocumentWrite>, drag: string | null, retry: (path: string, text: string | null) => void): Promise<void> {
  for (const [path, f] of files) if (f.failure && !f.writing && path !== drag) retry(path, f.failure.text)
  // More writes may start on other files while waiting. A continuously
  // changing document stays visible to unsavedWrites at the end of the pass.
  for (let i = 0; i < 4; i++) {
    const busy = [...files.values()].map((f) => f.writing).filter((w): w is Promise<void> => !!w)
    if (!busy.length) return
    await Promise.all(busy)
  }
}
