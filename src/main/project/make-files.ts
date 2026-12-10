/**
 * Making several project files in one go (Duplicate and Duplicate as unique,
 * shared/duplicate): copies of project files, some with a new text. All of
 * them or none: nothing existing is ever written over, and when one fails the
 * ones made before it are removed again.
 *
 * `removeFiles` takes them back (undo): to the system trash, so a file that
 * was changed since can still be found there, and with the folders that were
 * made for them when those are empty.
 */
import { randomBytes } from 'node:crypto'
import { link, lstat, mkdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { dirname, relative, sep } from 'node:path'
import type { MadeFiles, NewProjectFile, Result } from '@shared/project'
import { editOrigin, noteEditorWrite, pathKey } from './editor-writes'
import { resolveInProject, trashProjectFile } from './service'
import { getCurrentProject } from './state'

const MAX_FILES = 5000
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
const toPosix = (path: string) => path.split(sep).join('/')

/** Files made here and not renamed or removed since, with their project: only these may be replaced without the trash. */
const fresh = new Set<string>()
const freshKey = (root: string, path: string) => `${root}|${pathKey(path)}`

const isFile = (value: unknown): value is NewProjectFile => {
  const f = value as Partial<NewProjectFile> | null
  if (!f || typeof f !== 'object' || typeof f.path !== 'string') return false
  return typeof f.text === 'string' || typeof f.from === 'string' || (typeof f.base64 === 'string' && /^[A-Za-z0-9+/]*={0,2}$/.test(f.base64))
}

/** Puts `temp` at `target` whole, never over a file: a hard link fails when the name is taken. */
async function placeNew(temp: string, target: string): Promise<void> {
  try {
    await link(temp, target)
    await rm(temp, { force: true })
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'EEXIST') throw new Error('a file with that name is already there')
    if (!['EPERM', 'ENOTSUP', 'EXDEV', 'ENOSYS', 'EACCES'].includes(code ?? '')) throw err
    // No hard links here (FAT, some network drives): check, then rename.
    if (await lstat(target).then(() => true, () => false)) throw new Error('a file with that name is already there')
    await rename(temp, target)
  }
}

/** Makes `folder` and the folders above it that are missing; the ones made are added to `made`, outermost first. */
async function makeFolder(folder: string, root: string, made: string[]): Promise<void> {
  const missing: string[] = []
  for (let at = folder; at !== root && at.startsWith(root); at = dirname(at)) {
    if (await stat(at).then((s) => s.isDirectory(), () => false)) break
    missing.unshift(at)
  }
  await mkdir(folder, { recursive: true })
  made.push(...missing)
}

/** Removes folders that are empty, innermost first; others stay. */
async function removeEmpty(folders: readonly string[]): Promise<void> {
  for (const folder of [...folders].sort((a, b) => b.length - a.length)) await rmdir(folder).catch(() => undefined)
}

/**
 * Makes every file of `files` (in that order) or none. `replacing`: files made here a moment ago that
 * these stand in for (a fresh copy given another name). They are set aside first, so their names are
 * free, removed once all the new ones are there, and put back when something fails.
 */
export async function makeFiles(files: unknown, replacing: unknown = null, origin: unknown = null): Promise<Result<MadeFiles>> {
  const project = getCurrentProject()
  if (!project) return fail('Open a project first.')
  if (!Array.isArray(files) || !files.length || files.length > MAX_FILES || !files.every(isFile)) return fail('Invalid list of files.')
  const old = Array.isArray(replacing) ? replacing.filter((p): p is string => typeof p === 'string') : []
  if (old.some((p) => !fresh.has(freshKey(project.path, p)))) return fail('Only a copy that was just made can be renamed this way.')

  const made: { path: string; target: string }[] = []
  const folders: string[] = []
  const aside: { path: string; target: string; temp: string }[] = []
  const undo = async () => {
    for (const { path, target } of made) {
      await rm(target, { force: true }).catch(() => undefined)
      noteEditorWrite(path, null, editOrigin(origin))
    }
    for (const { target, temp } of aside) await rename(temp, target).catch(() => undefined)
    await removeEmpty(folders)
  }
  for (const path of old) {
    const target = resolveInProject(path)
    if (!target) continue
    const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`
    // One that is gone already has nothing to set aside.
    if (await rename(target, temp).then(() => true, () => false)) aside.push({ path, target, temp })
  }
  for (const file of files as NewProjectFile[]) {
    const target = resolveInProject(file.path)
    const source = file.text === undefined && file.base64 === undefined ? resolveInProject(file.from!) : null
    if (!target || target === project.path || (file.text === undefined && file.base64 === undefined && !source)) {
      await undo()
      return fail(`"${file.path}" is not a place in this project.`)
    }
    const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`
    try {
      const data = file.text ?? (source ? await readFile(source) : Buffer.from(file.base64!, 'base64'))
      await makeFolder(dirname(target), project.path, folders)
      if (getCurrentProject() !== project) throw new Error('the project was closed')
      await writeFile(temp, data, { flag: 'wx' })
      await placeNew(temp, target)
      made.push({ path: toPosix(relative(project.path, target)), target })
      noteEditorWrite(toPosix(relative(project.path, target)), data, editOrigin(origin))
    } catch (err) {
      await rm(temp, { force: true }).catch(() => undefined)
      await undo()
      return fail(`Could not make ${file.path}: ${message(err)}`)
    }
  }
  for (const { path } of made) fresh.add(freshKey(project.path, path))
  const emptied = new Set<string>()
  const now = new Set(made.map((m) => pathKey(m.path)))
  for (const { path, target, temp } of aside) {
    await rm(temp, { force: true }).catch(() => undefined)
    if (now.has(pathKey(path))) continue
    fresh.delete(freshKey(project.path, path))
    noteEditorWrite(path, null, editOrigin(origin))
    for (let at = dirname(target); at !== project.path && at.startsWith(project.path); at = dirname(at)) emptied.add(at)
  }
  // Only folders a copy was alone in go with it (its parts' folder); the folder it sat in holds the new one.
  await removeEmpty([...emptied])
  return { ok: true, value: { files: made.map((m) => m.path), folders: folders.map((f) => toPosix(relative(project.path, f))) } }
}

/** Takes files back (to the trash) with the `folders` made for them, when empty. Files already gone are fine. */
export async function removeFiles(paths: unknown, folders: unknown, origin: unknown = null): Promise<Result<null>> {
  const project = getCurrentProject()
  if (!project) return fail('Open a project first.')
  if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string') || !Array.isArray(folders) || !folders.every((p) => typeof p === 'string')) return fail('Invalid list of files.')
  const errors: string[] = []
  for (const path of paths as string[]) {
    const target = resolveInProject(path)
    fresh.delete(freshKey(project.path, path))
    if (!target || !(await stat(target).then((s) => s.isFile(), () => false))) continue
    const result = await trashProjectFile(path, origin)
    if (!result.ok) errors.push(`${path}: ${result.error}`)
  }
  await removeEmpty((folders as string[]).map((f) => resolveInProject(f)).filter((f): f is string => f !== null && f !== project.path))
  return errors.length ? fail(errors.slice(0, 3).join('\n')) : { ok: true, value: null }
}
