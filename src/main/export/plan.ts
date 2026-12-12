/**
 * Which project files an exported game carries (pure; collect.ts walks the
 * folder and feeds this).
 *
 * The game reads its files by project-relative path at run time (scenes,
 * images, sounds, controls.json, sliders.json...), and game code may name any
 * file, so everything is carried except:
 *
 *   never     dot files and folders (.foliage, .git, ...), node_modules,
 *             plan boards, source code (the game's code is already in the
 *             bundle), the project manifest, agent instructions, and names
 *             the game page could not ask for
 *   unless named  editor-only work files (pixel art sources, 3D-to-pixel
 *             settings, art-program files, notes, build folders): left out
 *             unless a scene, another game file or the game's code names them
 */
import { GUIDE_FILE } from '@shared/art-guide'
import { posix } from 'node:path'
import { HERO_MODEL, HERO_MOTION_PACKS } from '@shared/hero3d'
import { BOARD_SUFFIX, BOARDS_DIR } from '@shared/board'
import { PROJECT_MANIFEST_FILES } from '@shared/project'

export interface ProjectFile {
  /** Project-relative, forward slashes. */
  path: string
  size: number
}

export type SkipReason = 'editor' | 'code' | 'unsafe-name' | 'work-file' | 'output'

export interface ExportPlan {
  included: ProjectFile[]
  skipped: { path: string; reason: SkipReason }[]
}

const CODE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.map', '.py']
/** Files at the project's top level that belong to the editor or to tools, not to the game. */
const NEVER_ROOT_NAMES = new Set(['agents.md', 'claude.md', 'package.json', 'package-lock.json', 'tsconfig.json', 'jsconfig.json', ...PROJECT_MANIFEST_FILES.map((n) => n.toLowerCase())])
const JUNK_NAMES = new Set(['thumbs.db', 'desktop.ini'])
const NEVER_TOP_DIRS = new Set(['node_modules', BOARDS_DIR])
/** Work files of the editor and art programs: carried only when something names them. */
const WORK_SUFFIXES = ['.pixel.json', '.pixelstyle.json', '.bake.json', '.blend', '.blend1', '.psd', '.kra', '.xcf', '.ase', '.aseprite', '.md']
const WORK_TOP_DIRS = new Set(['build', 'dist', 'out'])

/**
 * Whether a project-relative path can be asked for by the game page
 * (`project/<segments>`): the same rules the game origin applies
 * (src/main/game/protocol.ts `safeProjectPath`).
 */
export function isServablePath(path: string): boolean {
  if (!path || path.startsWith('/') || path.includes('\\')) return false
  return path.split('/').every((part) =>
    part.length > 0 && part.length <= 255 && !part.startsWith('.') && !/[\\/:\0*?"<>|]/.test(part) &&
    !/[\u0000-\u001f]/.test(part) && !/[. ]$/.test(part))
}

export type PathKind = 'game' | 'work' | SkipReason

/** What a project file is to an export, before looking at what names it. */
export function classifyPath(path: string): PathKind {
  const parts = path.split('/')
  const lower = path.toLowerCase()
  const top = parts[0]!.toLowerCase()
  const name = parts.at(-1)!.toLowerCase()
  if (parts.some((part) => part.startsWith('.'))) return 'editor'
  if (parts.some((part) => part.toLowerCase() === 'node_modules')) return 'editor'
  if (parts.length > 1 && NEVER_TOP_DIRS.has(top)) return 'editor'
  if (lower === GUIDE_FILE || lower.endsWith('.playcheck.json')) return 'editor'
  if (lower.endsWith(BOARD_SUFFIX) || JUNK_NAMES.has(name) || (parts.length === 1 && NEVER_ROOT_NAMES.has(name))) return 'editor'
  if (CODE_EXTENSIONS.some((ext) => lower.endsWith(ext))) return 'code'
  if (!isServablePath(path)) return 'unsafe-name'
  if ((parts.length > 1 && WORK_TOP_DIRS.has(top)) || WORK_SUFFIXES.some((ext) => lower.endsWith(ext))) return 'work'
  return 'game'
}

/** True when `path` sits in `folder` (project-relative, forward slashes) or is it. */
function within(path: string, folder: string | null | undefined): boolean {
  if (!folder) return false
  const a = path.toLowerCase()
  const b = folder.toLowerCase().replace(/\/+$/, '')
  return a === b || a.startsWith(`${b}/`)
}

/**
 * The files to carry. `corpus` is the text of the game files that can name
 * other files (scenes and other JSON, the game's code); a work file is carried
 * when its path appears in it. `outputFolder`: the export's own folder when it
 * is inside the project (never carried).
 */
export function planExport(files: readonly ProjectFile[], corpus: string, options: { outputFolder?: string | null } = {}): ExportPlan {
  const included: ProjectFile[] = []
  const skipped: ExportPlan['skipped'] = []
  for (const file of files) {
    if (within(file.path, options.outputFolder)) {
      skipped.push({ path: file.path, reason: 'output' })
      continue
    }
    const kind = classifyPath(file.path)
    if (kind === 'game' || (kind === 'work' && corpus.includes(file.path))) included.push(file)
    else skipped.push({ path: file.path, reason: kind === 'work' ? 'work-file' : kind })
  }
  included.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { included, skipped }
}

/** Files whose text can name other files: read into the corpus. */
export function isCorpusFile(path: string): boolean {
  const lower = path.toLowerCase()
  if (lower === GUIDE_FILE || lower.endsWith('.playcheck.json')) return false
  return lower.endsWith('.json') || lower.endsWith('.gltf') || CODE_EXTENSIONS.some((ext) => ext !== '.map' && ext !== '.py' && lower.endsWith(ext))
}

/** Direct art references only. Never guess paths from code or arbitrary behavior parameters. */
export function collectArtRefs(refs: Map<string, string>, path: string, text: string): void {
  if (!/\.(scene|object|sprite)\.json$/i.test(path)) return
  const add = (value: unknown, relative = false) => {
    if (typeof value !== 'string' || !value || /^(builtin|pack|data|blob):/.test(value)) return
    const file = value.replaceAll('\\', '/')
    const ref = posix.normalize(relative && !file.startsWith('/') ? posix.join(posix.dirname(path), file) : file.replace(/^\/+/, ''))
    if (!refs.has(ref)) refs.set(ref, path)
  }
  let doc: {
    format?: string
    image?: unknown
    normalMap?: unknown
    entities?: { components?: { sprite?: { image?: unknown }; model?: { path?: unknown }; tilemap?: { file?: unknown } } }[]
  }
  try {
    doc = JSON.parse(text)
  } catch {
    return
  }
  if (doc?.format === 'foliage.sprite') {
    add(doc.image, true)
    add(doc.normalMap, true)
  } else if (Array.isArray(doc?.entities)) {
    for (const entity of doc.entities) {
      const components = entity?.components
      add(components?.sprite?.image)
      add(components?.model?.path)
      add(components?.tilemap?.file)
    }
  }
}

/** A case mismatch can work on the creator's computer and fail on the host. */
export function missingArtNote(refs: ReadonlyMap<string, string>, included: readonly ProjectFile[]): string | null {
  const files = new Set(included.map((file) => file.path))
  const missing = [...refs].filter(([ref, owner]) => files.has(owner) && !files.has(ref))
  if (!missing.length) return null
  const examples = missing.slice(0, 3).map(([file, owner]) => `“${file.slice(0, 150)}” in ${owner.slice(0, 150)}`)
  return `Check before sharing. The export is missing ${missing.length} referenced art file${missing.length === 1 ? '' : 's'}. Check ${examples.join(', ')}. Verify the spelling and capitalization.`
}

const PACK_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

/** `pack:<id>/<file>` references (motion packs) named in text; `#Clip` suffixes dropped. */
export function findPackRefs(text: string): { id: string; file: string }[] {
  const out = new Map<string, { id: string; file: string }>()
  for (const match of text.matchAll(/pack:([a-z0-9][a-z0-9-]*)\/([^"'`#?\s\\]+)/g)) {
    const id = match[1]!
    const file = match[2]!
    if (!PACK_ID.test(id) || !isServablePath(file)) continue
    out.set(`${id}/${file}`, { id, file })
  }
  if (text.includes(HERO_MODEL)) {
    for (const ref of HERO_MOTION_PACKS) {
      const [id, file] = ref.slice('pack:'.length).split(/\/(.*)/s) as [string, string]
      out.set(`${id}/${file}`, { id, file })
    }
  }
  return [...out.values()].sort((a, b) => (`${a.id}/${a.file}` < `${b.id}/${b.file}` ? -1 : 1))
}

const DECODER_HINTS = ['.glb', '.gltf', '.ktx2', '.basis']

/** Whether the game may load compressed models or textures (then the engine's decoders go along). */
export function needsModelDecoders(paths: readonly string[], packs: readonly unknown[]): boolean {
  return packs.length > 0 || paths.some((path) => DECODER_HINTS.some((ext) => path.toLowerCase().endsWith(ext)))
}

/** A short plain-language line about what was left out, for the summary. */
export function skippedNote(skipped: ExportPlan['skipped']): string | null {
  const unsafe = skipped.filter((s) => s.reason === 'unsafe-name')
  if (unsafe.length === 0) return null
  const names = unsafe.slice(0, 3).map((s) => `"${s.path}"`).join(', ')
  return `${unsafe.length} file${unsafe.length === 1 ? ' was' : 's were'} left out because the game cannot load ${unsafe.length === 1 ? 'its name' : 'their names'} (a name starting or ending with a period, or with : * ? " < > |): ${names}${unsafe.length > 3 ? ', …' : ''}.`
}
