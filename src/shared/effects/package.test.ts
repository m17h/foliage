import { describe, expect, it } from 'vitest'
import { EffectSim, PARTICLE_STRIDE } from '../../runtime/effects/sim'
import { bytesToBase64 } from '../pixel/base64'
import { validateSound } from '../sound/format'
import { validateEffect, type EffectDoc } from './format'
import type { EffectRaw } from './edit'
import {
  checkEffectPackage,
  effectFileRefs,
  effectPackageText,
  joinProjectPath,
  packEffect,
  readEffectPackage,
  safePackagePath,
  unpackEffect,
  useEffectPackage,
  type ProjectFileAccess,
} from './package'

const enc = new TextEncoder()
const dec = new TextDecoder()
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 1, 2, 3])

/** An in-memory project. */
function project(files: Record<string, string | Uint8Array>): ProjectFileAccess & { files: Map<string, Uint8Array> } {
  const map = new Map(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? enc.encode(v) : v]))
  return {
    files: map,
    read: async (path) => map.get(path) ?? null,
    write: async (path, data) => void map.set(path, typeof data === 'string' ? enc.encode(data) : data),
  }
}

const coinEffect = (): EffectRaw => ({
  format: 'foliage.effect',
  version: 1,
  name: 'Coin burst',
  loop: false,
  duration: 0.8,
  sound: 'sounds/coin.sound.json',
  pixel: { palette: 'art/palette.pixel.json' },
  emitters: [
    { name: 'coins', rate: 0, bursts: [{ time: 0, count: 8 }], lifetime: [0.4, 0.7], speed: [2, 4], render: { shape: 'square', picture: { file: 'art/fx/coin.pixel.json', play: 'fps' } } },
    { name: 'glints', rate: 20, lifetime: 0.3, render: { shape: 'spark', picture: { file: 'art/glint.sprite.json' } } },
    { name: 'dust', rate: 5, lifetime: 0.5, render: { picture: { file: 'art/fx/coin.pixel.json' } } },
  ],
  hand: { coins: ['speed'] },
})

const sourceProject = () =>
  project({
    'effects/coin-burst.effect.json': JSON.stringify(coinEffect()),
    'art/fx/coin.pixel.json': '{"format":"foliage.pixel","width":8,"height":8}',
    'art/glint.sprite.json': JSON.stringify({ format: 'foliage.sprite', image: 'sheets/glint.png', normalMap: 'missing_n.png', frames: { type: 'grid', frameWidth: 4, frameHeight: 4 } }),
    'art/sheets/glint.png': PNG,
    'art/palette.pixel.json': '{"format":"foliage.pixel","width":4,"height":1}',
    'sounds/coin.sound.json': JSON.stringify({ format: 'foliage.sound', files: ['sounds/coin.wav', 'sounds/gone.wav'] }),
    'sounds/coin.wav': new Uint8Array([82, 73, 70, 70, 1, 2]),
  })

describe('effect packages', () => {
  it('packs an effect with its pictures, sheet image, palette and sound, rewriting every path', async () => {
    const p = sourceProject()
    const { pkg, missing } = await packEffect(coinEffect(), p.read)
    expect(pkg.name).toBe('Coin burst')
    expect(pkg.files.map((f) => f.path).sort()).toEqual(['files/coin.pixel.json', 'files/coin.sound.json', 'files/coin.wav', 'files/glint.png', 'files/glint.sprite.json', 'files/palette.pixel.json'])
    // The same picture used twice is packed once.
    expect(effectFileRefs(pkg.effect).sort()).toEqual(['files/coin.pixel.json', 'files/coin.sound.json', 'files/glint.sprite.json', 'files/palette.pixel.json'])
    const sheet = JSON.parse(dec.decode(pkg.files.find((f) => f.path === 'files/glint.sprite.json')!.bytes))
    expect(sheet.image).toBe('glint.png')
    expect(sheet.normalMap).toBeUndefined()
    const sound = JSON.parse(dec.decode(pkg.files.find((f) => f.path === 'files/coin.sound.json')!.bytes))
    expect(sound.files).toEqual(['files/coin.wav'])
    expect(missing.sort()).toEqual(['art/missing_n.png', 'sounds/gone.wav'])
    // Hand-set marks travel with it.
    expect(pkg.effect.hand).toEqual({ coins: ['speed'] })
  })

  it('leaves out a picture it cannot read, and its setting (the engine shape shows instead)', async () => {
    const raw = coinEffect()
    const { pkg, missing } = await packEffect(raw, project({}).read)
    expect(missing).toContain('art/fx/coin.pixel.json')
    expect(pkg.files).toEqual([])
    expect(effectFileRefs(pkg.effect)).toEqual([])
    expect(validateEffect(pkg.effect).ok).toBe(true)
  })

  it('keeps two different files with one name apart', async () => {
    const raw: EffectRaw = { format: 'foliage.effect', name: 'Two', emitters: [{ name: 'a', render: { picture: { file: 'a/spark.png' } } }, { name: 'b', render: { picture: { file: 'b/spark.png' } } }] }
    const { pkg } = await packEffect(raw, project({ 'a/spark.png': PNG, 'b/spark.png': new Uint8Array([...PNG, 9]) }).read)
    expect(pkg.files.map((f) => f.path)).toEqual(['files/spark.png', 'files/spark-2.png'])
  })

  it('round-trips through one .effect file', async () => {
    const { pkg } = await packEffect(coinEffect(), sourceProject().read, { thumbnail: PNG })
    const back = readEffectPackage(effectPackageText(pkg))
    expect(back.ok).toBe(true)
    if (!back.ok) return
    expect(back.pkg.name).toBe(pkg.name)
    expect(back.pkg.effect).toEqual(pkg.effect)
    expect(back.pkg.files.map((f) => [f.path, [...f.bytes]])).toEqual(pkg.files.map((f) => [f.path, [...f.bytes]]))
    expect([...back.pkg.thumbnail!]).toEqual([...PNG])
  })

  it('uses a package in another project: effects/<name>.effect.json, files in effects/<name>/, paths rewritten', async () => {
    const { pkg } = await packEffect(coinEffect(), sourceProject().read)
    const target = project({})
    const used = await useEffectPackage(pkg, target)
    expect(used).toMatchObject({ path: 'effects/coin-burst.effect.json', reused: false })
    const effect = JSON.parse(dec.decode(target.files.get(used.path)!))
    expect(effectFileRefs(effect).sort()).toEqual(['effects/coin-burst/coin.pixel.json', 'effects/coin-burst/coin.sound.json', 'effects/coin-burst/glint.sprite.json', 'effects/coin-burst/palette.pixel.json'])
    for (const ref of effectFileRefs(effect)) expect(target.files.has(ref)).toBe(true)
    // The sheet finds its image beside it; the sound its audio file by project path.
    const sheet = JSON.parse(dec.decode(target.files.get('effects/coin-burst/glint.sprite.json')!))
    expect(target.files.has(joinProjectPath('effects/coin-burst', sheet.image)!)).toBe(true)
    const sound = JSON.parse(dec.decode(target.files.get('effects/coin-burst/coin.sound.json')!))
    expect(sound.files).toEqual(['effects/coin-burst/coin.wav'])
    expect(validateEffect(effect).ok).toBe(true)
  })

  it('takes the audio of a sound made by a program, never its code', async () => {
    const p = project({ 'sounds/coin.sound.json': JSON.stringify({ name: 'Coin', code: 'sounds/coin.js', takes: 2, volume: 0.5, sliders: { drive: { value: 0.4 } } }), 'sounds/coin.js': 'export default 1' })
    const raw: EffectRaw = { format: 'foliage.effect', name: 'Coin', sound: 'sounds/coin.sound.json', emitters: [{ name: 'a' }] }
    const { pkg, missing } = await packEffect(raw, p.read, { madeSound: async () => [1, 2].map((n) => ({ path: `coin-${n}.ogg`, bytes: new Uint8Array([n]) })) })
    expect(missing).toEqual([])
    expect(pkg.files.map((f) => f.path)).toEqual(['files/coin-1.ogg', 'files/coin-2.ogg', 'files/coin.sound.json'])
    const sound = JSON.parse(dec.decode(pkg.files[2]!.bytes))
    expect(sound).toEqual({ name: 'Coin', volume: 0.5, files: ['files/coin-1.ogg', 'files/coin-2.ogg'] })
    expect(validateSound(sound).ok).toBe(true)
    expect(readEffectPackage(effectPackageText(pkg)).ok).toBe(true)
    // Never made: left out, and said.
    const without = await packEffect(raw, p.read)
    expect(without.missing).toEqual(['sounds/coin.sound.json'])
    expect(without.pkg.effect.sound).toBeUndefined()
  })

  it('a used effect plays exactly as the original', async () => {
    const original = coinEffect()
    const { pkg } = await packEffect(original, sourceProject().read)
    const target = project({})
    const used = await useEffectPackage(pkg, target)
    const copy = JSON.parse(dec.decode(target.files.get(used.path)!)) as EffectRaw
    const doc = (raw: EffectRaw) => {
      const r = validateEffect(raw)
      if (!r.ok) throw new Error(r.error)
      return r.doc
    }
    // Only where the files are differs.
    const withoutFiles = (d: EffectDoc) => ({ ...d, sound: undefined, pixel: { ...d.pixel, palette: undefined }, emitters: d.emitters.map((e) => ({ ...e, render: { ...e.render, picture: e.render.picture ? { ...e.render.picture, file: '' } : undefined } })) })
    expect(withoutFiles(doc(copy))).toEqual(withoutFiles(doc(original)))
    const run = (d: EffectDoc) => {
      const sim = new EffectSim(d, { seed: 11 })
      const frame = { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], windX: 0, windZ: 0, ground: () => 0 }
      for (let i = 0; i < 20; i++) sim.step(1 / 30, frame)
      return sim.emitters.map((e) => [...e.data.slice(0, e.count * PARTICLE_STRIDE)])
    }
    expect(run(doc(copy))).toEqual(run(doc(original)))
  })

  it('never writes over a different file: a taken name moves on, the same effect is found again', async () => {
    const { pkg } = await packEffect(coinEffect(), sourceProject().read)
    const target = project({ 'effects/coin-burst.effect.json': '{"other":true}', 'effects/coin-burst-2/coin.wav': new Uint8Array([1]) })
    const first = await useEffectPackage(pkg, target)
    expect(first.path).toBe('effects/coin-burst-3.effect.json')
    expect(dec.decode(target.files.get('effects/coin-burst.effect.json')!)).toBe('{"other":true}')
    expect([...target.files.get('effects/coin-burst-2/coin.wav')!]).toEqual([1])
    const again = await useEffectPackage(pkg, target)
    expect(again).toMatchObject({ path: 'effects/coin-burst-3.effect.json', reused: true, written: [] })
  })

  it('an effect without files is one file', async () => {
    const raw: EffectRaw = { format: 'foliage.effect', name: 'Puff', emitters: [{ name: 'main', rate: 4 }] }
    const { pkg } = await packEffect(raw, project({}).read)
    const target = project({})
    const used = await useEffectPackage(pkg, target)
    expect([...target.files.keys()]).toEqual(['effects/puff.effect.json'])
    expect(used.written).toEqual(['effects/puff.effect.json'])
  })
})

describe('untrusted packages', () => {
  const base = (over: Record<string, unknown> = {}) => ({
    format: 'foliage.effect-package',
    version: 1,
    name: 'Bad',
    effect: { format: 'foliage.effect', name: 'Bad', emitters: [{ name: 'main', render: { picture: { file: 'files/a.png' } } }] },
    files: [{ path: 'files/a.png', data: bytesToBase64(PNG) }],
    ...over,
  })
  const read = (value: unknown) => readEffectPackage(JSON.stringify(value))

  it('accepts a good one', () => {
    expect(read(base()).ok).toBe(true)
  })

  it.each([
    ['../evil.png'],
    ['files/../evil.png'],
    ['files/sub/evil.png'],
    ['/etc/passwd.png'],
    ['C:/Windows/evil.png'],
    ['files\\..\\evil.png'],
    ['files/con.png'],
    ['files/.hidden.png'],
    ['files/evil.exe'],
    ['files/evil.js'],
    ['files/a.png.'],
    ['files/'],
  ])('refuses the path %s', (path) => {
    expect(safePackagePath(path)).toBe(false)
    const result = read(base({ files: [{ path, data: bytesToBase64(PNG) }], effect: { format: 'foliage.effect', name: 'Bad', emitters: [{ name: 'main', render: { picture: { file: path } } }] } }))
    expect(result.ok).toBe(false)
  })

  it('refuses an effect that names a file not in the package (it could reach other project files)', () => {
    const result = read(base({ effect: { format: 'foliage.effect', name: 'Bad', emitters: [{ name: 'main', render: { picture: { file: 'scenes/main.scene.json' } } }] } }))
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error).toMatch(/not in it|not a picture/)
  })

  it('refuses an effect the format does not allow', () => {
    expect(read(base({ effect: { format: 'foliage.effect', emitters: [] } })).ok).toBe(false)
    expect(read(base({ effect: { format: 'foliage.effect', emitters: [{ name: 'main', script: 'alert(1)' }] } })).ok).toBe(false)
  })

  it('refuses the same file twice, also in another case', () => {
    expect(read(base({ files: [{ path: 'files/a.png', data: bytesToBase64(PNG) }, { path: 'files/A.png', data: bytesToBase64(PNG) }] })).ok).toBe(false)
  })

  it('refuses a sheet whose image is elsewhere', () => {
    const sheet = enc.encode(JSON.stringify({ format: 'foliage.sprite', image: '../../secret.png' }))
    const result = checkEffectPackage({ name: 'S', effect: { format: 'foliage.effect', name: 'S', emitters: [{ name: 'main', render: { picture: { file: 'files/s.sprite.json' } } }] }, files: [{ path: 'files/s.sprite.json', bytes: sheet }] })
    expect(result.ok).toBe(false)
  })

  it('refuses files over the limits and things that are not packages', () => {
    const big = new Uint8Array(9 * 1024 * 1024)
    expect(checkEffectPackage({ name: 'Big', effect: base().effect as Record<string, unknown>, files: [{ path: 'files/a.png', bytes: big }] }).ok).toBe(false)
    expect(readEffectPackage('not json').ok).toBe(false)
    expect(read({ format: 'something.else' }).ok).toBe(false)
    expect(read(base({ files: [{ path: 'files/a.png', data: '***' }] })).ok).toBe(false)
  })

  it('drops a thumbnail that is not a PNG', () => {
    const result = read(base({ thumbnail: bytesToBase64(enc.encode('<svg/>')) }))
    expect(result.ok && result.pkg.thumbnail).toBe(null)
  })

  it('unpacks only inside the folder it is given', async () => {
    const result = read(base())
    if (!result.ok) throw new Error(result.error)
    const { files } = unpackEffect(result.pkg, 'effects/bad')
    expect(files.map((f) => f.path)).toEqual(['effects/bad/a.png'])
  })
})
