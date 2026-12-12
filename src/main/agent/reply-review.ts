/** Read only the files attributed to this reply, while its checkpoints are pinned
 * by the store queue. Missing content is different from a confirmed deletion. */
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { lstat, open } from 'node:fs/promises'
import { groupOf, isScene } from '../../shared/experiments/merge'
import { replyParts } from '../../shared/reply-diff'
import type { ReplyFile, ReplyPart, ReplyReview } from '../../shared/reply-review'
import { parseScene, type Transform } from '../../shared/scene'
import { imageSize } from '../connections/files/image'
import type { FileEntry, RestoreScope } from './checkpoints'

const MAX_FILES = 100
const MAX_FILE_BYTES = 2 * 1024 * 1024
const TEXT = /\.(?:json|[cm]?[jt]sx?|css|lua|glsl|wgsl|py|md|txt)$/i
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex')

/** Return null only for a known absence. Avoid reading a growing file unboundedly. */
async function readCurrent(path: string | null, limit: number): Promise<Buffer | null | undefined> {
  if (!path) return undefined
  try {
    const stat = await lstat(path)
    if (!stat.isFile() || stat.size > limit) return undefined
    const handle = await open(path, 'r')
    try {
      const info = await handle.stat()
      if (!info.isFile() || stat.ino !== info.ino || stat.dev !== info.dev || info.size !== stat.size) return undefined
      const bytes = Buffer.alloc(info.size + 1)
      let offset = 0
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset)
        if (!bytesRead) break
        offset += bytesRead
      }
      return offset === info.size ? bytes.subarray(0, offset) : undefined
    } finally { await handle.close() }
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined
  }
}

function markFormerLocations(text: string, parts: ReplyPart[]): void {
  if (!parts.some((part) => part.kind === 'object' && part.change === 'removed')) return
  const scene = parseScene(text)
  if (!scene.ok) return
  const entities = new Map(scene.doc.entities.map((e) => [e.id, e]))
  for (const part of parts) {
    if (part.kind !== 'object' || !part.key || part.change !== 'removed') continue
    const chain: Transform[] = []
    let item = entities.get(part.key)
    while (item && chain.length < 32) {
      chain.push(item.transform)
      if (!item.parent) {
        part.former = chain.reverse()
        break
      }
      item = entities.get(item.parent)
    }
  }
}

/** Link only exact file paths, never guess dependencies from a substring. */
function references(source: string, text: string | null, candidates: Set<string>): Set<string> {
  const result = new Set<string>()
  if (!text) return result
  let root: unknown
  try { root = JSON.parse(text) } catch { return result }
  // Sheet image and Pixel Studio export paths are local to the document.
  const sibling = /\.(?:sprite|pixel)\.json$/i.test(source)
  const stack = [root]
  while (stack.length) {
    const value = stack.pop()
    if (typeof value === 'string') {
      if (value.length > 2000 || !/\.[a-z0-9]{1,12}$/i.test(value)) continue
      const path = sibling ? posix.join(posix.dirname(source), value) : value.replace(/^\.\//, '')
      if (candidates.has(path)) result.add(path)
    } else if (value && typeof value === 'object') {
      for (const child of Object.values(value)) stack.push(child)
    }
  }
  return result
}

export async function buildReplyReview(
  before: Record<string, FileEntry>, after: Record<string, FileEntry>, scope: ReturnType<RestoreScope>,
  target: (path: string) => Promise<string | null>, read: (entry: FileEntry) => Promise<Buffer | null>,
): Promise<ReplyReview> {
  const conflicts = new Map(scope.conflicts.map((c) => [c.path, c.reason]))
  const paths = [...new Set([...scope.claude, ...conflicts.keys()])]
  // Keep scenes first even when one change generated hundreds of assets.
  paths.sort((a, b) => Number(isScene(b)) - Number(isScene(a)) || a.localeCompare(b))
  const files: ReplyFile[] = []
  const candidates = new Set(paths.slice(0, MAX_FILES))
  const links = new Map<string, NonNullable<ReplyFile['links']>>()
  const link = (source: string, dest: string, when: 'before' | 'after' | 'both') => {
    if (source === dest) return
    for (const incoming of [true, false]) {
      const key = incoming ? dest : source
      const list = links.get(key) ?? []
      list.push({ path: incoming ? source : dest, incoming, when })
      links.set(key, list)
    }
  }
  let remaining = 16 * 1024 * 1024
  let images = 1024 * 1024
  let partsLeft = 500
  let fieldsLeft = 1200
  const png = (bytes: Buffer | null | undefined): string | undefined => {
    if (!bytes || bytes.length > Math.min(images, 256 * 1024) || bytes[0] !== 0x89) return undefined
    const dimensions = imageSize(bytes)
    if (!dimensions || dimensions.width * dimensions.height > 2048 * 2048) return undefined
    images -= bytes.length
    return 'data:image/png;base64,' + bytes.toString('base64')
  }
  for (const path of candidates) {
    const a = Object.hasOwn(before, path) ? before[path] : undefined
    const b = Object.hasOwn(after, path) ? after[path] : undefined
    const file: ReplyFile = {
      path, group: groupOf(path), change: !a ? 'added' : !b ? 'removed' : 'changed',
      conflict: conflicts.get(path), later: null, parts: [], omitted: 0,
    }
    files.push(file)
    const size = (a?.size ?? 0) + (b?.size ?? 0)
    if (size > remaining || (a && a.size > MAX_FILE_BYTES) || (b && b.size > MAX_FILE_BYTES)) {
      file.note = 'Too large for the review preview.'
      continue
    }
    remaining -= size
    const current = await readCurrent(await target(path), Math.min(remaining, MAX_FILE_BYTES))
    remaining -= current?.length ?? 0
    if (current === null) file.later = !!b
    else if (current) file.later = !b ? true : b.hash ? digest(current) !== b.hash : null
    const image = /\.png$/i.test(path)
    if (!image && !TEXT.test(path)) {
      file.note = 'No preview for this file type.'
      continue
    }
    try {
      const previous = a ? await read(a) : null
      const result = b ? await read(b) : null
      if ((a && !previous) || (b && !result)) {
        file.note = 'A saved version is unavailable.'
        continue
      }
      if (image) {
        const previews = { before: png(previous), after: png(result), current: file.later ? png(current) : undefined }
        if (previews.before || previews.after || previews.current) file.images = previews
        if ((previous && !previews.before) || (result && !previews.after) || (file.later && current && !previews.current)) {
          file.note = 'Some images are too large or unavailable for preview.'
        }
        continue
      }
      const text = (bytes: Buffer | null) => bytes === null ? null : new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      const oldText = text(previous), newText = text(result)
      const nowText = file.later && current !== undefined ? text(current) : newText
      if (path.endsWith('.json')) {
        const oldRefs = references(path, oldText, candidates), newRefs = references(path, newText, candidates)
        for (const ref of oldRefs) link(path, ref, newRefs.has(ref) ? 'both' : 'before')
        for (const ref of newRefs) if (!oldRefs.has(ref)) link(path, ref, 'after')
      }
      if (isScene(path) && !file.conflict && previous && result && current) file.revision = digest(current)
      const diff = replyParts(path, oldText, newText, nowText, !!file.revision)
      file.parts = diff.parts.slice(0, partsLeft)
      file.omitted = diff.omitted + diff.parts.length - file.parts.length
      partsLeft -= file.parts.length
      for (const part of file.parts) {
        if (part.fields.length > fieldsLeft) part.omitted += part.fields.splice(fieldsLeft).length
        fieldsLeft -= part.fields.length
      }
      if (oldText && isScene(path)) markFormerLocations(oldText, file.parts)
    } catch {
      file.note = 'Could not compare the saved versions of this file.'
    }
  }
  for (const file of files) file.links = links.get(file.path)
  return { files, omitted: paths.length - files.length }
}
