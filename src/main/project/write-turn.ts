/**
 * One write to a file at a time, whoever makes it (the editor's saves, Codex's file tools): each
 * compares the file with what it expects and replaces it while no other write of ours can come between.
 */
import { resolve } from 'node:path'

const writing = new Map<string, Promise<void>>()

/** Resolves when it is this write's turn; call what it returns when done. */
export async function writeTurn(target: string): Promise<() => void> {
  const full = resolve(target)
  const key = process.platform === 'linux' ? full : full.toLowerCase()
  const previous = writing.get(key)
  let release!: () => void
  const pending = new Promise<void>((done) => { release = done })
  writing.set(key, pending)
  await previous
  return () => {
    release()
    if (writing.get(key) === pending) writing.delete(key)
  }
}
