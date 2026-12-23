import { MeshBasicMaterial, MeshStandardMaterial, NearestFilter, PerspectiveCamera, Group, type BufferAttribute } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { alphaAt } from './alpha-mask'
import { SpriteComponentSchema, type SpriteComponent } from '@shared/scene'
import {
  dilateAlpha,
  frameUv,
  imageSource,
  normalizePath,
  PIXEL_INSET,
  pixelPerfectFit,
  planPaddedAtlas,
  prepareSheet,
  quadLayout,
  resolveClip,
  resolveRelative,
  SpriteAnimator,
  SpriteAssets,
  spriteDepthSort,
  SpriteView,
  writeQuadUvs,
  type SortItem,
  type SpriteAssetIO,
} from './index'
import { forgetUnpacked, rememberFile, unpack } from './textures'

it('uploads generated pixel sheets without a staging canvas and keeps picking aligned', () => {
  const canvas = { getContext: () => ({ putImageData: vi.fn() }) }
  const createElement = vi.fn(() => canvas)
  vi.stubGlobal('document', { createElement })
  vi.stubGlobal('ImageData', class {
    constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
  })
  try {
    const image = { width: 1, height: 2, data: new Uint8ClampedArray([3, 7, 11, 255, 4, 8, 12, 0]) }
    const data = imageSource(image, 'pixel')
    const sheet = prepareSheet(data, data, [], 'pixel')
    expect(createElement).not.toHaveBeenCalled()
    expect(sheet.normalTexture?.image).toBe(data)
    expect(sheet.texture.image).toBe(data)
    expect(sheet.texture.flipY).toBe(true)
    image.data.fill(0)
    expect(alphaAt(sheet.texture, 0.5, 0.75)).toBe(1)
    expect(alphaAt(sheet.texture, 0.5, 0.25)).toBe(0)
    expect(imageSource(image, 'smooth')).toBe(canvas)
    expect(imageSource({ width: 2049, height: 1, data: new Uint8ClampedArray(2049 * 4) }, 'pixel')).toBe(canvas)
  } finally {
    vi.unstubAllGlobals()
  }
})

describe('frame math', () => {
  it('maps frame rectangles (top-left origin) to flipped-Y texture coordinates', () => {
    const uv = frameUv({ x: 16, y: 0, width: 16, height: 32 }, 64, 64, 0)
    expect(uv).toEqual({ u0: 0.25, u1: 0.5, v0: 0.5, v1: 1 })
    const inset = frameUv({ x: 0, y: 0, width: 16, height: 16 }, 64, 64, 0.5)
    expect(inset.u0).toBeCloseTo(0.5 / 64)
    expect(inset.u1).toBeCloseTo(15.5 / 64)
    expect(inset.v1).toBeCloseTo(1 - 0.5 / 64)
    // A 1-texel frame never inverts.
    const tiny = frameUv({ x: 3, y: 3, width: 1, height: 1 }, 8, 8, 2)
    expect(tiny.u0).toBeCloseTo(tiny.u1)
  })

  it('writes corner UVs mirrored by flips', () => {
    const uv = { u0: 0, v0: 0, u1: 1, v1: 1 }
    const out = new Float32Array(8)
    writeQuadUvs(uv, false, false, out)
    expect([...out]).toEqual([0, 1, 1, 1, 0, 0, 1, 0])
    writeQuadUvs(uv, true, false, out)
    expect([...out]).toEqual([1, 1, 0, 1, 1, 0, 0, 0])
    writeQuadUvs(uv, false, true, out)
    expect([...out]).toEqual([0, 0, 1, 0, 0, 1, 1, 1])
  })

  it('sizes quads from pixels per unit and places the pivot on the origin, mirrored by flips', () => {
    const center = quadLayout(32, 16, [0.5, 0.5], 16, false, false)
    expect(center).toEqual({ width: 2, height: 1, centerX: 0, centerY: 0 })
    const feet = quadLayout(16, 32, [0.5, 0], 16, false, false)
    expect(feet).toMatchObject({ width: 1, height: 2, centerX: 0, centerY: 1 })
    const corner = quadLayout(16, 16, [0, 0], 16, false, false)
    expect(corner).toMatchObject({ centerX: 0.5, centerY: 0.5 })
    const flipped = quadLayout(16, 16, [0.25, 0], 16, true, true)
    expect(flipped.centerX).toBeCloseTo(-0.25)
    expect(flipped.centerY).toBeCloseTo(-0.5)
  })
})

describe('animation timing', () => {
  const walk = { name: 'walk', frames: [4, 5, 6, 7], fps: 10, loop: true }
  const attack = { name: 'attack', frames: [0, 1, 2], fps: 10, loop: false }

  it('loops at the clip rate', () => {
    const a = new SpriteAnimator()
    a.play(walk)
    expect(a.frameIndex).toBe(4)
    a.advance(0.1)
    expect(a.frameIndex).toBe(5)
    a.advance(0.25)
    expect(a.frameIndex).toBe(7)
    a.advance(0.1)
    expect(a.frameIndex).toBe(4)
    expect(a.playing).toBe(true)
  })

  it('stops one-shot clips on their last frame and reports finishing once', () => {
    const a = new SpriteAnimator()
    a.play(attack)
    expect(a.advance(0.2)).toBe(false)
    expect(a.frameIndex).toBe(2)
    expect(a.advance(0.15)).toBe(true)
    expect(a.finished).toBe(true)
    expect(a.playing).toBe(false)
    expect(a.frameIndex).toBe(2)
    expect(a.advance(1)).toBe(false)
  })

  it('applies speed, ignores zero time (pause) and honours loop overrides', () => {
    const a = new SpriteAnimator()
    a.play(walk)
    a.speed = 2
    a.advance(0.1)
    expect(a.frameIndex).toBe(6)
    a.advance(0)
    expect(a.frameIndex).toBe(6)
    a.speed = 0
    a.advance(1)
    expect(a.frameIndex).toBe(6)
    a.speed = 1
    a.play(walk, false)
    a.advance(0.5)
    expect(a.finished).toBe(true)
    expect(a.frameIndex).toBe(7)
  })

  it('resolves clip frames by index or name and reports bad ones', () => {
    const names = ['idle', 'run']
    const problems: string[] = []
    const clip = resolveClip('x', { frames: [0, 'run', 9, 'nope'], fps: 8, loop: true }, (f) => (typeof f === 'number' ? (f < 2 ? f : -1) : names.indexOf(f)), problems)
    expect(clip?.frames).toEqual([0, 1])
    expect(problems).toHaveLength(2)
    expect(resolveClip('y', { frames: [5], fps: 8, loop: true }, () => -1)).toBeNull()
  })
})

describe('draw order', () => {
  const item = (id: number, z: number, renderOrder = 0): SortItem => ({ id, z, renderOrder, groupOrder: 0 })

  it('sorts back to front by depth first, then by order, then by creation', () => {
    const items = [item(1, 0.5, 10), item(2, 0.9, -5), item(3, 0.5, 2), item(4, 0.5, 2), item(5, 0.1)]
    items.sort(spriteDepthSort)
    expect(items.map((i) => i.id)).toEqual([2, 3, 4, 1, 5])
  })
})

describe('pixel-perfect camera fit', () => {
  it('picks the largest whole zoom that shows at least the design height', () => {
    // 10 units tall at 16 px per unit = 160 art pixels.
    expect(pixelPerfectFit(1600, 980, 5, 16)).toMatchObject({ zoom: 6 })
    const fit = pixelPerfectFit(1600, 980, 5, 16)
    expect(fit.halfHeight * 2).toBeGreaterThanOrEqual(10)
    expect(fit.halfHeight).toBeCloseTo(980 / 96 / 2)
    expect(fit.halfWidth).toBeCloseTo(1600 / 96 / 2)
    expect(pixelPerfectFit(640, 320, 5, 16).zoom).toBe(2)
    expect(pixelPerfectFit(300, 100, 5, 16).zoom).toBe(1)
  })
})

describe('texture preparation', () => {
  it('packs frames with gutters into an atlas', () => {
    const plan = planPaddedAtlas(Array.from({ length: 6 }, () => ({ width: 30, height: 20 })), 4)!
    expect(plan.placements).toHaveLength(6)
    for (const [i, a] of plan.placements.entries()) {
      for (const b of plan.placements.slice(i + 1)) {
        const apart = Math.abs(a.x - b.x) >= 38 || Math.abs(a.y - b.y) >= 28
        expect(apart).toBe(true)
      }
      expect(a.x).toBeGreaterThanOrEqual(4)
      expect(a.x + 30 + 4).toBeLessThanOrEqual(plan.width)
      expect(a.y + 20 + 4).toBeLessThanOrEqual(plan.height)
    }
    expect(planPaddedAtlas([{ width: 5000, height: 10 }], 4)).toBeNull()
  })

  it('draws a smooth sheet from pixels unpacked beforehand, and lets go of them after', async () => {
    const bitmap = { width: 8, height: 8, close: vi.fn() }
    const drawn: unknown[] = []
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap))
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage: (source: unknown) => drawn.push(source) }) }) })
    try {
      const image = { width: 8, height: 8 }
      const frames = [{ x: 0, y: 0, width: 8, height: 8, pivot: [0.5, 0.5] as [number, number] }]
      rememberFile(image, new Blob())
      await unpack([image, null])
      prepareSheet(image, null, frames, 'smooth')
      forgetUnpacked([image, null])
      expect(bitmap.close).toHaveBeenCalledTimes(1)
      prepareSheet(image, null, frames, 'smooth')
      expect(drawn).toEqual([bitmap, image])
      // A file that unpacks to another size (a drawing without one of its own) is drawn as it is.
      const other = { width: 9, height: 8 }
      rememberFile(other, new Blob())
      await unpack([other])
      prepareSheet(other, null, [{ ...frames[0]!, width: 9 }], 'smooth')
      expect(drawn.at(-1)).toBe(other)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('spreads colors into fully transparent texels without touching alpha', () => {
    // 3x1: red opaque, transparent black, transparent black.
    const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0])
    dilateAlpha(data, 3, 1, 1)
    expect([...data.slice(4, 8)]).toEqual([255, 0, 0, 0])
    expect([...data.slice(8, 12)]).toEqual([0, 0, 0, 0])
    dilateAlpha(data, 3, 1, 2)
    expect([...data.slice(8, 12)]).toEqual([255, 0, 0, 0])
  })
})

// --- loader -------------------------------------------------------------------------

function fakeIO(files: Record<string, string | { width: number; height: number }>) {
  const requests: string[] = []
  const io: SpriteAssetIO = {
    async fetchText(url) {
      requests.push(url)
      const file = files[url.split('?')[0]!]
      if (typeof file !== 'string') throw new Error('file not found')
      return file
    },
    async loadImage(url) {
      requests.push(url)
      const file = files[url.split('?')[0]!]
      if (!file || typeof file === 'string') throw new Error('file not found or not a valid image')
      return file
    },
  }
  return { io, requests, files }
}

const heroSheet = JSON.stringify({
  format: 'foliage.sprite',
  version: 1,
  image: 'hero.png',
  normalMap: 'hero_n.png',
  pixelsPerUnit: 16,
  filter: 'pixel',
  pivot: [0.5, 0],
  frames: { type: 'grid', frameWidth: 16, frameHeight: 24 },
  animations: { idle: { frames: [0, 1], fps: 4 }, run: { frames: [2, 3, 4, 5], fps: 12 }, land: { frames: [6, 7], fps: 10, loop: false } },
})

describe('sprite assets', () => {
  it('normalizes and resolves paths inside the project', () => {
    expect(normalizePath('art\\./chars/../hero.png')).toBe('art/hero.png')
    expect(normalizePath('../outside.png')).toBeNull()
    expect(resolveRelative('art/chars/hero.sprite.json', 'hero.png')).toBe('art/chars/hero.png')
    expect(resolveRelative('art/chars/hero.sprite.json', '../shared/n.png')).toBe('art/shared/n.png')
    expect(resolveRelative('hero.sprite.json', '../x.png')).toBeNull()
  })

  it('loads a sheet with its image and normal map relative to the sheet, with clips and pixel filtering', async () => {
    const { io, requests } = fakeIO({
      'art/hero.sprite.json': heroSheet,
      'art/hero.png': { width: 128, height: 24 },
      'art/hero_n.png': { width: 128, height: 24 },
    })
    const changes: string[] = []
    const assets = new SpriteAssets({ url: (p) => p, io, onChange: (a) => changes.push(`${a.path}:${a.state}`) })
    const asset = assets.get('art/hero.sprite.json')
    expect(asset.state).toBe('loading')
    await assets.whenSettled(['art/hero.sprite.json'])
    expect(asset.state).toBe('ready')
    expect(changes).toEqual(['art/hero.sprite.json:ready'])
    expect(requests).toEqual(['art/hero.sprite.json', 'art/hero.png', 'art/hero_n.png'])
    const data = asset.data!
    expect(data.frames).toHaveLength(8)
    expect(data.clips.get('run')?.frames).toEqual([2, 3, 4, 5])
    expect(data.texture.magFilter).toBe(NearestFilter)
    expect(data.texture.generateMipmaps).toBe(false)
    expect(data.normalTexture).not.toBeNull()
    expect(data.uvs[1]!.u0).toBeCloseTo((16 + PIXEL_INSET) / 128)
    expect([...asset.files].sort()).toEqual(['art/hero.png', 'art/hero.sprite.json', 'art/hero_n.png'])
    // Shared materials: one per lit / unlit.
    expect(asset.material(false)).toBeInstanceOf(MeshBasicMaterial)
    expect(asset.material(false)).toBe(asset.material(false))
    expect(asset.material(true)).toBeInstanceOf(MeshStandardMaterial)
    expect((asset.material(true) as MeshStandardMaterial).normalMap).toBe(data.normalTexture)
    expect((asset.material(false) as MeshBasicMaterial).toneMapped).toBe(false)
    // Drawn in one pass (three would draw transparent double-sided quads twice); the editor relies on this.
    for (const material of [asset.material(false)!, asset.material(true)!, assets.placeholder('empty'), assets.placeholder('error')]) expect(material.forceSinglePass).toBe(true)
    assets.dispose()
  })

  it('requests the normal map while the image is pending and tolerates its failure', async () => {
    const { io, requests } = fakeIO({ 'hero.sprite.json': heroSheet })
    let release!: () => void
    const image = new Promise<void>((resolve) => { release = resolve })
    io.loadImage = async (path) => {
      requests.push(path)
      if (path === 'hero_n.png') throw new Error('missing')
      await image
      return { width: 128, height: 24 }
    }
    const assets = new SpriteAssets({ url: (p) => p, io })
    const ready = assets.whenSettled(['hero.sprite.json'])
    await Promise.resolve()
    expect(requests).toEqual(['hero.sprite.json', 'hero.png', 'hero_n.png'])
    release()
    await ready
    const asset = assets.get('hero.sprite.json')
    expect(asset.state).toBe('ready')
    expect(asset.data!.normalTexture).toBeNull()
    expect(asset.data!.problems.join(' ')).toContain('missing')
    assets.dispose()
  })

  it('treats plain images as one centered frame at 100 px per unit', async () => {
    const { io } = fakeIO({ 'bg.png': { width: 400, height: 200 } })
    const assets = new SpriteAssets({ url: (p) => p, io })
    await assets.whenSettled(['bg.png'])
    const data = assets.get('bg.png').data!
    expect(data.frames).toEqual([{ x: 0, y: 0, width: 400, height: 200, pivot: [0.5, 0.5] }])
    expect(data.sheet.pixelsPerUnit).toBe(100)
    expect(data.sheet.filter).toBe('smooth')
  })

  it('reports missing files, invalid sheets and wrong extensions as errors without throwing', async () => {
    const { io } = fakeIO({ 'bad.sprite.json': '{ "image": 3 }', 'lost.sprite.json': JSON.stringify({ image: 'gone.png' }) })
    const errors: string[] = []
    const assets = new SpriteAssets({ url: (p) => p, io, onError: (a) => errors.push(a.error!) })
    const paths = ['missing.png', 'bad.sprite.json', 'lost.sprite.json', 'notes.txt']
    await assets.whenSettled(paths)
    for (const path of paths) expect(assets.get(path).state).toBe('error')
    const find = (text: string) => errors.some((e) => e.includes(text))
    expect(find('Image "missing.png" could not be loaded')).toBe(true)
    expect(find('Sprite sheet "bad.sprite.json" is not valid')).toBe(true)
    expect(find('Image "gone.png" (used by "lost.sprite.json")')).toBe(true)
    expect(find('"notes.txt" is not an image')).toBe(true)
    expect(assets.get('').state).toBe('loading')
    await assets.whenSettled([''])
    expect(assets.get('').state).toBe('empty')
  })

  it('reloads everything built from a changed file, keeping the old data until the new one is ready', async () => {
    const { io, requests, files } = fakeIO({ 'art/hero.sprite.json': heroSheet, 'art/hero.png': { width: 128, height: 24 }, 'art/hero_n.png': { width: 128, height: 24 } })
    const assets = new SpriteAssets({ url: (p) => p, io })
    const asset = assets.get('art/hero.sprite.json')
    await assets.whenSettled([asset.path])
    const before = asset.data!
    files['art/hero.png'] = { width: 64, height: 24 }
    files['art/hero_n.png'] = { width: 64, height: 24 }
    requests.length = 0
    assets.invalidate('art/hero.png')
    expect(asset.data).toBe(before)
    await assets.whenSettled([asset.path])
    expect(asset.data).not.toBe(before)
    expect(asset.data!.frames).toHaveLength(4)
    // Reloads bypass URL caches.
    expect(requests.every((r) => r.includes('reload='))).toBe(true)
    assets.invalidate('unrelated.png')
    expect(asset.state).toBe('ready')
    // A folder made anywhere else reloads nothing; one it has files in does.
    await assets.whenSettled([asset.path])
    requests.length = 0
    assets.invalidateFolder('artwork')
    assets.invalidateFolder('.foliage/types')
    expect(requests).toEqual([])
    assets.invalidateFolder('art')
    expect(requests.length).toBeGreaterThan(0)
    await assets.whenSettled([asset.path])
  })
})

// --- view ---------------------------------------------------------------------------

const component = (values: Partial<SpriteComponent>) => SpriteComponentSchema.parse(values)

describe('sprite view', () => {
  async function setup() {
    const { io } = fakeIO({ 'art/hero.sprite.json': heroSheet, 'art/hero.png': { width: 128, height: 24 }, 'art/hero_n.png': { width: 128, height: 24 } })
    let changes = 0
    const assets = new SpriteAssets({ url: (p) => p, io })
    const problems: string[] = []
    const view = new SpriteView(assets, { onChange: () => changes++, onProblem: (_v, m) => problems.push(m) })
    return { assets, view, problems, changes: () => changes }
  }

  it('shows nothing while loading, then the autoplayed animation at the frame size and pivot', async () => {
    const { assets, view, changes } = await setup()
    view.apply(component({ image: 'art/hero.sprite.json', animation: 'run', color: '#ff0000', opacity: 0.5, order: 3 }))
    expect(view.object.visible).toBe(false)
    await assets.whenSettled(['art/hero.sprite.json'])
    expect(changes()).toBe(1)
    expect(view.object.visible).toBe(true)
    expect(view.frameIndex).toBe(2)
    expect(view.layout).toMatchObject({ width: 1, height: 1.5, centerX: 0, centerY: 0.75 })
    expect(view.object.scale.toArray()).toEqual([1, 1.5, 1])
    expect(view.object.position.y).toBeCloseTo(0.75)
    expect(view.object.renderOrder).toBe(3)
    const color = view.object.geometry.getAttribute('color') as BufferAttribute
    expect(color.getX(0)).toBeCloseTo(1)
    expect(color.getY(0)).toBeCloseTo(0)
    expect(color.getW(0)).toBeCloseTo(0.5)
    view.update(1 / 12)
    expect(view.frameIndex).toBe(3)
  })

  it('plays, ignores repeated play calls, stops, shows frames and calls onFinish once', async () => {
    const { assets, view, problems } = await setup()
    view.apply(component({ image: 'art/hero.sprite.json', animation: 'idle' }))
    await assets.whenSettled(['art/hero.sprite.json'])
    view.update(0.3)
    expect(view.frameIndex).toBe(1)
    view.play('idle')
    expect(view.frameIndex).toBe(1)
    let finished = 0
    view.play('land', { onFinish: () => finished++ })
    expect(view.frameIndex).toBe(6)
    view.update(0.1)
    expect(view.frameIndex).toBe(7)
    view.update(0.15)
    expect(finished).toBe(1)
    expect(view.animator.finished).toBe(true)
    view.update(1)
    expect(finished).toBe(1)
    expect(view.play('fly')).toBe(false)
    expect(problems[0]).toContain('has no animation "fly" (it has: idle, run, land)')
    view.play('run')
    view.update(1 / 12)
    view.stop()
    view.update(1)
    expect(view.frameIndex).toBe(3)
    view.setFrame(5)
    expect(view.frameIndex).toBe(5)
  })

  it('remembers animations requested before the sheet loaded, flips UVs, and shows placeholders', async () => {
    const { assets, view } = await setup()
    view.apply(component({ image: 'art/hero.sprite.json', autoplay: false, frame: 4 }))
    view.play('run')
    await assets.whenSettled(['art/hero.sprite.json'])
    expect(view.frameIndex).toBe(2)
    const uv = view.object.geometry.getAttribute('uv') as BufferAttribute
    const left = uv.getX(0)
    view.apply({ ...view.component, flipX: true })
    expect(uv.getX(0)).toBeGreaterThan(left)
    expect(view.layout.centerX).toBeCloseTo(0)

    view.setImage('missing.png')
    await assets.whenSettled(['missing.png'])
    expect(view.state).toBe('error')
    expect(view.object.visible).toBe(true)
    expect(view.object.material).toBe(assets.placeholder('error'))
    view.setImage('')
    await assets.whenSettled([''])
    expect(view.object.material).toBe(assets.placeholder('empty'))
  })

  it('turns billboards towards the camera through the world matrix', async () => {
    const { assets, view } = await setup()
    const group = new Group()
    group.add(view.object)
    view.apply(component({ image: 'art/hero.sprite.json', billboard: 'upright' }))
    await assets.whenSettled(['art/hero.sprite.json'])
    expect(view.object.matrixWorldAutoUpdate).toBe(false)
    const camera = new PerspectiveCamera()
    camera.position.set(10, 5, 0)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    group.updateMatrixWorld(true)
    view.faceCamera(camera)
    // The quad's +Z (its facing) points along +X towards the camera, staying upright.
    const e = view.object.matrixWorld.elements
    const zAxis = [e[8]!, e[9]!, e[10]!]
    expect(zAxis[0]).toBeCloseTo(1)
    expect(zAxis[1]).toBeCloseTo(0)
    expect(e[13]).toBeCloseTo(0.75) // pivot at the feet: the center is half the height up
  })
})

describe('what an auto collider fits on a sprite', () => {
  /** The hero sheet (8 frames of 16 x 24 px, feet pivot) with pixels: idle frames drawn narrow, a run frame filling its frame. */
  function drawnHero() {
    const data = new Uint8ClampedArray(128 * 24 * 4)
    const fill = (frame: number, x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[(y * 128 + frame * 16 + x) * 4 + 3] = 255
    }
    fill(0, 4, 6, 13, 24)
    fill(1, 5, 4, 12, 24)
    fill(2, 0, 0, 16, 24)
    return { width: 128, height: 24, data }
  }

  it('fits the idle pose\'s drawn pixels (not the frame, not the animation playing) and mirrors with the sprite', async () => {
    const { io } = fakeIO({ 'art/hero.sprite.json': heroSheet, 'art/hero.png': drawnHero() as never, 'art/hero_n.png': { width: 128, height: 24 } })
    const assets = new SpriteAssets({ url: (p) => p, io })
    const view = new SpriteView(assets)
    view.apply(component({ image: 'art/hero.sprite.json', animation: 'run' }))
    expect(view.autoFit()).toBeNull()
    await assets.whenSettled(['art/hero.sprite.json'])
    // Idle frames 0 and 1: x 4..13 px around the 8 px pivot, up to 4 px from the top; 16 px per meter.
    const fit = view.autoFit()!
    expect(fit).toEqual({ shape: 'box', width: 9 / 16, height: 20 / 16, centerX: 0.5 / 16, centerY: 10 / 16 })
    expect(view.layout).toMatchObject({ width: 1, height: 1.5 })
    view.apply(component({ image: 'art/hero.sprite.json', animation: 'run', flipX: true }))
    expect(view.autoFit()!.centerX).toBe(-0.5 / 16)
  })

  it('fits the frame when the pixels cannot be read', async () => {
    const { io } = fakeIO({ 'art/hero.sprite.json': heroSheet, 'art/hero.png': { width: 128, height: 24 }, 'art/hero_n.png': { width: 128, height: 24 } })
    const assets = new SpriteAssets({ url: (p) => p, io })
    const view = new SpriteView(assets)
    view.apply(component({ image: 'art/hero.sprite.json', animation: 'idle' }))
    await assets.whenSettled(['art/hero.sprite.json'])
    expect(view.autoFit()).toBeNull()
  })
})
