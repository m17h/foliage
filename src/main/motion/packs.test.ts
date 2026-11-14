import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { buildHero, buildMotionLibrary } from '../../../scripts/test-models.mjs'
import { GltfMotionSource, parseSidecar, writeMotionGlb } from '../../shared/motion'
import { licenseName, PackStore, packIdFrom, useClip, type ProjectFiles } from './packs'
import { readZip } from './zip'

const root = mkdtempSync(join(tmpdir(), 'foliage-motion-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** A stored (uncompressed) zip, enough to test the reader. */
function zip(files: Record<string, Uint8Array | string>): Uint8Array {
  const enc = new TextEncoder()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content
    const nameBytes = enc.encode(name)
    const local = new Uint8Array(30 + nameBytes.length + data.length)
    const dv = new DataView(local.buffer)
    dv.setUint32(0, 0x04034b50, true)
    dv.setUint16(8, 0, true)
    dv.setUint32(18, data.length, true)
    dv.setUint32(22, data.length, true)
    dv.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    local.set(data, 30 + nameBytes.length)
    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(10, 0, true)
    cv.setUint32(20, data.length, true)
    cv.setUint32(24, data.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    locals.push(local)
    centrals.push(central)
    offset += local.length
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, centrals.length, true)
  ev.setUint16(10, centrals.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)
  const out = new Uint8Array(offset + cdSize + 22)
  let at = 0
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** An in-memory project. */
function memoryProject(initial: Record<string, Uint8Array | string> = {}): ProjectFiles & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? new TextEncoder().encode(v) : v]))
  return {
    files,
    async read(path) {
      return files.get(path) ?? null
    },
    async write(path, data) {
      files.set(path, typeof data === 'string' ? new TextEncoder().encode(data) : data)
    },
  }
}

const LICENSE = 'License:\nCC0 1.0 Universal (CC0 1.0)\nPublic Domain Dedication\nhttps://creativecommons.org/publicdomain/zero/1.0/\n'

describe('motion packs', () => {
  const store = new PackStore(join(root, 'packs'))

  it('installs from a folder: animation files and the license, with an index of clip facts', async () => {
    const src = join(root, 'Basic Motion Pack')
    mkdirSync(join(src, 'glTF'), { recursive: true })
    writeFileSync(join(src, 'glTF', 'Basic.glb'), buildMotionLibrary())
    writeFileSync(join(src, 'glTF', 'notes.fbx'), 'not read')
    writeFileSync(join(src, 'License.txt'), LICENSE)
    const info = await store.install(src)
    expect(info.manifest).toMatchObject({ id: 'basic-motion-pack', name: 'Basic Motion Pack', files: ['Basic.glb'], license: 'CC0 1.0 Universal (public domain dedication)', licenseSource: 'License.txt (inside the pack)' })
    expect(info.clips).toBe(8)
    expect(info.index!.clips.find((c) => c.name === 'Attack_Heavy_TwoHanded')).toMatchObject({ category: 'combat', file: 'Basic.glb', tags: expect.arrayContaining(['two-handed']) })
    expect((await store.list()).map((p) => p.manifest.id)).toEqual(['basic-motion-pack'])
    // Installing again returns the installed pack.
    expect((await store.install(src)).manifest.id).toBe('basic-motion-pack')
    expect((await store.list())).toHaveLength(1)
  })

  it('installs from a .zip, skipping files without animations', async () => {
    const path = join(root, 'Hero Moves[Standard].zip')
    writeFileSync(path, zip({ 'Hero Moves/Godot/HeroMoves.glb': buildHero(), 'Hero Moves/README.txt': 'readme', 'Hero Moves/License.txt': LICENSE, 'Hero Moves/empty.glb': new Uint8Array(4) }))
    expect(readZip(new Uint8Array(readFileSync(path))).map((e) => e.name)).toContain('Hero Moves/Godot/HeroMoves.glb')
    const info = await store.install(path)
    expect(info.manifest.id).toBe('hero-moves-standard')
    expect(info.manifest.files).toEqual(['HeroMoves.glb'])
    expect(info.manifest.license).toMatch(/^CC0/)
  })

  it('refuses unsafe reads', async () => {
    await expect(store.read('basic-motion-pack', '../../secret.glb')).rejects.toThrow(/not a file of a motion pack/)
    await expect(store.read('basic-motion-pack', 'Other.glb')).rejects.toThrow(/has no file/)
    await expect(store.read('Nope!', 'Basic.glb')).rejects.toThrow()
  })

  it('lists packs that come with the app as bundled: readable, never removed; installed packs can be removed', async () => {
    const bundled = new PackStore(join(root, 'bundled'))
    const src = join(root, 'Shipped Moves')
    mkdirSync(src, { recursive: true })
    writeFileSync(join(src, 'Shipped.glb'), buildMotionLibrary())
    writeFileSync(join(src, 'License.txt'), LICENSE)
    await bundled.install(src, { id: 'shipped-moves' })
    const both = new PackStore(join(root, 'user-packs'), join(root, 'bundled'))
    const extra = join(root, 'Extra Moves')
    mkdirSync(extra, { recursive: true })
    writeFileSync(join(extra, 'Extra.glb'), buildHero())
    await both.install(extra)
    expect((await both.list()).map((p) => [p.manifest.id, !!p.bundled])).toEqual([['extra-moves', false], ['shipped-moves', true]])
    expect((await both.read('shipped-moves', 'Shipped.glb')).byteLength).toBeGreaterThan(100)
    // Installing the shipped pack again is a no-op that keeps the bundled copy.
    expect((await both.install(src, { id: 'shipped-moves' })).bundled).toBe(true)
    await expect(both.remove('shipped-moves')).rejects.toThrow(/comes with the app/)
    await both.remove('extra-moves')
    expect((await both.list()).map((p) => p.manifest.id)).toEqual(['shipped-moves'])
  })

  it('names packs and licenses', () => {
    expect(packIdFrom('Universal Animation Library[Standard].zip')).toBe('universal-animation-library-standard')
    expect(licenseName(LICENSE)).toMatch(/^CC0/)
  })
})

describe('copying clips into a project', () => {
  const store = new PackStore(join(root, 'packs'))
  const ref = (clip: string) => `pack:basic-motion-pack/Basic.glb#${clip}`

  it('copies only the clips used into the project library and lists it in the model sidecar', async () => {
    const project = memoryProject()
    const first = await useClip(store, project, { ref: ref('Walk_Loop'), model: 'assets/hero.glb' })
    expect(first).toMatchObject({ library: 'assets/motion/basic-motion-pack.glb', clip: 'Walk_Loop', added: true, clips: 1, sidecar: 'assets/hero.motion.json' })
    const second = await useClip(store, project, { ref: ref('Attack_Heavy_TwoHanded'), model: 'assets/hero.glb' })
    expect(second).toMatchObject({ added: true, clips: 2 })
    const again = await useClip(store, project, { ref: ref('Walk_Loop'), model: 'assets/hero.glb' })
    expect(again).toMatchObject({ added: false, clips: 2 })
    const lib = GltfMotionSource.fromBytes(project.files.get('assets/motion/basic-motion-pack.glb')!)
    expect(lib.clips.map((c) => c.name)).toEqual(['Walk_Loop', 'Attack_Heavy_TwoHanded'])
    expect(lib.json.asset?.extras).toMatchObject({ foliagePack: 'basic-motion-pack' })
    const sidecar = parseSidecar(new TextDecoder().decode(project.files.get('assets/hero.motion.json')!))
    expect(sidecar).toMatchObject({ ok: true, sidecar: { libraries: ['assets/motion/basic-motion-pack.glb'] } })
    // Much smaller than the pack file: only two clips, rest-pose tracks dropped, no mesh.
    expect(project.files.get('assets/motion/basic-motion-pack.glb')!.byteLength).toBeLessThan(buildMotionLibrary().byteLength / 2)
  })

  it('extends a library written before the rename to Foliage (asset.extras.agePack)', async () => {
    const project = memoryProject()
    await useClip(store, project, { ref: ref('Walk_Loop') })
    const path = 'assets/motion/basic-motion-pack.glb'
    const current = GltfMotionSource.fromBytes(project.files.get(path)!)
    const legacy = writeMotionGlb({ rig: current.rig, clips: current.clips.map((c) => current.clip(c.index)), extras: { agePack: 'basic-motion-pack', agePackFile: 'Basic.glb' } })
    project.files.set(path, legacy)
    const result = await useClip(store, project, { ref: ref('Idle_Loop') })
    expect(result).toMatchObject({ library: path, added: true, clips: 2 })
    expect(GltfMotionSource.fromBytes(project.files.get(path)!).json.asset?.extras).toMatchObject({ foliagePack: 'basic-motion-pack' })
  })

  it('never replaces another file, and keeps the sidecar settings', async () => {
    const theirs = new TextEncoder().encode('their own file')
    const project = memoryProject({
      'assets/motion/basic-motion-pack.glb': theirs,
      'assets/hero.motion.json': JSON.stringify({ libraries: ['assets/other.glb'], map: { hand_l: 'HandL' }, retarget: { feet: 'fk' } }),
    })
    const result = await useClip(store, project, { ref: ref('Idle_Loop'), model: 'assets/hero.glb' })
    expect(result.library).toBe('assets/motion/basic-motion-pack 2.glb')
    expect(project.files.get('assets/motion/basic-motion-pack.glb')).toBe(theirs)
    const sidecar = parseSidecar(new TextDecoder().decode(project.files.get('assets/hero.motion.json')!))
    expect(sidecar).toMatchObject({ ok: true, sidecar: { libraries: ['assets/other.glb', 'assets/motion/basic-motion-pack 2.glb'], map: { hand_l: 'HandL' }, retarget: { feet: 'fk' } } })
  })

  it('does not overwrite a sidecar it cannot read, and rejects unknown clips and bad references', async () => {
    const project = memoryProject({ 'assets/hero.motion.json': '{ broken' })
    await expect(useClip(store, project, { ref: ref('Idle_Loop'), model: 'assets/hero.glb' })).rejects.toThrow(/can't be updated/)
    expect(new TextDecoder().decode(project.files.get('assets/hero.motion.json')!)).toBe('{ broken')
    await expect(useClip(store, project, { ref: ref('Moonwalk') })).rejects.toThrow(/has no clip "Moonwalk"/)
    await expect(useClip(store, project, { ref: 'pack:basic-motion-pack/../x.glb#Walk' })).rejects.toThrow(/not a motion pack clip/)
  })
})
