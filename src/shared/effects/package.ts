/**
 * Effect packages (`*.effect`, format `foliage.effect-package`): one effect
 * with every file it needs (its pictures, a palette file, its sound) in a
 * single JSON file. People share effects with them (export, import in
 * Assets), and My effects keeps each saved effect in the same shape (in the
 * app's own data, src/main/my-effects), so it can be used in any project.
 *
 *   {
 *     "format": "foliage.effect-package", "version": 1,
 *     "name": "Coin burst",
 *     "effect": { "format": "foliage.effect", ... "render": { "picture": { "file": "files/coin.pixel.json" } } ... },
 *     "files": [{ "path": "files/coin.pixel.json", "data": "<base64>" }],
 *     "thumbnail": "<base64 PNG, optional>",
 *     "savedAt": "2026-12-09T10:00:00.000Z"
 *   }
 *
 * Inside a package every file is `files/<name>`: the effect names its files
 * that way, a sprite sheet names its image by file name (same folder), a
 * sound file names its audio files by package path. Using a package in a
 * project writes `effects/<name>.effect.json` and its files to
 * `effects/<name>/`, every path rewritten, never over a different file
 * (`useEffectPackage`), so the project stays whole on its own and exports
 * keep working.
 *
 * A package is untrusted data: `readEffectPackage` checks the effect with the
 * effect format's schema, allows only plain file names of the kinds an
 * effect uses (no folders, no "..", no drive letters, no device names),
 * insists every file the effect names is in the package, and limits sizes.
 */
import { z } from 'zod'
import { stringifyPretty } from '../scene'
import { isProgram, soundProgramFields } from '../program/format'
import { AUDIO_EXTENSIONS } from '../sound/format'
import { base64ToBytes, bytesToBase64 } from '../pixel/base64'
import { BUILTIN_PALETTES } from '../pixel/palettes'
import { effectSlug, isPlainObject, type EffectRaw } from './edit'
import { validateEffect } from './format'

export const EFFECT_PACKAGE_FORMAT = 'foliage.effect-package'
export const EFFECT_PACKAGE_VERSION = 1
export const EFFECT_PACKAGE_SUFFIX = '.effect'
/** Folder of a package's files (and of a saved effect's files in My effects). */
export const PACKAGE_FILES_DIR = 'files'

export const PACKAGE_LIMITS = {
  /** Files besides the effect. */
  files: 32,
  fileBytes: 8 * 1024 * 1024,
  totalBytes: 24 * 1024 * 1024,
  thumbnailBytes: 2 * 1024 * 1024,
  /** The package file itself (base64 makes files about a third bigger). */
  packageBytes: 40 * 1024 * 1024,
} as const

export interface PackageFile {
  /** `files/<name>`. */
  path: string
  bytes: Uint8Array
}

export interface EffectPackage {
  name: string
  /** The effect, naming its files by package path. */
  effect: EffectRaw
  files: PackageFile[]
  /** A still picture of it (PNG), when known. */
  thumbnail: Uint8Array | null
  savedAt: string | null
}

/** A saved effect in My effects, as the picker and Claude see it. */
export interface MyEffectInfo {
  id: string
  name: string
  description: string
  category: string
  /** Its tags and family (versions of one effect), for the picker's search and cards. */
  tags: string[]
  family: string | null
  /** Plays once (a hit) rather than again and again (a torch). */
  once: boolean
  savedAt: string
  /** Where it was saved from (a project's name and the effect's path there), when known. */
  source: { project: string; path: string } | null
  /** Files it brings besides the effect (pictures, palette, sound). */
  files: number
  thumbnail: boolean
}

// --- paths ------------------------------------------------------------------------------------

const AUDIO = AUDIO_EXTENSIONS.join('|')
/** Kinds of files an effect uses. */
const FILE_KIND = new RegExp(`\\.(pixel\\.json|sprite\\.json|pixelstyle\\.json|sound\\.json|png|jpe?g|webp|gif|${AUDIO})$`, 'i')
const NAME = /^[A-Za-z0-9_][A-Za-z0-9 _.()+-]{0,99}$/
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i

/** A file name that is safe as a package file on every platform (no folders, no "..", no device names). */
export function safePackageName(name: string): boolean {
  return typeof name === 'string' && NAME.test(name) && !name.includes('..') && !/[. ]$/.test(name) && !RESERVED.test(name) && FILE_KIND.test(name)
}

/** `files/<name>` with a safe name: the only paths a package holds. */
export function safePackagePath(path: string): boolean {
  if (typeof path !== 'string') return false
  const slash = path.indexOf('/')
  return slash > 0 && path.slice(0, slash) === PACKAGE_FILES_DIR && safePackageName(path.slice(slash + 1))
}

const baseName = (path: string) => path.replaceAll('\\', '/').split('/').pop() ?? path
const dirName = (path: string) => {
  const p = path.replaceAll('\\', '/')
  const i = p.lastIndexOf('/')
  return i < 0 ? '' : p.slice(0, i)
}

/** A project path from a folder and a path relative to it ("art", "../fx/a.png" -> "fx/a.png"); null when it leaves the project. */
export function joinProjectPath(folder: string, relative: string): string | null {
  const out: string[] = []
  for (const part of `${folder}/${relative}`.replaceAll('\\', '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!out.length) return null
      out.pop()
    } else out.push(part)
  }
  return out.length ? out.join('/') : null
}

/** The compound extension of a file an effect uses (".pixel.json", ".png"), or "". */
function kindOf(name: string): string {
  return FILE_KIND.exec(name)?.[0] ?? ''
}

/** A safe package name for a project file name ("Coin (big).PNG" stays, "con.png" -> "con-file.png", "a/b?.png" -> "b-.png"). */
function cleanName(name: string): string {
  const ext = kindOf(name).toLowerCase()
  let stem = name.slice(0, name.length - ext.length).replace(/[^A-Za-z0-9 _.()+-]/g, '-').replace(/\.{2,}/g, '.').replace(/^[^A-Za-z0-9_]+/, '').replace(/[. ]+$/, '').slice(0, 80)
  if (!stem || RESERVED.test(stem)) stem = `${stem || 'file'}-file`
  return `${stem}${ext}`
}

/** "coin.pixel.json" -> "coin-2.pixel.json". */
function numbered(name: string, n: number): string {
  const ext = kindOf(name)
  return `${name.slice(0, name.length - ext.length)}-${n}${ext}`
}

// --- what an effect reads -----------------------------------------------------------------------

const isAudioPath = (path: string) => new RegExp(`\\.(${AUDIO})$`, 'i').test(path)

/**
 * Each place in an effect's JSON that names a file: picture files, a palette
 * file, a sound (not a built-in). `set` writes a new path there (undefined
 * takes the setting away).
 */
function fileRefs(raw: EffectRaw): { path: string; set(next: string | undefined): void }[] {
  const out: { path: string; set(next: string | undefined): void }[] = []
  const emitters = Array.isArray(raw.emitters) ? raw.emitters : []
  for (const e of emitters) {
    const render = isPlainObject(e) && isPlainObject(e.render) ? e.render : null
    const picture = render && isPlainObject(render.picture) ? render.picture : null
    if (picture && typeof picture.file === 'string') {
      out.push({
        path: picture.file,
        set: (next) => {
          if (next === undefined) delete render!.picture
          else picture.file = next
        },
      })
    }
  }
  const pixel = isPlainObject(raw.pixel) ? raw.pixel : null
  if (pixel && typeof pixel.palette === 'string' && /\.(pixel|pixelstyle)\.json$/i.test(pixel.palette)) {
    out.push({
      path: pixel.palette,
      set: (next) => {
        if (next === undefined) delete pixel.palette
        else pixel.palette = next
      },
    })
  }
  if (typeof raw.sound === 'string' && !raw.sound.startsWith('builtin:') && (/\.sound\.json$/i.test(raw.sound) || isAudioPath(raw.sound))) {
    out.push({
      path: raw.sound,
      set: (next) => {
        if (next === undefined) delete raw.sound
        else raw.sound = next
      },
    })
  }
  return out
}

/** Project files an effect reads (pictures, palette file, sound), as written in it. */
export function effectFileRefs(raw: EffectRaw): string[] {
  return [...new Set(fileRefs(raw).map((r) => r.path))]
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const textBytes = (text: string) => new TextEncoder().encode(text)
const bytesText = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

function parseObject(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(bytesText(bytes))
    return isPlainObject(value) ? value : null
  } catch {
    return null
  }
}

/** The text an effect file is written with. */
export const effectFileText = (raw: EffectRaw) => `${stringifyPretty(raw)}\n`
const jsonText = (value: unknown) => `${stringifyPretty(value)}\n`

// --- packing ----------------------------------------------------------------------------------

export type ReadProjectFile = (path: string) => Promise<Uint8Array | null>

/**
 * An effect and the project files it reads, as a package: every file is
 * copied under `files/` (a sprite sheet with its image, a sound file with
 * its audio files, a palette style with its document) and every path in the
 * effect and in those files rewritten. Files that cannot be read are left
 * out and their setting taken away (a picture then shows its engine shape),
 * listed in `missing`. A package holds no code: a sound made by a program
 * comes as its audio (`madeSound`), and is missing when there is none. Throws when the effect itself is not valid.
 */
export async function packEffect(raw: EffectRaw, read: ReadProjectFile, options: { name?: string; thumbnail?: Uint8Array | null; savedAt?: string; madeSound?: (path: string) => Promise<PackageFile[] | null> } = {}): Promise<{ pkg: EffectPackage; missing: string[] }> {
  const checked = validateEffect(raw)
  if (!checked.ok) throw new Error(`The effect is not valid: ${checked.error}`)
  const effect = clone(raw)
  const files: PackageFile[] = []
  const missing: string[] = []
  const byProject = new Map<string, string | null>()
  const taken = new Set<string>()

  const claim = (projectPath: string): string => {
    const name = cleanName(baseName(projectPath))
    let candidate = name
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = numbered(name, n)
    taken.add(candidate.toLowerCase())
    return `${PACKAGE_FILES_DIR}/${candidate}`
  }
  const total = () => files.reduce((sum, f) => sum + f.bytes.byteLength, 0)
  const tooBig = (bytes: Uint8Array) => bytes.byteLength > PACKAGE_LIMITS.fileBytes || total() + bytes.byteLength > PACKAGE_LIMITS.totalBytes || files.length >= PACKAGE_LIMITS.files

  /** Copies one project file in (once), returns its package path, or null when it cannot be read. */
  const add = async (projectPath: string): Promise<string | null> => {
    if (byProject.has(projectPath)) return byProject.get(projectPath)!
    byProject.set(projectPath, null)
    if (!FILE_KIND.test(projectPath)) {
      missing.push(projectPath)
      return null
    }
    let bytes = await read(projectPath).catch(() => null)
    if (!bytes || tooBig(bytes)) {
      missing.push(projectPath)
      return null
    }
    const program = /\.sound\.json$/i.test(projectPath) ? parseObject(bytes) : null
    const made = isProgram(program) ? ((await options.madeSound?.(projectPath)) ?? []) : null
    if (made && (!made.length || made.some((f) => tooBig(f.bytes)))) {
      missing.push(projectPath)
      return null
    }
    const path = claim(projectPath)
    byProject.set(projectPath, path)
    if (program && made) {
      for (const name of Object.keys(soundProgramFields)) delete program[name]
      program.files = made.map((take) => {
        const packed = { path: claim(take.path), bytes: take.bytes }
        files.push(packed)
        return packed.path
      })
      files.push({ path, bytes: textBytes(jsonText(program)) })
      return path
    }
    const lower = projectPath.toLowerCase()
    const folder = dirName(projectPath)
    if (lower.endsWith('.sprite.json')) {
      // The sheet's image (and normal map) sit beside it in the package: named by file name.
      const sheet = parseObject(bytes)
      if (sheet) {
        for (const key of ['image', 'normalMap'] as const) {
          const named = sheet[key]
          if (typeof named !== 'string') continue
          const source = joinProjectPath(folder, named)
          const inner = source ? await add(source) : null
          if (inner) sheet[key] = baseName(inner)
          else if (key === 'normalMap') delete sheet[key]
        }
        bytes = textBytes(jsonText(sheet))
      }
    } else if (lower.endsWith('.sound.json')) {
      const sound = parseObject(bytes)
      if (sound && Array.isArray(sound.files)) {
        const kept: string[] = []
        for (const file of sound.files) {
          const inner = typeof file === 'string' ? await add(file) : null
          if (inner) kept.push(inner)
        }
        if (kept.length) sound.files = kept
        bytes = textBytes(jsonText(sound))
      }
    } else if (lower.endsWith('.pixelstyle.json')) {
      const style = parseObject(bytes)
      if (style && typeof style.palette === 'string' && /\.pixel\.json$/i.test(style.palette)) {
        const inner = await add(style.palette)
        if (inner) style.palette = inner
        // Its palette document is missing: the first built-in palette keeps the style readable.
        else style.palette = BUILTIN_PALETTES[0]!.name
        bytes = textBytes(jsonText(style))
      }
    }
    files.push({ path, bytes })
    return path
  }

  for (const ref of fileRefs(effect)) {
    const path = await add(ref.path.replaceAll('\\', '/').replace(/^\.\//, ''))
    ref.set(path ?? undefined)
  }
  const name = (options.name ?? (typeof effect.name === 'string' ? effect.name : '') ?? '').trim().slice(0, 80) || 'Effect'
  return { pkg: { name, effect, files, thumbnail: options.thumbnail ?? null, savedAt: options.savedAt ?? new Date().toISOString() }, missing: [...new Set(missing)] }
}

// --- the file ---------------------------------------------------------------------------------

const PackageSchema = z.object({
  format: z.literal(EFFECT_PACKAGE_FORMAT),
  version: z.literal(EFFECT_PACKAGE_VERSION),
  name: z.string().trim().min(1).max(80),
  effect: z.record(z.string(), z.unknown()),
  files: z.array(z.object({ path: z.string().max(200), data: z.string().max(Math.ceil((PACKAGE_LIMITS.fileBytes * 4) / 3) + 8) })).max(PACKAGE_LIMITS.files).default([]),
  thumbnail: z.string().max(Math.ceil((PACKAGE_LIMITS.thumbnailBytes * 4) / 3) + 8).optional(),
  savedAt: z.string().max(40).optional(),
})

/** The package as one JSON text (the `.effect` file). */
export function effectPackageText(pkg: EffectPackage): string {
  const value = {
    format: EFFECT_PACKAGE_FORMAT,
    version: EFFECT_PACKAGE_VERSION,
    name: pkg.name,
    ...(pkg.savedAt ? { savedAt: pkg.savedAt } : {}),
    effect: pkg.effect,
    files: pkg.files.map((f) => ({ path: f.path, data: bytesToBase64(f.bytes) })),
    ...(pkg.thumbnail ? { thumbnail: bytesToBase64(pkg.thumbnail) } : {}),
  }
  return `${JSON.stringify(value, null, 1)}\n`
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const isPng = (bytes: Uint8Array) => PNG_SIGNATURE.every((b, i) => bytes[i] === b)

export type PackageResult = { ok: true; pkg: EffectPackage; warnings: string[] } | { ok: false; error: string }

/**
 * Checks a package's parts (from a `.effect` file or a My effects folder): a
 * valid effect, safe and unique file names, sizes in limits, every file the
 * effect names present, and the files inside files (a sheet's image, a
 * sound's audio files) present too. Never throws.
 */
export function checkEffectPackage(parts: { name: string; effect: unknown; files: PackageFile[]; thumbnail?: Uint8Array | null; savedAt?: string | null }): PackageResult {
  const warnings: string[] = []
  if (!isPlainObject(parts.effect)) return { ok: false, error: 'It has no effect in it.' }
  const checked = validateEffect(parts.effect)
  if (!checked.ok) return { ok: false, error: `Its effect is not valid: ${checked.error}` }
  warnings.push(...checked.warnings)
  if (parts.files.length > PACKAGE_LIMITS.files) return { ok: false, error: `It has too many files (${parts.files.length}; at most ${PACKAGE_LIMITS.files}).` }
  const byPath = new Map<string, PackageFile>()
  const lowerNames = new Set<string>()
  let total = 0
  for (const file of parts.files) {
    if (!safePackagePath(file.path)) return { ok: false, error: `It has a file with a name that is not allowed: ${JSON.stringify(String(file.path).slice(0, 120))}.` }
    // Windows and macOS do not tell "A.png" from "a.png".
    if (lowerNames.has(file.path.toLowerCase())) return { ok: false, error: `It has the file ${file.path} twice.` }
    lowerNames.add(file.path.toLowerCase())
    if (file.bytes.byteLength > PACKAGE_LIMITS.fileBytes) return { ok: false, error: `${file.path} is too large (at most ${PACKAGE_LIMITS.fileBytes / 1048576} MB).` }
    total += file.bytes.byteLength
    byPath.set(file.path, file)
  }
  if (total > PACKAGE_LIMITS.totalBytes) return { ok: false, error: `Its files are too large together (at most ${PACKAGE_LIMITS.totalBytes / 1048576} MB).` }
  for (const ref of effectFileRefs(parts.effect)) {
    if (!byPath.has(ref)) return { ok: false, error: `Its effect names the file ${JSON.stringify(ref.slice(0, 120))}, which is not in it.` }
  }
  for (const file of parts.files) {
    const lower = file.path.toLowerCase()
    if (!lower.endsWith('.json')) continue
    const value = parseObject(file.bytes)
    if (!value) return { ok: false, error: `${file.path} is not readable JSON.` }
    if (lower.endsWith('.sprite.json')) {
      for (const key of ['image', 'normalMap']) {
        const inner = value[key]
        if (inner === undefined) continue
        if (typeof inner !== 'string' || !byPath.has(`${PACKAGE_FILES_DIR}/${inner}`)) return { ok: false, error: `${file.path} names the image ${JSON.stringify(String(inner).slice(0, 120))}, which is not in it.` }
      }
    } else if (lower.endsWith('.sound.json') && value.files !== undefined) {
      if (!Array.isArray(value.files) || !value.files.every((f) => typeof f === 'string' && byPath.has(f))) return { ok: false, error: `${file.path} names audio files that are not in it.` }
    } else if (lower.endsWith('.pixelstyle.json') && typeof value.palette === 'string' && /\.pixel\.json$/i.test(value.palette)) {
      if (!byPath.has(value.palette)) return { ok: false, error: `${file.path} names the palette ${JSON.stringify(value.palette.slice(0, 120))}, which is not in it.` }
    }
  }
  let thumbnail = parts.thumbnail ?? null
  if (thumbnail && (thumbnail.byteLength > PACKAGE_LIMITS.thumbnailBytes || !isPng(thumbnail))) {
    warnings.push('Its picture was left out (not a PNG, or too large).')
    thumbnail = null
  }
  const name = String(parts.name ?? '').trim().slice(0, 80) || (typeof parts.effect.name === 'string' ? parts.effect.name : 'Effect')
  const savedAt = typeof parts.savedAt === 'string' && !Number.isNaN(Date.parse(parts.savedAt)) ? new Date(parts.savedAt).toISOString() : null
  return { ok: true, pkg: { name, effect: parts.effect, files: parts.files.map((f) => ({ path: f.path, bytes: f.bytes })), thumbnail, savedAt }, warnings }
}

/** Reads a `.effect` file's text (untrusted): see `checkEffectPackage`. Never throws. */
export function readEffectPackage(text: string): PackageResult {
  if (typeof text !== 'string' || text.length > PACKAGE_LIMITS.packageBytes) return { ok: false, error: `It is too large (at most ${PACKAGE_LIMITS.packageBytes / 1048576} MB).` }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, error: 'It is not an effect package (not readable JSON).' }
  }
  if (!isPlainObject(value) || value.format !== EFFECT_PACKAGE_FORMAT) return { ok: false, error: `It is not an effect package (format "${EFFECT_PACKAGE_FORMAT}").` }
  const parsed = PackageSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: `It is not a valid effect package: ${issue ? `${issue.path.join('.') || '(root)'}: ${issue.message}` : 'unknown problem'}.` }
  }
  const files: PackageFile[] = []
  for (const f of parsed.data.files) {
    try {
      files.push({ path: f.path, bytes: base64ToBytes(f.data) })
    } catch {
      return { ok: false, error: `${f.path.slice(0, 120)} is damaged.` }
    }
  }
  let thumbnail: Uint8Array | null = null
  try {
    thumbnail = parsed.data.thumbnail ? base64ToBytes(parsed.data.thumbnail) : null
  } catch {
    thumbnail = null
  }
  return checkEffectPackage({ name: parsed.data.name, effect: parsed.data.effect, files, thumbnail, savedAt: parsed.data.savedAt ?? null })
}

// --- using one in a project ---------------------------------------------------------------------

/** The package's effect and files with every path moved to `folder` (`files/coin.png` -> `<folder>/coin.png`). */
export function unpackEffect(pkg: EffectPackage, folder: string): { effect: EffectRaw; files: PackageFile[] } {
  const map = new Map(pkg.files.map((f) => [f.path, `${folder}/${f.path.slice(PACKAGE_FILES_DIR.length + 1)}`]))
  const effect = clone(pkg.effect)
  for (const ref of fileRefs(effect)) ref.set(map.get(ref.path))
  const files = pkg.files.map((f) => {
    const path = map.get(f.path)!
    const lower = f.path.toLowerCase()
    let bytes = f.bytes
    if (lower.endsWith('.sound.json') || lower.endsWith('.pixelstyle.json')) {
      const value = parseObject(f.bytes)
      if (value) {
        if (Array.isArray(value.files)) value.files = value.files.map((p) => (typeof p === 'string' ? (map.get(p) ?? p) : p))
        if (typeof value.palette === 'string' && map.has(value.palette)) value.palette = map.get(value.palette)
        bytes = textBytes(jsonText(value))
      }
    }
    return { path, bytes }
  })
  return { effect, files }
}

export interface ProjectFileAccess {
  read: ReadProjectFile
  write(path: string, data: Uint8Array | string): Promise<void>
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.byteLength === b.byteLength && a.every((v, i) => v === b[i])

/**
 * Puts a package's effect in the project: `<dir>/<name>.effect.json`, its
 * files in `<dir>/<name>/`. A name already taken by other files moves on to
 * `<name>-2`, `<name>-3`...: nothing is ever written over a different file.
 * The same effect used again is found where it already is (`reused`).
 * Files are written before the effect, so it never names a file not yet there.
 */
export async function useEffectPackage(pkg: EffectPackage, project: ProjectFileAccess, dir = 'effects'): Promise<{ path: string; reused: boolean; written: string[] }> {
  const slug = effectSlug(pkg.name).slice(0, 60)
  for (let n = 1; n < 500; n++) {
    const stem = n === 1 ? slug : `${slug}-${n}`
    const path = `${dir}/${stem}.effect.json`
    const { effect, files } = unpackEffect(pkg, `${dir}/${stem}`)
    const text = effectFileText(effect)
    const existing = await project.read(path)
    if (existing && !sameBytes(existing, textBytes(text))) continue
    const toWrite: PackageFile[] = []
    let clash = false
    for (const file of files) {
      const current = await project.read(file.path)
      if (!current) toWrite.push(file)
      else if (!sameBytes(current, file.bytes)) {
        clash = true
        break
      }
    }
    if (clash) continue
    for (const file of toWrite) await project.write(file.path, file.path.toLowerCase().endsWith('.json') ? bytesText(file.bytes) : file.bytes)
    if (!existing) await project.write(path, text)
    return { path, reused: !!existing && toWrite.length === 0, written: [...toWrite.map((f) => f.path), ...(existing ? [] : [path])] }
  }
  throw new Error('Too many effects with this name in the project already.')
}
