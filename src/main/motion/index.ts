/**
 * Motion packs in the main process: where they live, installing them,
 * reading their files for the editor's previews, and copying the clips a
 * project uses into it. IPC channels `motion:*`.
 */
import { app, dialog, shell } from 'electron'
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { MotionPackInfo } from '../../shared/motion'
import type { Result } from '../../shared/project'
import { getMainWindow, handle } from '../context'
import { resolveInProject, writeProjectBytes, writeProjectFile } from '../project/service'
import { getCurrentProject } from '../project/state'
import { DEV_SEAMS } from '../dev-seams'
import { getEnginePaths } from '../game/engine-paths'
import { PackStore, useClip, type ProjectFiles, type UseClipResult } from './packs'

let store: PackStore | null = null

/**
 * Packs that come with the app (read-only, listed as pre-installed):
 * `<resources>/motion-packs` in a packaged app, `resources/motion-packs` of
 * the repository in development (made by scripts/make-motion-packs.mjs).
 * Automation may point it elsewhere with FOLIAGE_BUNDLED_PACKS.
 */
export function bundledPacksDir(): string | null {
  if (app.isPackaged) return join(process.resourcesPath, 'motion-packs')
  if (DEV_SEAMS && !app.isPackaged && process.env.FOLIAGE_BUNDLED_PACKS !== undefined) return process.env.FOLIAGE_BUNDLED_PACKS || null
  const engine = getEnginePaths()
  return engine ? join(dirname(dirname(engine.runtimeDir)), 'resources', 'motion-packs') : null
}

/** The packs folder: `<user data>/motion-packs` (automation may point it elsewhere with FOLIAGE_MOTION_PACKS), plus the bundled packs. */
export function packStore(): PackStore {
  const override = DEV_SEAMS && !app.isPackaged ? process.env.FOLIAGE_MOTION_PACKS : undefined
  store ??= new PackStore(override || join(app.getPath('userData'), 'motion-packs'), bundledPacksDir())
  return store
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The open project's files, for copying clips into it. */
export const projectFiles: ProjectFiles = {
  async read(path) {
    const target = resolveInProject(path)
    if (!target) throw new Error('No project is open, or the path is outside it.')
    try {
      const data = await readFile(target)
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  },
  async write(path, data) {
    const result = typeof data === 'string' ? await writeProjectFile(path, data) : await writeProjectBytes(path, Buffer.from(data).toString('base64'))
    if (!result.ok) throw new Error(result.error)
  },
}

async function pickPackSource(how: 'zip' | 'folder'): Promise<string | null> {
  const window = getMainWindow()
  const options =
    how === 'zip'
      ? { title: 'Install a motion pack', buttonLabel: 'Install', properties: ['openFile'] as Array<'openFile'>, filters: [{ name: 'Motion pack (.zip)', extensions: ['zip'] }] }
      : { title: 'Install a motion pack (the folder you unpacked)', buttonLabel: 'Install', properties: ['openDirectory'] as Array<'openDirectory'> }
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

export async function installPack(path: string | null, how: 'zip' | 'folder' = 'zip'): Promise<Result<MotionPackInfo | null>> {
  try {
    const source = path ?? (await pickPackSource(how))
    if (!source) return { ok: true, value: null }
    return { ok: true, value: await packStore().install(source) }
  } catch (error) {
    return { ok: false, error: `The motion pack could not be installed: ${message(error)}` }
  }
}

export async function useMotionClip(request: { ref: string; model?: string | null }): Promise<Result<UseClipResult>> {
  if (!getCurrentProject()) return { ok: false, error: 'Open a project first.' }
  try {
    return { ok: true, value: await useClip(packStore(), projectFiles, request) }
  } catch (error) {
    return { ok: false, error: message(error) }
  }
}

export function registerMotionIpc(): void {
  handle('motion:listPacks', () => packStore().list())
  handle('motion:installPack', (path, how) => installPack(typeof path === 'string' && path ? path : null, how === 'folder' ? 'folder' : 'zip'))
  handle('motion:removePack', async (id) => {
    try {
      await packStore().remove(String(id))
      return { ok: true, value: null }
    } catch (error) {
      return { ok: false, error: message(error) }
    }
  })
  handle('motion:readPackFile', (id, file) => packStore().read(String(id), String(file)))
  handle('motion:useClip', (request) => useMotionClip({ ref: String(request?.ref ?? ''), model: typeof request?.model === 'string' ? request.model : null }))
  handle('motion:revealPacks', async () => {
    const dir = packStore().dir
    await mkdir(dir, { recursive: true })
    await shell.openPath(dir)
  })
}
