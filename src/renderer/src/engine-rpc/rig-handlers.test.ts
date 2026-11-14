/**
 * character_from_image end to end through the editor handler: the flat
 * sprite is read from the project, part PNGs are written next to the new
 * character, the .rig.json is saved through the rig store, and the result
 * describes it with pictures. The browser canvas is replaced by the shared
 * PNG encoder (Node has no OffscreenCanvas).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseRig } from '@shared/rig/format'
import type { PixelImage } from '@shared/rig/image'
import { decodePng, encodePng } from '@shared/pixel/png'
import { art } from '@shared/rig/testing'
import { connectRigs, type RigsConnection } from '@/store/rig'

const written = new Map<string, Uint8Array>()
const disk = new Map<string, string>()

vi.mock('@/lib/bridge', () => ({
  bridge: {
    invoke: vi.fn(async (channel: string, path: string, base64: string) => {
      if (channel !== 'project:writeBytes') throw new Error(`unexpected ${channel}`)
      written.set(path, Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))
      return { ok: true }
    }),
  },
}))
vi.mock('@/lib/project-files', () => ({
  readProjectText: vi.fn(async (path: string) => disk.get(path) ?? null),
  projectFileUrl: (path: string) => path,
}))

// A flat 3-part slime-ish blob: green body with an outline and two eyes.
const PAL = { o: '#1c1626', g: '#3fa452', l: '#7fe08a', k: '#1c1626' }
const SPRITE = art([
  '................',
  '.....oooooo.....',
  '...oollllllgo...',
  '..ollllllllggo..',
  '.olllkllllkgggo.',
  '.olllkllllkgggo.',
  '.ollllllllggggo.',
  '.oggggggggggggo.',
  '..oooooooooooo..',
], PAL)

const images = async (path: string): Promise<PixelImage | null> => {
  if (path === 'art/slime.png') return SPRITE
  const bytes = written.get(path)
  return bytes ? decodePng(bytes) : null
}

vi.mock('@/lib/rig-source', async (original) => {
  const actual = await original<typeof import('@/lib/rig-source')>()
  return {
    ...actual,
    projectRigIO: () => ({
      readText: async (path: string) => {
        const text = disk.get(path)
        if (text === undefined) throw new Error('file not found')
        return text
      },
      readImage: async (path: string) => {
        const image = await images(path)
        if (!image) throw new Error('file not found')
        return image
      },
    }),
  }
})

class FakeImageData {
  constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
}
class FakeCanvas {
  private image: PixelImage | null = null
  constructor(public width: number, public height: number) {}
  getContext() {
    return { putImageData: (data: FakeImageData) => (this.image = { width: data.width, height: data.height, data: new Uint8ClampedArray(data.data) }) }
  }
  async convertToBlob() {
    return new Blob([new Uint8Array(encodePng(this.image!))], { type: 'image/png' })
  }
}

let connection: RigsConnection

beforeEach(() => {
  written.clear()
  disk.clear()
  vi.stubGlobal('OffscreenCanvas', FakeCanvas)
  vi.stubGlobal('ImageData', FakeImageData)
  connection = connectRigs({
    read: async (path) => disk.get(path) ?? null,
    write: async (path, text) => {
      disk.set(path, text)
      return { ok: true }
    },
    assets: {
      readText: async (path) => {
        const text = disk.get(path)
        if (text === undefined) throw new Error('file not found')
        return text
      },
      readImage: async (path) => {
        const image = await images(path)
        if (!image) throw new Error('file not found')
        return image
      },
    },
  })
})
afterEach(() => {
  connection.disconnect()
  vi.unstubAllGlobals()
})

describe('character_from_image', () => {
  it('writes part images and the character, then describes it with pictures', async () => {
    const { rigHandlers } = await import('./rig-handlers')
    const result = await rigHandlers['rig.fromImage']({ image: 'art/slime.png', template: 'blob' })
    expect(result.path).toBe('art/slime.rig.json')

    // Part PNGs next to the character, readable and non-empty.
    const parts = [...written.keys()].filter((p) => p.startsWith('art/slime-parts/'))
    expect(parts.length).toBeGreaterThan(0)
    for (const file of parts) expect((await images(file))!.width).toBeGreaterThan(0)

    // The character file was saved and points at those parts, with starter motions.
    const saved = parseRig(disk.get('art/slime.rig.json')!)
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    expect(saved.rig.parts.map((p) => `art/${p.image}`).sort()).toEqual(parts.sort())
    expect(Object.keys(saved.rig.animations)).toEqual(expect.arrayContaining(['idle', 'hop']))
    expect(saved.rig.outline.mode).toBe('character')

    // The answer: what was made, pictures of before / after, the parts and a motion.
    expect(result.text).toMatch(/Made art\/slime\.rig\.json from art\/slime\.png \(blob\)/)
    expect(result.images.map((i) => i.caption)).toEqual(expect.arrayContaining(['before / after / exploded', 'parts (red pivot, magenta = invented pixels)']))
    expect(result.images.every((i) => i.base64.length > 0)).toBe(true)

    // A second run rebuilds the same character instead of failing.
    const again = await rigHandlers['rig.fromImage']({ image: 'art/slime.png', template: 'blob', starterMotions: false })
    expect(again.path).toBe('art/slime.rig.json')
    expect(again.text).toMatch(/Made art\/slime\.rig\.json/)
  })

  it('names an unreadable image plainly', async () => {
    const { rigHandlers } = await import('./rig-handlers')
    await expect(rigHandlers['rig.fromImage']({ image: 'art/missing.png' })).rejects.toThrow(/could not be read/)
    expect(written.size).toBe(0)
  })
})
