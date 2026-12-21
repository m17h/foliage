/** Tags of the project's files: any asset, and lines of code. */
import { File as FileIcon, FileCode } from 'lucide-react'
import type { FileNode } from '@shared/project'
import type { AgentTagPicture } from '@shared/agent-tags'
import { isModelPath } from '@shared/scene'
import { resolveFrom } from '@shared/rig/load'
import { isImagePath, isSpriteSheetPath, parseSpriteSheet } from '@shared/sprite'
import { getFileIndex, parentFolder } from '@/panels/assets/file-index'
import { fileKind, KIND_INFO } from '@/panels/assets/file-types'
import { assetsStore } from '@/panels/assets/assets-store'
import { openCodeView, openEngineCode } from '@/panels/code/code-store'
import { readProjectText } from '@/lib/project-files'
import { editorStore } from '@/store/editor'
import { projectStore } from '@/store/project'
import { shellStore } from '@/shell/shell-store'
import { compact } from '../facts'
import { registerTagKind, type TagLook, type TagState } from '../registry'
import { requestModelThumb } from '@/panels/assets/model-thumbs'
import { bitmapPicture, filePicture } from '../picture'
import { elementBox } from '../surfaces'

export type AssetRef = { path: string }
export type CodeRef = { path: string; from?: number; to?: number; /** The lines as they were, to find them again. */ text?: string }

const nameOf = (path: string) => path.split('/').pop() ?? path
const file = (path: string): FileNode | undefined => getFileIndex(projectStore.getState().files).byPath.get(path)
/** Built-in things are not files of the project: they are always there. */
const isFile = (path: string) => !/^(builtin|engine):/.test(path) && !path.startsWith('Starter kit/')
const asNode = (path: string): FileNode => ({ name: nameOf(path), path, kind: 'file', ext: /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? '', size: 0 })

/** The one other file of that name, when the file is not where it was: it was moved. */
function movedFile(path: string): FileNode | null {
  const same = getFileIndex(projectStore.getState().files).all.filter((n) => n.name === nameOf(path))
  return same.length === 1 ? same[0]! : null
}

function fileState(path: string): TagState {
  if (!isFile(path) || !projectStore.getState().files.length || file(path) || movedFile(path)) return { now: 'here' }
  return { now: 'gone', why: 'This file was renamed or deleted' }
}
const watchFiles = (changed: () => void) => projectStore.subscribe((s, p) => { if (s.files !== p.files) changed() })

async function assetFacts(node: FileNode): Promise<Record<string, unknown>> {
  const kind = fileKind(node)
  const base = { is: isFile(node.path) ? `a file of the project: ${KIND_INFO[kind].label.toLowerCase()}` : `built in: ${KIND_INFO[kind].label.toLowerCase()}`, name: node.name, file: node.path }
  if (kind === 'folder' || !/^(object|sprite|character|pixel|audio|json)$/.test(kind) || node.ext !== 'json' || node.size > 400_000) return base
  const text = isFile(node.path) ? await readProjectText(node.path) : null
  if (!text) return base
  if (kind === 'sprite') {
    const read = parseSpriteSheet(text)
    if (!read.ok) return { ...base, problem: read.error }
    return { ...base, image: read.sheet.image, animations: Object.keys(read.sheet.animations ?? {}).slice(0, 30) }
  }
  try {
    // Its own settings at a glance; the agent reads the file for the rest.
    return { ...base, contents: compact(JSON.parse(text), 2) }
  } catch {
    return base
  }
}

/** An image, a sprite sheet's image, or a model as Assets shows it. */
async function assetPicture(path: string): Promise<AgentTagPicture | undefined> {
  if (!isFile(path)) return undefined
  if (isImagePath(path)) return filePicture(path)
  if (isSpriteSheetPath(path)) {
    const read = parseSpriteSheet((await readProjectText(path)) ?? '')
    const image = read.ok ? resolveFrom(path, read.sheet.image) : null
    return image ? filePicture(image) : undefined
  }
  const thumb = isModelPath(path) ? await requestModelThumb(path, Date.now(), 256) : null
  return thumb ? bitmapPicture(thumb) : undefined
}

registerTagKind<AssetRef>({
  kind: 'asset',
  word: ({ path }) => KIND_INFO[fileKind(file(path) ?? asNode(path))].label,
  icon: FileIcon,
  iconFor: ({ path }) => KIND_INFO[fileKind(file(path) ?? asNode(path))].icon,
  async look({ path }): Promise<TagLook> {
    const node = file(path) ?? (isFile(path) ? movedFile(path) : asNode(path))
    if (!node) return projectStore.getState().files.length ? { now: 'gone', why: 'The file was renamed or deleted.' } : { now: 'unknown' }
    return { now: 'here', name: node.name, facts: { ...(await assetFacts(node)), ...(node.path !== path ? { movedFrom: path } : {}) } }
  },
  state: ({ path }) => fileState(path),
  watch: watchFiles,
  where: ({ path }) => elementBox((kind, ref) => kind === 'asset' && ref.path === path),
  picture: ({ path }) => assetPicture(path),
  open({ path }) {
    const at = file(path)?.path ?? movedFile(path)?.path ?? path
    // Assets is part of the world screen.
    shellStore.getState().setScreen('world')
    editorStore.getState().showBottomTab('assets')
    assetsStore.getState().revealFiles(parentFolder(at), [at])
  },
})

export const linesWords = (from: number, to: number) => (from === to ? `line ${from}` : `lines ${from}–${to}`)

export const linesOf = (from: number, to: number) => (from === to ? `${from}` : `${from}–${to}`)

const splitLines = (text: string) => text.split(/\r?\n/)

registerTagKind<CodeRef>({
  kind: 'code',
  word: 'Code',
  icon: FileCode,
  async look(ref): Promise<TagLook> {
    const { path, from, to, text } = ref
    if (!isFile(path)) return { now: 'unknown', why: 'when the user tagged it (built-in code)' }
    const now = await readProjectText(path)
    if (now === null) return file(path) ? { now: 'unknown' } : { now: 'gone', why: 'The file was renamed or deleted.' }
    const base = { is: from ? 'lines of code' : 'a code file', file: path }
    if (!from || !to || text === undefined) return { now: 'here', name: nameOf(path), facts: { ...base, ...(from && to ? { lines: linesOf(from, to) } : {}) } }
    // The same lines, wherever they are now: code above them may have grown.
    const lines = splitLines(now)
    const wanted = splitLines(text)
    const matches = (at: number) => wanted.every((line, i) => lines[at + i] === line)
    const starts = lines.flatMap((_, i) => (matches(i) ? [i] : []))
    if (!starts.length) return { now: 'here', name: nameOf(path), facts: { ...base, lines: linesOf(from, to), code: text, changed: 'These lines were edited since the user tagged them: read the file.' } }
    const start = starts.toSorted((a, b) => Math.abs(a - from + 1) - Math.abs(b - from + 1))[0]! + 1
    return { now: 'here', name: nameOf(path), facts: { ...base, lines: linesOf(start, start + wanted.length - 1), code: text } }
  },
  state: ({ path }) => fileState(path),
  watch: watchFiles,
  open: ({ path, from }) => {
    shellStore.getState().setScreen('world')
    if (path.startsWith('engine:')) openEngineCode(path.slice(7))
    else openCodeView(path, from ? { line: from } : undefined)
  },
})
