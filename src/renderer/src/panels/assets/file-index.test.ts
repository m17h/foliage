import { describe, expect, it } from 'vitest'
import type { FileNode } from '@shared/project'
import { childrenOf, existingFolder, flattenFolders, folderChain, getFileIndex, parentFolder } from './file-index'
import { fileKind, formatSize } from './file-types'

const file = (path: string, size = 10): FileNode => {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return { name, path, kind: 'file', ext: dot > 0 ? name.slice(dot + 1).toLowerCase() : '', size }
}
const dir = (path: string, children: FileNode[]): FileNode => ({
  name: path.slice(path.lastIndexOf('/') + 1),
  path,
  kind: 'directory',
  ext: '',
  size: 0,
  children,
})

const tree: FileNode[] = [
  dir('assets', [dir('assets/models', [file('assets/models/tree.glb')]), file('assets/grass.png')]),
  dir('scenes', [file('scenes/main.scene.json')]),
  file('README.md'),
]

describe('file index', () => {
  it('indexes every node and lists folder contents', () => {
    const index = getFileIndex(tree)
    expect(index.all.map((n) => n.path)).toEqual([
      'assets',
      'assets/models',
      'assets/models/tree.glb',
      'assets/grass.png',
      'scenes',
      'scenes/main.scene.json',
      'README.md',
    ])
    expect(childrenOf(index, '').map((n) => n.name)).toEqual(['assets', 'scenes', 'README.md'])
    expect(childrenOf(index, 'assets/models').map((n) => n.name)).toEqual(['tree.glb'])
  })

  it('falls back to the nearest existing folder', () => {
    const index = getFileIndex(tree)
    expect(existingFolder(index, 'assets/models/gone/deeper')).toBe('assets/models')
    expect(existingFolder(index, 'nope')).toBe('')
    expect(existingFolder(index, 'assets/grass.png')).toBe('assets')
  })

  it('flattens only folders, honoring expansion', () => {
    const index = getFileIndex(tree)
    expect(flattenFolders(index, 'Game', new Set([''])).map((r) => `${r.name}:${r.depth}`)).toEqual(['Game:0', 'assets:1', 'scenes:1'])
    expect(flattenFolders(index, 'Game', new Set(['', 'assets'])).map((r) => r.path)).toEqual(['', 'assets', 'assets/models', 'scenes'])
    expect(flattenFolders(index, 'Game', new Set()).length).toBe(1)
  })

  it('splits paths', () => {
    expect(folderChain('a/b/c')).toEqual(['a', 'a/b', 'a/b/c'])
    expect(folderChain('')).toEqual([])
    expect(parentFolder('a/b/c.png')).toBe('a/b')
    expect(parentFolder('c.png')).toBe('')
  })

  it('classifies file types', () => {
    expect(fileKind(file('scenes/main.scene.json'))).toBe('scene')
    expect(fileKind(file('x/data.json'))).toBe('json')
    expect(fileKind(file('a.PNG'))).toBe('image')
    expect(fileKind(file('m.fbx'))).toBe('model')
    expect(fileKind(file('s.ogg'))).toBe('audio')
    expect(fileKind(file('p.ts'))).toBe('code')
    expect(fileKind(file('notes.md'))).toBe('markdown')
    expect(fileKind(file('.gitignore'))).toBe('config')
    expect(fileKind(file('blob.bin'))).toBe('other')
    expect(fileKind(dir('d', []))).toBe('folder')
  })

  it('formats sizes', () => {
    expect(formatSize(512)).toBe('512 B')
    expect(formatSize(2048)).toBe('2.0 KB')
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(formatSize(300 * 1024)).toBe('300 KB')
  })
})
