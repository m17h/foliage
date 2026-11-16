/**
 * Holds back project file events for some paths for a while (the watcher in
 * `service.ts` asks `heldBack` before telling anyone). While Claude runs a
 * shell command, changes to scenes holding locks wait here: a change that is
 * refused and put back never reaches the editor, and one that stands arrives
 * once the command is over. Each path's last event is kept.
 */
import type { FileChangeEvent } from '../../shared/project'

type Test = (path: string) => boolean
const holds = new Set<Test>()
const queued = new Map<string, FileChangeEvent>()
let deliver: ((event: FileChangeEvent) => void) | null = null

/** Holds events for paths `test` accepts until the returned release is called (or `maxMs` passes). */
export function holdFileEvents(test: Test, maxMs = 15 * 60_000): () => void {
  const hold: Test = (path) => test(path)
  holds.add(hold)
  let released = false
  const release = () => {
    if (released) return
    released = true
    clearTimeout(timer)
    holds.delete(hold)
    for (const [path, event] of [...queued]) {
      if ([...holds].some((h) => h(path))) continue
      queued.delete(path)
      deliver?.(event)
    }
  }
  const timer = setTimeout(release, maxMs)
  ;(timer as { unref?: () => void }).unref?.()
  return release
}

/** The watcher's question: true when the event waits (it is delivered later through `send`). */
export function heldBack(event: FileChangeEvent, send: (event: FileChangeEvent) => void): boolean {
  if (event.isDirectory || ![...holds].some((h) => h(event.path))) return false
  deliver = send
  queued.set(event.path, event)
  return true
}
