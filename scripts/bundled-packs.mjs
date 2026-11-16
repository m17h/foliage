/**
 * Reads the motion packs bundled with the engine (`resources/motion-packs`,
 * made by scripts/make-motion-packs.mjs) for tests that check models against
 * the real clips. Read only.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'motion-packs')
const SAFE = /^[a-z0-9][a-z0-9._-]*$/i

/** Bytes of a bundled pack file, or null when there is none. */
export function readBundledPackFile(id, file) {
  if (!SAFE.test(id) || !SAFE.test(file)) return null
  try {
    return new Uint8Array(readFileSync(join(ROOT, id, file)))
  } catch {
    return null
  }
}

/** Clip names of one file of a bundled pack (from its index.json). */
export function bundledPackClipNames(id, file) {
  const bytes = readBundledPackFile(id, 'index.json')
  if (!bytes) return []
  return JSON.parse(new TextDecoder().decode(bytes)).clips.filter((c) => c.file === file).map((c) => c.name)
}
