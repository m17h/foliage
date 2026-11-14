/**
 * Importing files from the user's computer into the open project (Assets
 * panel: Import…, and files dragged in from the file manager).
 *
 * Every copy lands inside the open project (through `resolveInProject`),
 * never replaces anything (a taken name becomes "name 2.png") and appears all
 * at once: it is copied to a temporary sibling and then linked into place.
 * Files already inside the project are not copied again. Folders are refused
 * for now; the user can import the files inside them.
 */
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, link, lstat, mkdir, realpath, rename, rm, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path'
import type { ImportFileResult, ImportResult, Result } from '@shared/project'
import { IMPORT_LIMITS } from '@shared/project'
import { getCurrentProject } from './state'
import { resolveInProject } from './service'

const INVALID_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g
const RESERVED = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/i
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
const toPosix = (path: string) => path.split(sep).join('/')

/** A file name that is safe on every platform: no path characters, no trailing dots or spaces, no reserved device names. */
export function safeFileName(name: string): string {
  let clean = name.replace(INVALID_NAME_CHARS, '_').replace(/[. ]+$/, '').trim()
  const ext = extname(clean)
  const stem = clean.slice(0, clean.length - ext.length)
  if (!stem || RESERVED.test(stem)) clean = `${stem || 'file'}_${ext}`.replace(/_$/, '') || 'file'
  // Leave room for " 99" and the folder path.
  if (clean.length > 120) clean = clean.slice(0, 120 - ext.length) + ext
  return clean || 'file'
}

/** "hero.png" -> "hero 2.png", "hero 3.png", ... (n >= 2). */
export function numberedName(name: string, n: number): string {
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  return `${stem} ${n}${ext}`
}

const inside = (root: string, path: string) => {
  const rel = relative(root, path)
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
}

/**
 * Places `temp` at the first free name in `folder`, never replacing a file:
 * a hard link fails when the name is taken (and makes the file appear whole);
 * on file systems without hard links, a rename after checking the name.
 */
export async function placeWithoutOverwrite(temp: string, folder: string, name: string): Promise<string> {
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? name : numberedName(name, n)
    const target = join(folder, candidate)
    try {
      await link(temp, target)
      await rm(temp, { force: true })
      return candidate
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'EEXIST') continue
      if (!['EPERM', 'ENOTSUP', 'EXDEV', 'ENOSYS', 'EACCES'].includes(code ?? '')) throw err
      // No hard links here (FAT, some network drives): check, then rename.
      const taken = await lstat(target).then(() => true, () => false)
      if (taken) continue
      await rename(temp, target)
      return candidate
    }
  }
  throw new Error('Too many files with this name already.')
}

/**
 * Copies files (absolute paths on this computer) into a folder of the open
 * project (project-relative, created if missing). Fails as a whole only when
 * nothing can be imported (no project, a bad folder, over the limits);
 * otherwise reports each file.
 */
export async function importFiles(sources: unknown, folder: unknown): Promise<Result<ImportResult>> {
  const project = getCurrentProject()
  if (!project) return fail('Open a project first.')
  if (!Array.isArray(sources) || !sources.every((s) => typeof s === 'string') || typeof folder !== 'string') return fail('Invalid import request.')
  const unique = [...new Set(sources as string[])]
  if (unique.length === 0) return fail('No files to import.')
  if (unique.length > IMPORT_LIMITS.maxFiles) {
    return fail(`That is ${unique.length} files; up to ${IMPORT_LIMITS.maxFiles} can be imported at once. Import them in smaller groups.`)
  }

  const folderPath = folder === '' ? project.path : resolveInProject(folder)
  if (!folderPath) return fail('That folder is outside the project.')
  const root = await realpath(project.path).catch(() => project.path)

  // Check everything first: sizes against the limits, folders, missing files.
  const checked: { source: string; size: number; error?: string; existing?: string }[] = []
  let total = 0
  for (const source of unique) {
    if (!source || source.includes('\0') || !isAbsolute(source)) {
      checked.push({ source, size: 0, error: 'This is not a file on this computer.' })
      continue
    }
    try {
      const info = await stat(source)
      if (info.isDirectory()) {
        checked.push({ source, size: 0, error: 'Folders can’t be imported yet. Open the folder and import the files inside it.' })
        continue
      }
      if (!info.isFile()) {
        checked.push({ source, size: 0, error: 'This is not a regular file.' })
        continue
      }
      const real = await realpath(source)
      if (inside(root, real)) {
        // Already part of the project: point at it instead of making a second copy.
        checked.push({ source, size: 0, existing: toPosix(relative(root, real)) })
        continue
      }
      if (info.size > IMPORT_LIMITS.maxFileBytes) {
        checked.push({ source, size: 0, error: `Too large (${Math.ceil(info.size / 1048576)} MB). Files up to ${IMPORT_LIMITS.maxFileBytes / 1048576} MB can be imported.` })
        continue
      }
      total += info.size
      checked.push({ source, size: info.size })
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      checked.push({ source, size: 0, error: code === 'ENOENT' ? 'The file no longer exists.' : `Could not read the file: ${message(err)}` })
    }
  }
  if (total > IMPORT_LIMITS.maxTotalBytes) {
    return fail(`Together these files are ${Math.ceil(total / 1048576)} MB; up to ${IMPORT_LIMITS.maxTotalBytes / 1048576} MB can be imported at once. Import them in smaller groups.`)
  }

  // Only now that the request is acceptable: the folder (created when missing).
  if (checked.some((item) => !item.error && item.existing === undefined)) {
    try {
      await mkdir(folderPath, { recursive: true })
      if (!(await stat(folderPath)).isDirectory()) return fail(`"${folder}" is a file, not a folder.`)
    } catch (err) {
      return fail(`Could not open the folder "${folder}": ${message(err)}`)
    }
  }

  const files: ImportFileResult[] = []
  for (const item of checked) {
    const name = basename(item.source)
    if (item.error) {
      files.push({ source: item.source, name, ok: false, error: item.error })
      continue
    }
    if (item.existing !== undefined) {
      files.push({ source: item.source, name, ok: true, path: item.existing, alreadyInProject: true })
      continue
    }
    const fileName = safeFileName(name)
    const temp = join(folderPath, `${fileName}.${randomBytes(8).toString('hex')}.tmp`)
    try {
      if (getCurrentProject() !== project) throw new Error('The project was closed during the import.')
      await copyFile(item.source, temp, constants.COPYFILE_EXCL)
      const placed = await placeWithoutOverwrite(temp, folderPath, fileName)
      const relativePath = toPosix(relative(project.path, join(folderPath, placed)))
      files.push({ source: item.source, name, ok: true, path: relativePath })
    } catch (err) {
      await rm(temp, { force: true }).catch(() => undefined)
      files.push({ source: item.source, name, ok: false, error: `Could not copy the file: ${message(err)}` })
    }
  }
  return { ok: true, value: { folder: toPosix(relative(project.path, folderPath)), files } }
}
