/**
 * My effects in the main process (store.ts): where they live, saving the open
 * project's effect there, using one in the project, renaming, removing,
 * showing the folder, and effect packages (`.effect` files) out of and into
 * the project or My effects. IPC channels `myEffects:*`; Assets' Import and
 * drops bring `.effect` files in through `importEffectPackageFile`.
 */
import { app, dialog, shell } from 'electron'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Result } from '../../shared/project'
import { isBuiltinEffect } from '../../shared/effects/format'
import { builtinEffectSource } from '../../shared/effects/library'
import { base64ToBytes } from '../../shared/pixel/base64'
import { isSoundRender } from '../../shared/program/rendered'
import {
  EFFECT_PACKAGE_SUFFIX,
  effectPackageText,
  packEffect,
  PACKAGE_LIMITS,
  readEffectPackage,
  useEffectPackage,
  type EffectPackage,
  type PackageFile,
} from '../../shared/effects/package'
import type { MyEffectClash, MyEffectExportRequest, MyEffectImportRequest, MyEffectImportResult, MyEffectPreview, MyEffectSaveRequest, MyEffectSaveResult, MyEffectUseResult } from '../../shared/effects/my-effects'
import { getMainWindow, handle } from '../context'
import { DEV_SEAMS } from '../dev-seams'
import { projectFiles } from '../motion'
import { readSongRender } from '../music/song-cache'
import { getCurrentProject } from '../project/state'
import { MyEffectsStore } from './store'

let store: MyEffectsStore | null = null

/** The folder: `<user data>/my-effects` (automation may point it elsewhere with FOLIAGE_MY_EFFECTS). */
export function myEffectsStore(): MyEffectsStore {
  const override = DEV_SEAMS && !app.isPackaged ? process.env.FOLIAGE_MY_EFFECTS : undefined
  store ??= new MyEffectsStore(override || join(app.getPath('userData'), 'my-effects'))
  return store
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const fail = (error: unknown): Result<never> => ({ ok: false, error: message(error) })
const clashChoice = (value: unknown): MyEffectClash => (value === 'replace' || value === 'keep-both' ? value : 'ask')
const thumbnailOf = (value: unknown): Uint8Array | null => {
  if (typeof value !== 'string' || !value || value.length > PACKAGE_LIMITS.thumbnailBytes * 1.4) return null
  try {
    return base64ToBytes(value.replace(/^data:image\/png;base64,/, ''))
  } catch {
    return null
  }
}

/** The takes of a one-shot made by a program, as last rendered. A loop needs its code to go round cleanly, so it has none here. */
async function madeSound(root: string, path: string): Promise<PackageFile[] | null> {
  const ready = await readSongRender(root, path)
  if (!ready || !isSoundRender(ready.render) || ready.render.loop) return null
  const { takes, live } = ready.render
  const doc = JSON.parse(await readFile(join(root, ...path.split('/')), 'utf8')) as { sliders?: Record<string, { value?: number }> }
  const value = live ? (doc.sliders?.[live.slider]?.value ?? live.min) : 0
  const stem = (path.split('/').pop() ?? path).replace(/\.sound\.json$/i, '')
  return Promise.all(
    takes.map(async (steps, i) => {
      const name = steps[live ? Math.round(((value - live.min) / (live.max - live.min)) * (steps.length - 1)) : 0]!
      return { path: `${stem}-${i + 1}.ogg`, bytes: await readFile(ready.files.find((f) => f.name === name)!.absolute) }
    }),
  )
}

/** A built-in or a project effect, with its files, as a package. */
export async function packRef(ref: string, thumbnail: Uint8Array | null = null): Promise<{ pkg: EffectPackage; missing: string[]; source: { project: string; path: string } | null }> {
  if (isBuiltinEffect(ref)) {
    const raw = builtinEffectSource(ref.slice(8))
    if (!raw) throw new Error(`There is no built-in effect "${ref}".`)
    return { ...(await packEffect(raw, async () => null, { thumbnail })), source: null }
  }
  const project = getCurrentProject()
  if (!project) throw new Error('Open a project first.')
  const bytes = await projectFiles.read(ref)
  if (!bytes) throw new Error(`The effect "${ref}" was not found.`)
  let raw: unknown
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new Error(`The effect "${ref}" is not readable JSON.`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`"${ref}" is not an effect.`)
  return { ...(await packEffect(raw as Record<string, unknown>, (path) => projectFiles.read(path), { thumbnail, madeSound: (path) => madeSound(project.path, path) })), source: { project: project.name, path: ref } }
}

export async function saveToMyEffects(request: MyEffectSaveRequest): Promise<Result<MyEffectSaveResult>> {
  try {
    const { pkg, missing, source } = await packRef(String(request.ref ?? ''), thumbnailOf(request.thumbnail))
    const outcome = await myEffectsStore().save(pkg, { source, onClash: clashChoice(request.onClash) })
    return ok('clash' in outcome ? outcome : { ...outcome, missing })
  } catch (error) {
    return fail(error)
  }
}

/** Copies a package into the open project (effects/<name>.effect.json and effects/<name>/...). */
async function putInProject(pkg: EffectPackage): Promise<{ path: string; reused: boolean; written: string[] }> {
  if (!getCurrentProject()) throw new Error('Open a project first.')
  return useEffectPackage(pkg, projectFiles)
}

export async function useMyEffect(id: string): Promise<Result<MyEffectUseResult>> {
  try {
    const pkg = await myEffectsStore().read(String(id))
    const used = await putInProject(pkg)
    return ok({ path: used.path, reused: used.reused, name: pkg.name })
  } catch (error) {
    return fail(error)
  }
}

async function readPackageFile(path: string): Promise<EffectPackage> {
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) throw new Error('The file was not found.')
  if (info.size > PACKAGE_LIMITS.packageBytes) throw new Error(`It is too large (at most ${PACKAGE_LIMITS.packageBytes / 1048576} MB).`)
  const result = readEffectPackage(await readFile(path, 'utf8'))
  if (!result.ok) throw new Error(result.error)
  return result.pkg
}

export function isEffectPackagePath(path: string): boolean {
  return typeof path === 'string' && path.toLowerCase().endsWith(EFFECT_PACKAGE_SUFFIX)
}

/** An `.effect` file from this computer into the open project (Assets' Import and drops). */
export async function importEffectPackageFile(path: string): Promise<Result<MyEffectUseResult>> {
  try {
    const pkg = await readPackageFile(path)
    const used = await putInProject(pkg)
    return ok({ path: used.path, reused: used.reused, name: pkg.name })
  } catch (error) {
    return fail(error)
  }
}

async function pickPackage(): Promise<string | null> {
  const window = getMainWindow()
  const options = { title: 'Import an effect', buttonLabel: 'Import', properties: ['openFile'] as Array<'openFile'>, filters: [{ name: 'Effect (.effect)', extensions: ['effect'] }] }
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

const safeFileStem = (name: string) => name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '').trim().slice(0, 80) || 'effect'

/** Writes an effect with its files as one `.effect` file where the person chooses. Null when they cancel. */
export async function exportEffect(request: MyEffectExportRequest): Promise<Result<{ path: string; missing: string[] } | null>> {
  try {
    let pkg: EffectPackage
    let missing: string[] = []
    if (request.id) pkg = await myEffectsStore().read(String(request.id))
    else {
      const packed = await packRef(String(request.ref ?? ''), thumbnailOf(request.thumbnail))
      pkg = packed.pkg
      missing = packed.missing
    }
    let target = DEV_SEAMS && !app.isPackaged && typeof request.to === 'string' && request.to ? request.to : null
    if (!target) {
      const window = getMainWindow()
      const options = { title: 'Export the effect', buttonLabel: 'Export', defaultPath: join(app.getPath('documents'), `${safeFileStem(pkg.name)}${EFFECT_PACKAGE_SUFFIX}`), filters: [{ name: 'Effect (.effect)', extensions: ['effect'] }] }
      const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return ok(null)
      target = result.filePath
    }
    if (!isEffectPackagePath(target)) target = `${target}${EFFECT_PACKAGE_SUFFIX}`
    await writeFile(target, effectPackageText(pkg))
    return ok({ path: target, missing })
  } catch (error) {
    return fail(error)
  }
}

export async function importEffect(request: MyEffectImportRequest): Promise<Result<MyEffectImportResult | null>> {
  try {
    const file = request.path || (await pickPackage())
    if (!file) return ok(null)
    const pkg = await readPackageFile(file)
    if (request.into === 'project') {
      const used = await putInProject(pkg)
      return ok({ into: 'project', path: used.path, reused: used.reused, name: pkg.name, file })
    }
    const outcome = await myEffectsStore().save(pkg, { source: null, onClash: clashChoice(request.onClash) })
    return ok('clash' in outcome ? { into: 'mine', clash: outcome.clash, file } : { into: 'mine', saved: outcome.saved, replaced: outcome.replaced, file })
  } catch (error) {
    return fail(`The effect could not be imported: ${message(error)}`)
  }
}

/** The saved effect's effect and files, for the picker's moving thumbnail. */
async function readForPreview(id: string): Promise<Result<MyEffectPreview>> {
  try {
    const pkg = await myEffectsStore().read(String(id))
    return ok({ effect: pkg.effect, files: pkg.files })
  } catch (error) {
    return fail(error)
  }
}

export function registerMyEffectsIpc(): void {
  handle('myEffects:list', () => myEffectsStore().list().catch(() => []))
  handle('myEffects:read', (id) => readForPreview(String(id)))
  handle('myEffects:save', (request) => saveToMyEffects({ ref: String(request?.ref ?? ''), thumbnail: request?.thumbnail ?? null, onClash: request?.onClash }))
  handle('myEffects:use', (id) => useMyEffect(String(id)))
  handle('myEffects:rename', async (id, name) => {
    try {
      return ok(await myEffectsStore().rename(String(id), String(name ?? '')))
    } catch (error) {
      return fail(error)
    }
  })
  handle('myEffects:remove', async (id) => {
    try {
      return ok({ token: await myEffectsStore().remove(String(id)) })
    } catch (error) {
      return fail(error)
    }
  })
  handle('myEffects:restore', async (token) => {
    try {
      return ok(await myEffectsStore().restore(String(token)))
    } catch (error) {
      return fail(error)
    }
  })
  handle('myEffects:setThumbnail', async (id, png) => {
    try {
      await myEffectsStore().setThumbnail(String(id), png instanceof Uint8Array ? png : new Uint8Array())
      return ok(null)
    } catch (error) {
      return fail(error)
    }
  })
  handle('myEffects:reveal', async (id) => {
    const s = myEffectsStore()
    await mkdir(s.dir, { recursive: true })
    if (typeof id === 'string' && id) {
      const info = await s.info(id).catch(() => null)
      if (info) {
        shell.showItemInFolder(join(s.folder(id), 'effect.json'))
        return
      }
    }
    await shell.openPath(s.dir)
  })
  handle('myEffects:export', (request) => exportEffect({ ref: request?.ref, id: request?.id, thumbnail: request?.thumbnail ?? null, to: request?.to }))
  handle('myEffects:import', (request) => importEffect({ path: typeof request?.path === 'string' ? request.path : null, into: request?.into === 'mine' ? 'mine' : 'project', onClash: request?.onClash }))
}

