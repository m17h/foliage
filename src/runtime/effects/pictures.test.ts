import { describe, expect, it } from 'vitest'
import { createPixelDoc, serializePixelDoc } from '@shared/pixel/format'
import { encodePng } from '@shared/pixel/png'
import { EffectPictures, packFrames, paletteUniform, pictureFps } from './pictures'
import { PictureSchema } from '@shared/effects/format'

const enc = new TextEncoder()

function coinDoc(frames = 3, durations = [100, 100, 100]) {
  const doc = createPixelDoc({ width: 4, height: 3, palette: [{ name: 'gold', color: '#f2bd3a' }, { name: 'dark', color: '#5a2e14' }], frames, base: 'coin' })
  const id = doc.layers[0]!.id
  doc.cels[id] = Array.from({ length: frames }, (_, f) => {
    const cel = new Uint8Array(12)
    cel[f] = 1 // frame f: one gold pixel at x = f on the top row
    cel[11] = 2
    return cel
  })
  doc.frames = durations.map((duration) => ({ duration }))
  doc.animations = [{ name: 'spin', from: 1, to: 2, loop: true, direction: 'pingpong' }]
  return doc
}

function store(files: Record<string, Uint8Array>) {
  const warnings: string[] = []
  const pictures = new EffectPictures({ url: (p) => p, readBytes: async (p) => files[p] ?? null, warn: (m) => warnings.push(m) })
  return { pictures, warnings, files }
}

const pic = (file: string, more: object = {}) => PictureSchema.parse({ file, ...more })
const pixelAt = (data: { width: number; data: Uint8Array }, x: number, y: number) => [...data.data.slice((y * data.width + x) * 4, (y * data.width + x) * 4 + 4)]

describe('particle pictures', () => {
  it('packs frames in a near-square grid, frame 0 top left', () => {
    const frame = (v: number) => ({ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(v) })
    const packed = packFrames([frame(1), frame(2), frame(3), frame(4), frame(5)], 2, 2, 12)
    expect([packed.columns, packed.rows, packed.frames, packed.width, packed.height]).toEqual([3, 2, 5, 6, 4])
    expect(packed.data[0]).toBe(1)
    expect(packed.data[(0 * 6 + 4) * 4]).toBe(3)
    expect(packed.data[(2 * 6 + 2) * 4]).toBe(5)
  })

  it('reads a pixel art document: every frame, its speed, and one animation (pingpong included)', async () => {
    const { pictures } = store({ 'art/coin.pixel.json': enc.encode(serializePixelDoc(coinDoc())) })
    const all = pictures.picture(pic('art/coin.pixel.json'))
    await pictures.load({ emitters: [{ render: { picture: pic('art/coin.pixel.json') } }], pixel: {} } as never)
    expect(all.state).toBe('ready')
    expect(all.data).toMatchObject({ frames: 3, frameWidth: 4, frameHeight: 3, fps: 10 })
    // Frame 1 has its gold pixel at x 1.
    const col = 1 % all.data!.columns, row = Math.floor(1 / all.data!.columns)
    expect(pixelAt(all.data!, col * 4 + 1, row * 3)).toEqual([0xf2, 0xbd, 0x3a, 255])
    const spin = pictures.picture(pic('art/coin.pixel.json', { animation: 'spin' }))
    expect(spin).not.toBe(all)
    await pictures.load({ emitters: [{ render: { picture: pic('art/coin.pixel.json', { animation: 'spin' }) } }], pixel: {} } as never)
    expect(spin.data!.frames).toBe(2)
  })

  it('cuts an image into a grid of frames, and reads a sprite sheet\'s frames and animation speed', async () => {
    const data = new Uint8ClampedArray(4 * 2 * 4)
    for (let x = 0; x < 4; x++) data.set([x * 60, 0, 0, 255], x * 4)
    const png = encodePng({ width: 4, height: 2, data })
    const sheet = enc.encode(JSON.stringify({ format: 'foliage.sprite', image: 'strip.png', frames: { type: 'grid', frameWidth: 1, frameHeight: 2 }, animations: { glow: { frames: [3, 2], fps: 8 } } }))
    const { pictures } = store({ 'art/strip.png': png, 'art/strip.sprite.json': sheet })
    const grid = pictures.picture(pic('art/strip.png', { columns: 2, rows: 1 }))
    const glow = pictures.picture(pic('art/strip.sprite.json', { animation: 'glow' }))
    await pictures.load({ emitters: [{ render: { picture: pic('art/strip.png', { columns: 2, rows: 1 }) } }, { render: { picture: pic('art/strip.sprite.json', { animation: 'glow' }) } }], pixel: {} } as never)
    expect(grid.data).toMatchObject({ frames: 2, frameWidth: 2, frameHeight: 2 })
    expect(glow.data).toMatchObject({ frames: 2, frameWidth: 1, fps: 8 })
    expect(pixelAt(glow.data!, 0, 0)[0]).toBe(180)
    expect(glow.sources.has('art/strip.png')).toBe(true)
    expect(pictureFps(pic('x.png', { play: 'fps' }), glow.data)).toBe(8)
    expect(pictureFps(pic('x.png', { play: 'fps', fps: 5 }), glow.data)).toBe(5)
    expect(pictureFps(pic('x.png', { play: 'fps' }), null)).toBe(12)
  })

  it('a missing picture fails with one warning, then loads when the file appears (repainted pictures reload)', async () => {
    const { pictures, warnings, files } = store({})
    const doc = { emitters: [{ name: 'main', render: { shape: 'star', picture: pic('art/coin.pixel.json') } }], pixel: {} } as never
    const entry = pictures.picture(pic('art/coin.pixel.json'))
    await pictures.load(doc)
    expect(entry.state).toBe('error')
    expect(warnings).toHaveLength(1)
    expect(pictures.problems(doc)[0]).toContain('engine shape "star"')
    let heard = 0
    pictures.subscribe(() => heard++)
    files['art/coin.pixel.json'] = enc.encode(serializePixelDoc(coinDoc()))
    const before = entry.version
    pictures.invalidate('art/coin.pixel.json')
    await pictures.load(doc)
    expect(entry.state).toBe('ready')
    expect(entry.version).toBeGreaterThan(before)
    expect(heard).toBe(1)
    pictures.invalidate('art/other.png')
    expect(heard).toBe(1)
  })

  it('palettes: built-ins and lists at once, a pixel document\'s or a style\'s palette once read', async () => {
    const style = enc.encode(JSON.stringify({ name: 'mine', palette: 'meadow', sizes: { character: [16, 16], item: 16, tile: [16, 16] } }))
    const { pictures } = store({ 'art/coin.pixel.json': enc.encode(serializePixelDoc(coinDoc())), 'look.pixelstyle.json': style })
    expect(pictures.palette('meadow').colors).toHaveLength(32)
    expect(pictures.palette(['#000000', '#ffffff']).colors).toEqual(['#000000', '#ffffff'])
    expect(await pictures.paletteColors('art/coin.pixel.json')).toEqual(['#f2bd3a', '#5a2e14'])
    expect(await pictures.paletteColors('look.pixelstyle.json')).toHaveLength(32)
    const u = paletteUniform(['#ffffff', '#000000'])
    expect(u.count).toBe(2)
    expect(u.values[0]).toBeCloseTo(1, 3) // OKLab lightness of white
    expect(u.values[3]).toBeCloseTo(0, 3)
  })
})
