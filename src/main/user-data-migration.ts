/**
 * The user-data folder under the product's new name.
 *
 * Electron keeps per-user settings in `<appData>/<app name>`: until the
 * rename that was `<appData>/Agentic Game Engine`, now it is
 * `<appData>/Foliage`. On the first start under the new name everything the
 * old folder holds is copied into the new one, so nothing is lost: recent
 * projects, demo copies, the window layout and other editor preferences
 * (Chromium's "Local Storage"), connection tokens (`connections.json` with
 * the key it was encrypted with, Chromium's "Local State"), installed motion
 * packs, the Blender settings, and the saves of games played in the editor.
 * Caches are skipped (they are rebuilt). The old folder is left as it was.
 *
 * - The new folder does not exist yet (the normal case): the copy is made
 *   into a temporary sibling folder and renamed into place in one step, so
 *   the new folder is either complete or absent.
 * - It exists already (made by a build without this migration): only what it
 *   lacks is copied, file by file, never replacing anything.
 * - A marker file (`migrated-from.json`) records that it happened; it never
 *   runs twice. A failure leaves the new folder as it was and is retried on
 *   the next start.
 *
 * Synchronous on purpose: it runs before the app is ready, before Chromium
 * opens anything in the folder. No Electron here (see src/main/index.ts).
 *
 * Note: on macOS the token encryption key lives in the Keychain under the
 * app's name, so a token saved under the old name can't be decrypted and
 * Settings → Connections asks for it again. Windows keeps the key in
 * "Local State" (copied), Linux in the system keyring (not tied to the name).
 */
import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'

export const MIGRATION_MARKER = 'migrated-from.json'

/** Rebuilt by Chromium on demand, or only valid for the running instance: never copied. */
const SKIPPED = new Set([
  'Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GPUPersistentCache',
  'GrShaderCache', 'ShaderCache', 'Crashpad', 'Shared Dictionary',
  'SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile', 'DevToolsActivePort',
])

export type UserDataMigration =
  | { state: 'none' | 'done' }
  | { state: 'copied' | 'merged'; files: number }
  | { state: 'failed'; error: string }

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Copy filter: skips caches, lock files and leftover temp files at any depth. */
function keep(from: string) {
  return (source: string) => {
    const rel = relative(from, source)
    if (!rel) return true
    return !rel.split(sep).some((part) => SKIPPED.has(part)) && !/\.[0-9a-f]{16}\.tmp$/i.test(source)
  }
}

/** Number of files under `dir` (for the result). */
function countFiles(dir: string): number {
  let n = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) n += entry.isDirectory() ? countFiles(join(dir, entry.name)) : 1
  return n
}

/** renameSync with a few short waits for Windows' transient locks (antivirus, indexers). */
function renameRetrying(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(from, to)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? ''
      if (process.platform !== 'win32' || attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(code) || existsSync(to)) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (attempt + 1))
    }
  }
}

function writeMarker(dir: string, from: string): void {
  writeFileSync(join(dir, MIGRATION_MARKER), `${JSON.stringify({ from, at: new Date().toISOString() }, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
}

/** Copies the old user-data folder `from` into the new one `to` (see the top of this file). Never throws. */
export function migrateUserData(from: string, to: string): UserDataMigration {
  try {
    if (!existsSync(from) || !statSync(from).isDirectory()) return { state: 'none' }
    if (existsSync(join(to, MIGRATION_MARKER))) return { state: 'done' }

    if (!existsSync(to)) {
      const temp = join(dirname(to), `.${basename(to)}.migrating-${randomBytes(6).toString('hex')}`)
      try {
        cpSync(from, temp, { recursive: true, filter: keep(from), errorOnExist: false, force: false, preserveTimestamps: true })
        writeMarker(temp, from)
        renameRetrying(temp, to)
        return { state: 'copied', files: countFiles(to) - 1 }
      } catch {
        // Locked (Windows scans freshly copied files) or the folder appeared meanwhile: copy into it file by file below.
        rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
      }
    }

    // Merge: only what the new folder lacks (top-level entries; a folder that exists is left as it is).
    mkdirSync(to, { recursive: true })
    let files = 0
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      if (SKIPPED.has(entry.name) || existsSync(join(to, entry.name))) continue
      const source = join(from, entry.name)
      cpSync(source, join(to, entry.name), { recursive: true, filter: keep(from), errorOnExist: false, force: false, preserveTimestamps: true })
      files += entry.isDirectory() ? countFiles(join(to, entry.name)) : 1
    }
    writeMarker(to, from)
    return { state: 'merged', files }
  } catch (err) {
    return { state: 'failed', error: message(err) }
  }
}
