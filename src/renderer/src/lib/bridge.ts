/** Typed access to the main process. See `@shared/ipc` for every channel. */
import type { IpcBridge } from '@shared/ipc'
import { currentAiOrigin } from '@/store/ai-edits'

declare global {
  interface Window {
    bridge: IpcBridge
  }
}

/** Project writes and where their origin argument goes (after the path and content). */
const WRITES = new Map<string, number>([['project:writeFile', 2], ['project:writeBytes', 2], ['project:trashFile', 1], ['project:makeFiles', 2], ['project:removeFiles', 2]])
/** The project paths a write names: one, or (several files at once) a list of paths or of files. */
const writtenPaths = (first: unknown): string[] =>
  typeof first === 'string' ? [first] : Array.isArray(first) ? first.map((f: unknown) => (typeof f === 'string' ? f : (f as { path?: unknown } | null)?.path)).filter((p): p is string => typeof p === 'string') : []
const writeListeners = new Set<(path: string) => void>()

/**
 * Calls `listener` with the project path of every write the editor asks for
 * (file, bytes, trash), as it asks (store/turn-edits.ts: files the AI's calls
 * write). Returns a function that stops it.
 */
export function observeProjectWrites(listener: (path: string) => void): () => void {
  writeListeners.add(listener)
  return () => writeListeners.delete(listener)
}

const raw: IpcBridge = window.bridge

export const bridge: IpcBridge = raw && {
  invoke: ((channel: string, ...args: unknown[]) => {
    const at = WRITES.get(channel)
    if (at !== undefined) {
      for (const path of writtenPaths(args[0])) {
        for (const listener of writeListeners) {
          try { listener(path) } catch { /* never in the way of the write */ }
        }
      }
      // A write an AI call makes carries its reply and action (main/project/editor-writes.ts).
      const origin = currentAiOrigin()
      if (origin && args[at] === undefined) {
        args = args.slice()
        args[at] = origin
      }
    }
    return (raw.invoke as (channel: string, ...args: unknown[]) => Promise<unknown>).call(raw, channel, ...args)
  }) as IpcBridge['invoke'],
  on: ((channel, listener) => raw.on(channel, listener)) as IpcBridge['on'],
  send: ((channel, payload) => raw.send(channel, payload)) as IpcBridge['send'],
  pathForFile: (file) => raw.pathForFile(file),
}
