import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entity, SceneDoc } from '@shared/scene'
import { parseSpriteSheet } from '@shared/sprite'

const files = new Map<string, string>()
const images = new Map<string, { width: number; height: number }>()
const writes: { path: string; text: string }[] = []

vi.mock('@/store/project', () => ({
  projectStore: { getState: () => ({ files: [...files.keys()].map((path) => ({ name: path.split('/').pop(), path, kind: 'file', ext: '', size: 1 })) }) },
}))
vi.mock('@/lib/bridge', () => ({
  bridge: {
    invoke: vi.fn(async (channel: string, path: string, text: string) => {
      if (channel !== 'project:writeFile') throw new Error(channel)
      writes.push({ path, text })
      files.set(path, text)
      return { ok: true, value: null }
    }),
  },
}))
vi.mock('@/panels/sprites/sprite-assets', () => ({
  fileVersion: () => '0',
  loadImage: async (path: string) => {
    const size = images.get(path)
    if (!size) throw new Error(`missing ${path}`)
    return { bitmap: null, ...size }
  },
  loadAlphaMask: async () => ({ width: 1, height: 1, data: new Uint8Array([1]) }),
  readSheet: async (path: string) => {
    const text = files.get(path)
    if (text === undefined) return { ok: false, missing: true }
    const parsed = parseSpriteSheet(text)
    return parsed.ok ? { ok: true, sheet: parsed.sheet, text } : { ok: false, missing: false, error: parsed.error, text }
  },
}))

const { measureSprite, previewSpritePath, spriteForPlacing } = await import('./placed-art-io')

const camera = (pixelPerfect: boolean): Entity =>
  ({ id: 'cam', name: 'Camera', parent: null, enabled: true, transform: { position: [0, 0, 50], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: { camera: { projection: 'orthographic', orthoSize: 5.625, pixelPerfect, pixelsPerUnit: 16 } } }) as Entity
const sceneWith = (pixelPerfect: boolean) => ({ mode: '2d', gravity: [0, -9.81, 0], entities: [camera(pixelPerfect)] }) as unknown as SceneDoc

beforeEach(() => {
  files.clear()
  images.clear()
  writes.length = 0
})

describe('which file a dropped image is placed as', () => {
  it('an image with a sprite sheet beside it is placed as the sheet (its frames and animations)', async () => {
    files.set('assets/sprites/gem.png', '')
    files.set('assets/sprites/gem.sprite.json', JSON.stringify({ format: 'foliage.sprite', image: 'gem.png', pixelsPerUnit: 16, filter: 'pixel', animations: { spin: { frames: [0, 1] } } }))
    images.set('assets/sprites/gem.png', { width: 96, height: 16 })
    expect(await spriteForPlacing('assets/sprites/gem.png', sceneWith(true))).toBe('assets/sprites/gem.sprite.json')
    expect(await spriteForPlacing('assets/sprites/gem.png', sceneWith(false))).toBe('assets/sprites/gem.sprite.json')
    expect(previewSpritePath('assets/sprites/gem.png')).toBe('assets/sprites/gem.sprite.json')
    expect(writes).toEqual([])
  })

  it('a sheet of another name in the folder that shows the image counts too; one showing another image does not', async () => {
    files.set('art/hero.png', '')
    files.set('art/hero.sprite.json', JSON.stringify({ format: 'foliage.sprite', image: 'other.png' }))
    files.set('art/hero-run.sprite.json', JSON.stringify({ format: 'foliage.sprite', image: 'hero.png' }))
    images.set('art/hero.png', { width: 64, height: 16 })
    expect(await spriteForPlacing('art/hero.png', sceneWith(false))).toBe('art/hero-run.sprite.json')
  })

  it('in a scene with a pixel scale, a plain image gets a pixel sheet at that scale beside it', async () => {
    files.set('art/grass.png', '')
    images.set('art/grass.png', { width: 80, height: 16 })
    expect(await spriteForPlacing('art/grass.png', sceneWith(true))).toBe('art/grass.sprite.json')
    expect(writes).toHaveLength(1)
    const sheet = parseSpriteSheet(writes[0]!.text)
    expect(sheet.ok && sheet.sheet).toMatchObject({ image: 'grass.png', pixelsPerUnit: 16, filter: 'pixel' })
    expect(await measureSprite('art/grass.sprite.json')).toMatchObject({ width: 5, height: 1, pixelsPerUnit: 16, filter: 'pixel' })
  })

  it('without a pixel scale, or for a photo far taller than the view, the image is placed as it is', async () => {
    files.set('art/grass.png', '')
    images.set('art/grass.png', { width: 80, height: 16 })
    expect(await spriteForPlacing('art/grass.png', sceneWith(false))).toBe('art/grass.png')
    files.set('art/photo.jpg', '')
    images.set('art/photo.jpg', { width: 3840, height: 2160 })
    expect(await spriteForPlacing('art/photo.jpg', sceneWith(true))).toBe('art/photo.jpg')
    expect(writes).toEqual([])
    expect(await measureSprite('art/grass.png')).toMatchObject({ width: 0.8, height: 0.16, pixelsPerUnit: 100, filter: 'smooth' })
  })

  it('sheets, rigs and built-ins are placed as they are', async () => {
    expect(await spriteForPlacing('art/a.sprite.json', sceneWith(true))).toBe('art/a.sprite.json')
    expect(await spriteForPlacing('builtin:ground', sceneWith(true))).toBe('builtin:ground')
  })
})
