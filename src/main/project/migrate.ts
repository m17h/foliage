/**
 * Projects made before the rename to Foliage, migrated in place the first
 * time they are opened:
 *
 *   agentic.project.json  ->  foliage.project.json   ("format": "foliage.project")
 *   .agentic/             ->  .foliage/              (engine reference, Blender run records)
 *
 * Nothing else changes: scenes, sprites, boards... keep their old `format`
 * ids until they are next saved (they are read as the new ones, see
 * src/shared/naming.ts). No Electron here.
 *
 * Safety, in the order of the steps:
 * 1. `.agentic/` is renamed to `.foliage/` in one step when there is no
 *    `.foliage/` yet. (When both exist, step 4 merges them.)
 * 2. The new manifest is created next to the old one, never replacing a file:
 *    written to a temp file, then linked (or copied) into place exclusively.
 * 3. The old manifest is removed.
 * If step 1, 2 or 3 fails, every earlier step is undone, so the project still
 * opens under its old names (and the next open tries again). Step 4 tidies
 * the old engine folder into the new one, best effort: it only moves files
 * the new folder lacks (and drops the old engine reference, which is
 * regenerated on open), and never fails the open.
 */
import { randomBytes } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { copyFile, link, readdir, readFile, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ENGINE_GUIDE_FILE } from '@shared/agent-guide'
import { LEGACY } from '@shared/naming'
import { PROJECT_DATA_DIR, PROJECT_FORMAT, PROJECT_MANIFEST_FILE } from '@shared/project'
import { stringifyPretty } from '@shared/scene'

export type ProjectMigration =
  /** Nothing to do: already on the current names, or not a project. */
  | { state: 'current' | 'none' }
  | { state: 'migrated' }
  /** Left on the old names (everything undone); `error` says why. The project still opens. */
  | { state: 'kept-legacy'; error: string }

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
const code = (err: unknown) => (err as NodeJS.ErrnoException)?.code ?? ''

/** fs.rename with a few retries for Windows' transient locks (antivirus, indexers). */
async function renameRetrying(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (err) {
      if (process.platform !== 'win32' || attempt >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(code(err))) throw err
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)))
    }
  }
}

/** Creates `target` with `text`, complete or not at all, failing (EEXIST) when it exists. */
async function createExclusive(target: string, text: string): Promise<void> {
  const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`
  await writeFile(temp, text, { encoding: 'utf8', flag: 'wx' })
  try {
    try {
      await link(temp, target)
    } catch (err) {
      if (code(err) === 'EEXIST') throw err
      // No hard links on this volume (FAT, some network shares): an exclusive copy.
      await copyFile(temp, target, constants.COPYFILE_EXCL)
    }
  } finally {
    await rm(temp, { force: true }).catch(() => undefined)
  }
}

/** The manifest as the new name stores it: the same fields, the current format id. */
function migratedManifest(text: string): string {
  const raw: unknown = JSON.parse(text)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('the manifest is not a JSON object')
  return stringifyPretty({ ...(raw as Record<string, unknown>), format: PROJECT_FORMAT })
}

/** Moves what the new engine folder lacks from the old one into it; removes the old folder when emptied. Never throws. */
async function mergeDataDirs(root: string): Promise<void> {
  const from = join(root, LEGACY.projectDataDir)
  const to = join(root, PROJECT_DATA_DIR)
  const guide = ENGINE_GUIDE_FILE.split('/').pop()
  try {
    if (!existsSync(to)) return await renameRetrying(from, to)
    for (const entry of await readdir(from, { withFileTypes: true })) {
      const target = join(to, entry.name)
      try {
        if (!existsSync(target)) await renameRetrying(join(from, entry.name), target)
        // The engine reference is rewritten on every open: the old copy is stale.
        else if (entry.isFile() && entry.name === guide) await unlink(join(from, entry.name))
      } catch {
        // Left where it is; read from there (see the readers of PROJECT_DATA_DIRS).
      }
    }
    await rmdir(from).catch(() => undefined)
  } catch {
    // Nothing to merge, or unreadable: leave it.
  }
}

/**
 * Brings a project folder made before the rename to Foliage to the current
 * names (see the top of this file). Safe to call on any folder, any time.
 */
export async function migrateProject(root: string): Promise<ProjectMigration> {
  const current = join(root, PROJECT_MANIFEST_FILE)
  const legacy = join(root, LEGACY.manifestFile)
  const currentDir = join(root, PROJECT_DATA_DIR)
  const legacyDir = join(root, LEGACY.projectDataDir)

  if (existsSync(current)) {
    // Migrated already. An interrupted migration may have left the old manifest: drop it when it says the same.
    if (existsSync(legacy)) {
      try {
        const [a, b] = await Promise.all([readFile(current, 'utf8'), readFile(legacy, 'utf8')])
        if (migratedManifest(b) === migratedManifest(a)) await unlink(legacy)
      } catch {
        // Different or unreadable: keep both; the current one is used.
      }
    }
    if (existsSync(legacyDir)) await mergeDataDirs(root)
    return { state: 'current' }
  }
  if (!existsSync(legacy)) return { state: 'none' }

  let text: string
  try {
    text = migratedManifest(await readFile(legacy, 'utf8'))
  } catch (err) {
    // Unreadable or invalid: opening reports it under the old name; nothing is touched.
    return { state: 'kept-legacy', error: `${LEGACY.manifestFile} could not be read: ${message(err)}` }
  }

  let movedDir = false
  const undoDir = async () => {
    if (movedDir) await renameRetrying(currentDir, legacyDir).catch(() => undefined)
  }
  try {
    if (existsSync(legacyDir) && !existsSync(currentDir)) {
      await renameRetrying(legacyDir, currentDir)
      movedDir = true
    }
  } catch (err) {
    return { state: 'kept-legacy', error: `${LEGACY.projectDataDir} could not be renamed to ${PROJECT_DATA_DIR}: ${message(err)}` }
  }
  try {
    await createExclusive(current, text)
  } catch (err) {
    await undoDir()
    return { state: 'kept-legacy', error: `${PROJECT_MANIFEST_FILE} could not be created: ${message(err)}` }
  }
  try {
    await unlink(legacy)
  } catch (err) {
    await unlink(current).catch(() => undefined)
    await undoDir()
    return { state: 'kept-legacy', error: `${LEGACY.manifestFile} could not be removed: ${message(err)}` }
  }
  if (existsSync(legacyDir)) await mergeDataDirs(root)
  return { state: 'migrated' }
}

/** The manifest file of a project folder: the current name, else the one from before the rename; null when neither exists. */
export function manifestPathOf(root: string): string | null {
  for (const name of [PROJECT_MANIFEST_FILE, LEGACY.manifestFile]) {
    const path = join(root, name)
    if (existsSync(path)) return path
  }
  return null
}
