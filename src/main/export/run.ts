/**
 * Export game: the steps, in order. No Electron imports here; index.ts
 * supplies what needs Electron (the icon converter, the editor flush).
 *
 *   <folder>/
 *     <Name>/                 Windows/Linux: Electron + resources/app (the game), README.txt
 *     <Name>.app              macOS
 *     <Name> (Windows).zip    the same, zipped, to send to a friend
 *     web/                    also available on its own, without the desktop files
 *     <Name> (Web).zip        web/ contents with index.html at the root
 *     README.txt
 *     CREDITS.txt             who recorded the instruments in the music (also beside the program and in web/)
 *
 * The game itself is `resources/app/game/`: index.html, game.js,
 * engine/<chunk>.js (code loaded on first use: 3D navigation, only when the
 * game has a 3D scene; the model simplifier), project/<files>,
 * engine/decoders/*, engine/motion-packs/<id>/<file>.
 */
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFile, cp, lstat, mkdir, readdir, readFile, readlink, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { exportFolderName, gameNameProblem, platformLabel, type ExportOptions, type ExportPlatform, type ExportProgress, type ExportResult, type ExportStep } from '@shared/export'
import type { BuildMessage } from '@shared/play'
import type { ProjectInfo } from '@shared/project'
import type { EnginePaths } from '../game/engine-paths'
import { DECODER_NAMES, decoderFile } from '../game/decoders'
import { isInside } from '../game/resolve'
import { buildExportBundle } from './bundle'
import { collectProjectFiles, readCorpus } from './collect'
import { ensureGameId } from './game-id'
import { bundleId, exportIndexHtml, exportReadme, gameSavesProgress, patchInfoPlist, servedFileList, shellConfig, shellPackageJson } from './manifest'
import { findPackRefs, needsModelDecoders, planExport, skippedNote } from './plan'
import { gameExecutableName, keepRuntimeFile, type RuntimeSource } from './runtime-files'
import { compileShell } from './shell-source'
import { brandWindowsExe } from './exe-resources'
import { buildIcns, buildIco, defaultIconPngs, ICNS_SIZES, ICO_SIZES, type SizedPng } from './icons'
import { listForZip, writeZip } from './zip-writer'
import { SONG_ROUTE } from '@shared/music/rendered'
import { isProgram } from '@shared/program/format'
import { isSoundPath } from '@shared/sound/format'
import { CREDITS_FILE, creditsText, type SoundSource } from '@shared/music/sources'
import { readSongRender } from '../music/song-cache'

const run = promisify(execFile)

/** Marks a folder as made by Export game, so exporting again may replace it. */
export const EXPORT_MARKER = '.foliage-export'

export interface ExportDeps {
  project: ProjectInfo
  engine: EnginePaths | null
  runtime: RuntimeSource | null
  platform: ExportPlatform
  documentsDir: string
  /** Writes the editor's unsaved edits to disk; resolves when done (or gave up), with why some could not be written. */
  flushEditor?: () => Promise<string | null | void>
  /** Reads a motion pack file (rejects when it is not there). */
  readPackFile?: (id: string, file: string) => Promise<Uint8Array>
  /** Files of a motion pack that are always carried with it (its license). */
  packExtras?: (id: string) => Promise<string[]>
  /** A project image as square PNGs of the given sizes, or null when it is not an image. */
  iconPngs?: (absolutePath: string, sizes: readonly number[]) => SizedPng[] | null
  /** The local preview may only read these exact game files. */
  onWebBuilt?: (folder: string, files: readonly string[]) => void
  onProgress?: (progress: ExportProgress) => void
  now?: () => number
}

/** "file.ts:3:5: text" for a build message, in plain words. */
export function describeBuildMessage(message: BuildMessage): string {
  const where = message.file ? `${message.file}${message.line ? ` line ${message.line}` : ''}: ` : ''
  return `${where}${message.text}`
}

/** The default game name: the project's name, without characters a program name cannot have. */
export function defaultGameName(projectName: string): string {
  const cleaned = projectName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|[. ]+$/g, '')
  return gameNameProblem(cleaned) ? 'My Game' : cleaned
}

export function defaultExportFolder(documentsDir: string, name: string): string {
  return join(documentsDir, 'Foliage Exports', name)
}

/** Every size the icons are made in (Windows .ico, macOS .icns, the window). */
const ICON_SIZES = [...new Set<number>([...ICO_SIZES, ...ICNS_SIZES])].sort((a, b) => a - b)
const ICON_CANDIDATES = ['icon.png', 'assets/icon.png', 'icon.jpg', 'assets/icon.jpg', 'icon.webp', 'assets/icon.webp']

const isSongFile = (path: string): boolean => path.toLowerCase().endsWith('.song.json')

class ExportError extends Error {}

async function folderSize(path: string): Promise<number> {
  const info = await lstat(path)
  if (!info.isDirectory()) return info.size
  let total = 0
  for (const entry of await readdir(path)) total += await folderSize(join(path, entry))
  return total
}

/** Copies the runtime folder with the files keepRuntimeFile allows; links are copied as links (macOS frameworks). */
async function copyRuntime(source: RuntimeSource, target: string, platform: ExportPlatform, onBytes: (bytes: number) => void): Promise<void> {
  let copied = 0
  const walk = async (from: string, to: string, rel: string): Promise<void> => {
    const entries = await readdir(from, { withFileTypes: true })
    await mkdir(to, { recursive: true })
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      if (!keepRuntimeFile(childRel, platform, source.executable)) continue
      const src = join(from, entry.name)
      const dst = join(to, entry.name)
      if (entry.isSymbolicLink()) await symlink(await readlink(src), dst)
      else if (entry.isDirectory()) await walk(src, dst, childRel)
      else if (entry.isFile()) {
        await copyFile(src, dst)
        copied += (await stat(dst)).size
        onBytes(copied)
      }
    }
  }
  await walk(source.dir, target, '')
}

export async function exportGame(options: ExportOptions, deps: ExportDeps): Promise<ExportResult> {
  const now = deps.now ?? Date.now
  const started = now()
  const report = (step: ExportStep, message: string, fraction: number) => deps.onProgress?.({ step, message, fraction: Math.max(0, Math.min(1, fraction)) })
  const { project, platform } = deps
  const label = platformLabel(platform)
  const name = (options.name ?? '').trim() || defaultGameName(project.name)
  const nameProblem = gameNameProblem(name)
  if (nameProblem) return { ok: false, error: nameProblem }
  const webOnly = options.webOnly === true
  const web = webOnly || options.web === true
  const zip = options.zip !== false
  if (!webOnly && web && platform !== 'darwin' && name.toLowerCase() === 'web') {
    return { ok: false, error: 'The web version uses a folder called "web". Choose another game name or export each version separately.' }
  }
  const chosen = options.folder?.trim() || defaultExportFolder(deps.documentsDir, exportFolderName(name, webOnly))
  if (!/^(?:[a-zA-Z]:[\\/]|[\\/])/.test(chosen)) return { ok: false, error: 'Choose a full folder path to export to.' }
  const folder = resolve(chosen)
  if (isInside(project.path, folder)) return { ok: false, error: 'Choose a folder outside the project: an export inside the project would end up in the next export.' }
  if (dirname(folder) === folder) return { ok: false, error: 'Choose a folder, not the top of a drive.' }
  if (isInside(folder, project.path)) return { ok: false, error: 'Choose a folder that does not contain the project.' }
  if (!deps.engine) return { ok: false, error: 'The engine files were not found, so the game cannot be built. Reinstalling Foliage should fix this.' }
  if (!webOnly && !deps.runtime) return { ok: false, error: `The program files for ${label} were not found, so the game cannot be packaged.` }

  // Never replace a folder this feature did not make.
  const existing = await readdir(folder).catch(() => null)
  if (existing && existing.length > 0 && !existing.includes(EXPORT_MARKER)) {
    return { ok: false, error: `The folder "${folder}" already has other files in it. Choose an empty folder or another name.` }
  }

  const staging = join(dirname(folder), `.${basename(folder)}.exporting-${randomBytes(4).toString('hex')}`)
  try {
    report('saving', 'Saving your latest changes…', 0.01)
    const unsaved = await deps.flushEditor?.()
    // The game must not be exported without what the user sees.
    if (unsaved) throw new ExportError(unsaved)

    report('building', 'Building the game’s code…', 0.05)
    // The game's own id (made once, kept in the project): its players' saves survive the next export.
    const gameId = await ensureGameId(project.path)
    const collected = await collectProjectFiles(project.path)
    const bundle = await buildExportBundle({ projectFiles: collected.files, projectRoot: project.path, projectName: project.name, mainScene: project.manifest.mainScene, engine: deps.engine, gameId: gameId.id })
    if (!bundle.ok || bundle.js === null) {
      const first = bundle.errors[0]
      const more = bundle.errors.length > 1 ? ` (and ${bundle.errors.length - 1} more)` : ''
      throw new ExportError(`The game's code has an error: ${first ? describeBuildMessage(first) : 'it could not be built'}${more}. Fix it, then export again.`)
    }

    report('collecting', 'Choosing the files the game needs…', 0.25)
    const webChecks = web ? await import('./web-checks') : undefined
    const checks = webChecks ? new webChecks.WebChecks(bundle.codeFiles) : undefined
    const corpus = await readCorpus(collected.files, [], checks)
    const plan = planExport(collected.files, corpus)
    const byPath = new Map(collected.files.map((f) => [f.path, f]))
    const mainScene = project.manifest.mainScene
    if (!plan.included.some((f) => f.path === mainScene)) {
      throw new ExportError(`The game's first scene (${mainScene}) is missing, so there is nothing to start. Open the scene the game starts in and save it, then export again.`)
    }
    const notes = checks?.notes(plan.included) ?? []
    const skippedLine = skippedNote(plan.skipped)
    if (skippedLine) notes.push(skippedLine)
    if (collected.truncated) notes.push('The project has a very large number of files; only the first 20,000 were looked at.')
    const packs = findPackRefs(corpus)

    // --- where things go
    const exe = gameExecutableName(name, platform)
    const appRoot = join(staging, platform === 'darwin' ? exe : name)
    const appDir = platform === 'darwin' ? join(appRoot, 'Contents', 'Resources', 'app') : join(appRoot, 'resources', 'app')
    const webDir = join(staging, 'web')
    const gameDir = webOnly ? webDir : join(appDir, 'game')
    const served: string[] = []
    const put = async (rel: string, data: string | Uint8Array) => {
      const target = join(gameDir, ...rel.split('/'))
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, data)
      served.push(rel)
    }

    await mkdir(dirname(folder), { recursive: true })
    if (!webOnly && deps.runtime) {
      report('copying', `Copying the ${label} program files…`, 0.3)
      const runtimeBytes = await folderSize(deps.runtime.dir).catch(() => 1)
      await copyRuntime(deps.runtime, appRoot, platform, (bytes) => report('copying', `Copying the ${label} program files…`, 0.3 + 0.35 * Math.min(1, bytes / runtimeBytes)))
      if (platform !== 'darwin' && deps.runtime.executable !== exe) await rename(join(appRoot, deps.runtime.executable), join(appRoot, exe))
    }

    report('copying', 'Copying the game’s files…', 0.66)
    await put('index.html', exportIndexHtml(name))
    await put('game.js', bundle.js)
    // Code loaded on first use. 3D navigation (Recast, about 1 MB) only when a scene is 3D: 2D games route on their grid.
    const has3d = await hasScene3d(plan.included.map((f) => byPath.get(f.path)!))
    for (const chunk of bundle.chunks) if (has3d || !chunk.navigationOnly) await put(chunk.path, chunk.text)
    let projectBytes = 0
    for (const file of plan.included) {
      const source = byPath.get(file.path)!
      const target = join(gameDir, 'project', ...file.path.split('/'))
      await mkdir(dirname(target), { recursive: true })
      await copyFile(source.absolute, target)
      served.push(`project/${file.path}`)
      projectBytes += file.size
    }
    // Songs, and sounds made by a program, play as the audio the editor rendered from them.
    const unrendered: string[] = []
    const heard: { name: string; sources: SoundSource[] }[] = []
    for (const file of plan.included) {
      if (!isSongFile(file.path) && !(isSoundPath(file.path) && (await isMadeByProgram(byPath.get(file.path)!.absolute)))) continue
      const song = await readSongRender(project.path, file.path)
      if (!song?.fresh) unrendered.push(file.path)
      if (song) heard.push(song)
      for (const part of song?.files ?? []) await put(`${SONG_ROUTE}/${part.name}`, await readFile(part.absolute))
    }
    if (unrendered.length) notes.push(`${unrendered.length === 1 ? 'A song or sound was' : `${unrendered.length} songs or sounds were`} not ready and may be silent or out of date in this export (${unrendered.slice(0, 3).join(', ')}${unrendered.length > 3 ? ', …' : ''}). Open the Sounds page, check them, then export again.`)
    // Whoever recorded the instruments is named beside the game, in every version of it.
    const credits = creditsText(name, heard)
    if (credits) {
      await put(CREDITS_FILE, credits)
      if (heard.some((song) => song.sources.some((s) => s.credit))) notes.push(`The game plays recordings that must be credited: keep ${CREDITS_FILE} with the game, or show its lines in the game's credits.`)
    }
    if (needsModelDecoders(plan.included.map((f) => f.path), packs)) {
      for (const decoder of DECODER_NAMES) {
        const file = decoderFile(decoder, deps.engine.nodeModulesDir)
        if (!file) continue
        const bytes = await readFile(file.path).catch(() => null)
        if (bytes) await put(`engine/decoders/${decoder}`, bytes)
      }
    }
    const missingPacks: string[] = []
    const packIds = new Set<string>()
    for (const ref of packs) {
      const bytes = await deps.readPackFile?.(ref.id, ref.file).catch(() => null)
      if (!bytes) {
        missingPacks.push(`${ref.id}/${ref.file}`)
        continue
      }
      await put(`engine/motion-packs/${ref.id}/${ref.file}`, bytes)
      packIds.add(ref.id)
    }
    for (const id of packIds) {
      for (const extra of (await deps.packExtras?.(id).catch(() => [])) ?? []) {
        const bytes = await deps.readPackFile?.(id, extra).catch(() => null)
        if (bytes) await put(`engine/motion-packs/${id}/${extra}`, bytes)
      }
    }
    if (missingPacks.length) notes.push(`Some animations come from motion packs that are not installed here (${missingPacks.slice(0, 3).join(', ')}${missingPacks.length > 3 ? ', …' : ''}); characters that use them keep their own moves.`)

    const saves = gameSavesProgress(corpus)
    const readme = exportReadme(name, platform, { web, webOnly, zip, saves })
    if (!webOnly) {
      // --- the program around the game
      // The project's icon (or the neutral one) for the window, the program file and the macOS app.
      report('copying', 'Setting the program’s icon and name…', 0.67)
      let images: SizedPng[] | null = null
      for (const candidate of ICON_CANDIDATES) {
        const file = byPath.get(candidate)
        images = file ? deps.iconPngs?.(file.absolute, ICON_SIZES) ?? null : null
        if (images && ICON_SIZES.every((size) => images!.some((image) => image.size === size))) break
        images = null
      }
      if (!images) images = defaultIconPngs(ICON_SIZES)
      const pick = (sizes: readonly number[]) => images!.filter((image) => sizes.includes(image.size))
      await writeFile(join(appDir, 'icon.png'), pick([256])[0]!.png)
      const icon = 'icon.png'
      if (platform === 'win32') {
        await brandWindowsExe(join(appRoot, exe), { name, ico: buildIco(pick(ICO_SIZES)) })
          .catch(() => notes.push('The program file keeps the standard icon: its icon and name could not be changed.'))
      } else if (platform === 'darwin') {
        await writeFile(join(appRoot, 'Contents', 'Resources', 'icon.icns'), buildIcns(pick(ICNS_SIZES)))
      }
      await writeFile(join(appDir, 'main.js'), await compileShell())
      await writeFile(join(appDir, 'package.json'), shellPackageJson(name))
      await writeFile(join(appDir, 'game.json'), `${JSON.stringify(shellConfig(name, icon), null, 2)}\n`)
      await writeFile(join(appDir, 'files.json'), servedFileList(served))
      if (platform === 'darwin') {
        const plistPath = join(appRoot, 'Contents', 'Info.plist')
        await writeFile(plistPath, patchInfoPlist(await readFile(plistPath, 'utf8'), { name, bundleId: bundleId(name), iconFile: 'icon.icns' }))
        // Changing Info.plist breaks Electron's signature; sign again for this Mac (ad hoc).
        await run('codesign', ['--force', '--deep', '--sign', '-', appRoot]).catch(() => notes.push('The app could not be signed for this Mac; macOS may refuse to open it.'))
      } else {
        await writeFile(join(appRoot, 'README.txt'), exportReadme(name, platform, { saves }))
      }
    }
    await writeFile(join(staging, 'README.txt'), readme)
    if (credits) {
      await writeFile(join(staging, CREDITS_FILE), credits)
      if (!webOnly && platform !== 'darwin') await writeFile(join(appRoot, CREDITS_FILE), credits)
    }
    await writeFile(join(staging, EXPORT_MARKER), `Made by Foliage's Export game. Exporting again replaces this folder.\n`)

    const webFolder = web ? join(folder, 'web') : null
    let webBytes: number | null = null
    let webZipPath: string | null = null
    let webZipBytes: number | null = null
    if (webChecks) {
      report('web', 'Preparing the web version…', 0.68)
      if (!webOnly) await cp(gameDir, webDir, { recursive: true })
      const entries = await listForZip(webDir, '')
      const upload = webChecks.measureWebUpload(entries)
      webBytes = upload.bytes
      notes.push(...upload.notes)
      if (zip) {
        const zipName = `${name} (Web).zip`
        const stagedZip = join(staging, zipName)
        const total = Math.max(1, webBytes)
        await writeZip(stagedZip, entries, (bytes) =>
          report('zipping', 'Making the web ZIP for upload…', 0.68 + (webOnly ? 0.3 : 0.02) * Math.min(1, bytes / total)))
        webZipBytes = (await stat(stagedZip)).size
        webZipPath = join(folder, zipName)
      }
    }

    let zipPath: string | null = null
    let zipBytes: number | null = null
    const appBytes = webOnly ? 0 : await folderSize(appRoot)
    if (!webOnly && zip) {
      const zipName = `${name} (${label}).zip`
      const stagedZip = join(staging, zipName)
      report('zipping', 'Making the .zip to send…', 0.7)
      if (platform === 'darwin') {
        await run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', appRoot, stagedZip])
      } else {
        await writeZip(stagedZip, await listForZip(appRoot, name), (bytes) => report('zipping', 'Making the .zip to send…', 0.7 + 0.28 * Math.min(1, bytes / appBytes)))
      }
      zipBytes = (await stat(stagedZip)).size
      zipPath = join(folder, zipName)
    }

    // --- swap the finished export in
    report('done', 'Finishing…', 0.99)
    await rm(folder, { recursive: true, force: true })
    await renameWithRetry(staging, folder)
    const finalApp = join(folder, platform === 'darwin' ? exe : name)
    const summary = {
      name,
      platform,
      platformLabel: label,
      folder,
      program: webOnly ? null : platform === 'darwin' ? finalApp : join(finalApp, exe),
      appPath: webOnly ? null : finalApp,
      zipPath,
      webFolder,
      webBytes,
      webZipPath,
      webZipBytes,
      appBytes,
      zipBytes,
      projectFiles: plan.included.length,
      projectBytes,
      codeBytes: Buffer.byteLength(bundle.js),
      notes,
      durationMs: Math.max(0, Math.round(now() - started)),
    }
    if (webFolder) deps.onWebBuilt?.(webFolder, served)
    report('done', 'Done.', 1)
    return { ok: true, summary }
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    if (error instanceof ExportError) return { ok: false, error: error.message }
    return { ok: false, error: `The export could not be finished: ${plainError(error)}` }
  }
}

/** True when any of the files is a scene that is not 2D (scenes default to 3D; an unreadable scene counts as 3D). */
export async function hasScene3d(files: readonly { path: string; absolute: string }[]): Promise<boolean> {
  for (const file of files) {
    if (!file.path.endsWith('.scene.json')) continue
    try {
      const doc = JSON.parse(await readFile(file.absolute, 'utf8')) as { mode?: unknown }
      if (doc.mode !== '2d') return true
    } catch {
      return true
    }
  }
  return false
}

/** Sounds of a recipe are made by the game itself, so only those a program made have audio to carry. */
async function isMadeByProgram(absolute: string): Promise<boolean> {
  try {
    return isProgram(JSON.parse(await readFile(absolute, 'utf8')))
  } catch {
    return false
  }
}

/** Windows may hold a just-written folder for a moment (indexing, antivirus): try the rename a few times. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const code = (error as { code?: string }).code
      if (attempt >= 8 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw error
      await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)))
    }
  }
}

/** File system errors in plain words. */
export function plainError(error: unknown): string {
  const code = (error as { code?: string } | null)?.code
  const path = (error as { path?: string } | null)?.path
  const where = path ? ` (${path.split(sep).slice(-2).join(sep)})` : ''
  switch (code) {
    case 'ENOSPC': return 'the disk is full. Free some space and try again.'
    case 'EACCES':
    case 'EPERM': return `a file could not be written${where}. Is the folder read-only, or is the game still running from it? Close it and try again.`
    case 'EBUSY': return `a file is in use${where}. If the exported game is running, close it and try again.`
    case 'ENAMETOOLONG': return 'a file path is too long. Choose a folder with a shorter path.'
    default: return error instanceof Error ? error.message : String(error)
  }
}

/** For tests: the folder an export's game files are in. */
export function gameFolderOf(appPath: string, platform: ExportPlatform): string {
  return platform === 'darwin' ? join(appPath, 'Contents', 'Resources', 'app', 'game') : join(appPath, 'resources', 'app', 'game')
}
