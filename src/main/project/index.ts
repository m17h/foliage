import { spawn } from 'node:child_process'
import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { app, shell } from 'electron'
import { handle } from '../context'
import { getCurrentProject } from './state'
import type { ImportFileResult, ImportResult, Result } from '@shared/project'
import { importEffectPackageFile, isEffectPackagePath } from '../my-effects'
import { importFiles } from './import'
import { makeFiles, removeFiles } from './make-files'
import { openInEditor } from './open-in-editor'
import { changePackages, gamePackages, PackageError, setPackageCache } from './packages'
import {
  closeProject,
  copyDemo,
  createProject,
  findDemoCopy,
  getDefaultParentDir,
  pickFilesToImport,
  listFiles,
  listRecent,
  openProject,
  pickDirectory,
  readScene,
  readProjectDataFile,
  removeRecent,
  resolveInProject,
  reveal,
  trashProjectFile,
  writeProjectFile,
  writeProjectBytes,
} from './service'

/**
 * Imports files; an effect package (`.effect`) is not copied as it is but
 * unpacked into the project (its effect in effects/, its pictures beside it,
 * src/main/my-effects), reported as the effect file it became.
 */
async function importWithEffects(paths: unknown, folder: unknown): Promise<Result<ImportResult>> {
  const list = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : []
  const packages = list.filter(isEffectPackagePath)
  if (!packages.length) return importFiles(paths, folder)
  const others = list.filter((p) => !isEffectPackagePath(p))
  const rest = others.length ? await importFiles(others, folder) : null
  if (rest && !rest.ok) return rest
  const files: ImportFileResult[] = []
  for (const source of packages) {
    const name = source.replaceAll('\\', '/').split('/').pop() ?? source
    const result = await importEffectPackageFile(source)
    files.push(result.ok ? { source, name, ok: true, path: result.value.path, ...(result.value.reused ? { alreadyInProject: true } : {}) } : { source, name, ok: false, error: result.error })
  }
  // Each in the order asked.
  const all = [...files, ...(rest?.value.files ?? [])]
  const ordered = list.map((p) => all.find((f) => f.source === p)).filter((f): f is ImportFileResult => !!f)
  // Effects go to effects/ (their pictures beside them), whatever folder was shown.
  return { ok: true, value: { folder: rest?.value.folder ?? 'effects', files: ordered } }
}

export function registerProjectIpc(): void {
  handle('project:listRecent', () => listRecent())
  handle('project:removeRecent', (path) => removeRecent(path))
  handle('project:pickDirectory', (options) => pickDirectory(options))
  handle('project:getDefaultParentDir', () => getDefaultParentDir())
  handle('project:create', async (options) => {
    // The default location may not exist yet the first time it is used.
    if (options.parentDir === getDefaultParentDir()) {
      await mkdir(options.parentDir, { recursive: true }).catch(() => undefined)
    }
    return createProject(options)
  })
  handle('project:findDemoCopy', (demo) => findDemoCopy(demo))
  handle('project:copyDemo', (demo) => copyDemo(demo))
  handle('project:open', (path) => openProject(path))
  handle('project:close', () => closeProject())
  handle('project:getCurrent', () => getCurrentProject())
  handle('project:listFiles', () => listFiles())
  handle('project:readScene', (relativePath) => readScene(relativePath))
  handle('project:readDataFile', (name) => readProjectDataFile(name))
  handle('project:writeFile', (relativePath, text, origin, expected) => writeProjectFile(relativePath, text, origin, expected))
  handle('project:writeBytes', (relativePath, base64, origin) => writeProjectBytes(relativePath, base64, origin))
  handle('project:reveal', (relativePath) => reveal(relativePath))
  handle('project:openInEditor', (relativePath, line) =>
    openInEditor(relativePath, line, {
      platform: process.platform,
      resolve: resolveInProject,
      isFile: (path) => stat(path).then((info) => info.isFile(), () => false),
      appForProtocol: (url) => app.getApplicationNameForProtocol(url),
      openExternal: (url) => shell.openExternal(url),
      openPath: (path) => shell.openPath(path),
      launch: (command, args) =>
        new Promise<void>((done, failed) => {
          const child = spawn(command, [...args], { detached: true, stdio: 'ignore', shell: false })
          child.once('error', failed)
          child.once('spawn', () => {
            child.unref()
            done()
          })
        }),
    }),
  )
  handle('project:trashFile', (relativePath, origin) => trashProjectFile(relativePath, origin))
  handle('project:makeFiles', (files, replacing, origin) => makeFiles(files, replacing, origin))
  handle('project:removeFiles', (paths, folders, origin) => removeFiles(paths, folders, origin))
  handle('project:pickFilesToImport', (only) => pickFilesToImport(only === 'sound'))
  setPackageCache(join(app.getPath('userData'), 'npm-cache'))
  handle('project:packages', async () => {
    const project = getCurrentProject()
    return project ? gamePackages(project.path) : []
  })
  handle('project:changePackages', async (change) => {
    const project = getCurrentProject()
    if (!project) return { ok: false, error: 'Open a project first.' }
    const names = (value: unknown) => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string').slice(0, 20) : undefined
    try { return { ok: true, value: await changePackages(project.path, { add: names(change?.add), remove: names(change?.remove) }) } } catch (error) {
      return { ok: false, error: error instanceof PackageError ? error.message : 'The packages could not be changed.' }
    }
  })
  handle('project:importFiles', (paths, folder) => importWithEffects(paths, folder))
}
