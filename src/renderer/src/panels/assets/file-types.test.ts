import { describe, expect, it } from 'vitest'
import type { FileNode } from '@shared/project'
import { fileKind, hasThumbnail, isSpriteSource } from './file-types'

const file = (path: string): FileNode => {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return { name, path, kind: 'file', ext: dot > 0 ? name.slice(dot + 1).toLowerCase() : '', size: 1 }
}

describe('file classification', () => {
  it('tells sprite sheets, scenes, images and JSON apart', () => {
    expect(fileKind(file('art/hero.sprite.json'))).toBe('sprite')
    expect(fileKind(file('art/HERO.SPRITE.JSON'))).toBe('sprite')
    expect(fileKind(file('scenes/main.scene.json'))).toBe('scene')
    expect(fileKind(file('data/items.json'))).toBe('json')
    expect(fileKind(file('art/hero.png'))).toBe('image')
    expect(fileKind(file('art/hero.psd'))).toBe('image')
    expect(fileKind({ name: 'art', path: 'art', kind: 'directory', ext: '', size: 0 })).toBe('folder')
  })

  it('offers sprites only formats the game can load', () => {
    expect(isSpriteSource('a.png')).toBe(true)
    expect(isSpriteSource('a.JPEG')).toBe(true)
    expect(isSpriteSource('a.webp')).toBe(true)
    expect(isSpriteSource('a.sprite.json')).toBe(true)
    expect(isSpriteSource('a.psd')).toBe(false)
    expect(isSpriteSource('a.svg')).toBe(false)
    expect(isSpriteSource('a.json')).toBe(false)
  })

  it('gives pictures to sprite sources only', () => {
    expect(hasThumbnail(file('a.gif'))).toBe(true)
    expect(hasThumbnail(file('a.psd'))).toBe(false)
    // Layered characters show their rest pose.
    expect(hasThumbnail(file('hero.rig.json'))).toBe(true)
    expect(hasThumbnail({ ...file('x.png'), kind: 'directory' })).toBe(false)
  })
})

describe('project housekeeping files', () => {
  it('hides notes for agents, the project file, settings and dotfiles, only where the project keeps them', async () => {
    const { isProjectInternal } = await import('./file-types')
    for (const path of ['AGENTS.md', 'CLAUDE.md', 'foliage.project.json', 'controls.json', '.gitignore', 'assets/.gitkeep', 'tsconfig.json']) {
      expect(isProjectInternal(file(path)), path).toBe(true)
    }
    for (const path of ['assets/hero.png', 'notes/AGENTS.md', 'data/controls.json', 'scenes/main.scene.json', 'README.md']) {
      expect(isProjectInternal(file(path)), path).toBe(false)
    }
  })
})
