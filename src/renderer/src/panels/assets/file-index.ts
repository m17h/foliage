/** Lookup structures over the project file tree, memoized by tree identity. */
import type { FileNode } from '@shared/project'

export interface FileIndex {
  roots: FileNode[]
  byPath: Map<string, FileNode>
  /** Every node below the root, depth-first in display order (folders first). */
  all: FileNode[]
}

const cache = new WeakMap<FileNode[], FileIndex>()

export function getFileIndex(roots: FileNode[]): FileIndex {
  let index = cache.get(roots)
  if (index) return index
  const byPath = new Map<string, FileNode>()
  const all: FileNode[] = []
  const stack = [...roots].reverse()
  while (stack.length) {
    const node = stack.pop()!
    byPath.set(node.path, node)
    all.push(node)
    if (node.children) for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!)
  }
  index = { roots, byPath, all }
  cache.set(roots, index)
  return index
}

/** Children of a folder; "" is the project root. */
export function childrenOf(index: FileIndex, folder: string): FileNode[] {
  if (folder === '') return index.roots
  return index.byPath.get(folder)?.children ?? []
}

export function parentFolder(path: string): string {
  const at = path.lastIndexOf('/')
  return at < 0 ? '' : path.slice(0, at)
}

/** "" -> [], "a/b/c" -> ["a", "a/b", "a/b/c"]. */
export function folderChain(path: string): string[] {
  if (!path) return []
  const parts = path.split('/')
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

/** Nearest folder that still exists (files change on disk while browsing). */
export function existingFolder(index: FileIndex, folder: string): string {
  let cursor = folder
  while (cursor && index.byPath.get(cursor)?.kind !== 'directory') cursor = parentFolder(cursor)
  return cursor
}

export interface FolderRow {
  path: string
  name: string
  depth: number
  hasChildren: boolean
  expanded: boolean
}

export function flattenFolders(index: FileIndex, rootName: string, expanded: ReadonlySet<string>): FolderRow[] {
  const hasDirs = (nodes: FileNode[] | undefined) => !!nodes?.some((n) => n.kind === 'directory')
  const rows: FolderRow[] = [
    { path: '', name: rootName, depth: 0, hasChildren: hasDirs(index.roots), expanded: expanded.has('') },
  ]
  if (!expanded.has('')) return rows
  const stack: Array<[FileNode, number]> = []
  const push = (nodes: FileNode[], depth: number) => {
    for (let i = nodes.length - 1; i >= 0; i--) if (nodes[i]!.kind === 'directory') stack.push([nodes[i]!, depth])
  }
  push(index.roots, 1)
  while (stack.length) {
    const [node, depth] = stack.pop()!
    const open = expanded.has(node.path)
    rows.push({ path: node.path, name: node.name, depth, hasChildren: hasDirs(node.children), expanded: open })
    if (open && node.children) push(node.children, depth + 1)
  }
  return rows
}
