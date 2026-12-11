import { describe, expect, it } from 'vitest'
import { Box3, type Bone, type SkinnedMesh, Vector3 } from 'three'
import { ModelComponentSchema } from '@shared/scene'
import { buildCrate, buildCritter, buildHero, buildWindmill } from '../../../../scripts/test-models.mjs'
import { planCollider, shapeVolume } from '../../physics/colliders'
import { createTestGame } from '../../testing'
import {
  bakeCamera,
  contactSheet,
  directionFacings,
  directionNames,
  findClip,
  fitBounds,
  fitCanvas,
  fitPoint,
  gltfSummary,
  hashBytes,
  ISOMETRIC_Y_SCALE,
  makeInPlace,
  ModelAssets,
  ModelView,
  modelFit,
  PART_FLAG_THIN,
  readGltfInfo,
  resolveModelBuffers,
  rootTravel,
  sanitizeName,
  unsupportedMessage,
  viewToPixel,
  type ModelBuffers,
  type ModelTemplate,
} from './index'

const FILES: Record<string, Uint8Array | string> = {
  'assets/hero.glb': buildHero(),
  'assets/critter.glb': buildCritter(),
  'assets/windmill.glb': buildWindmill(),
  ...Object.fromEntries(Object.entries(buildCrate()).map(([name, data]) => [`assets/${name}`, data])),
}

const io = {
  async fetchBinary(url: string): Promise<ArrayBuffer> {
    const path = url.split('?')[0]!
    const data = FILES[path]
    if (data === undefined) throw new Error('file not found')
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  },
}

async function load(path: string): Promise<ModelTemplate> {
  const assets = new ModelAssets({ url: (p) => p, io })
  await assets.whenSettled([path])
  const asset = assets.get(path)
  if (!asset.data) throw new Error(asset.error ?? 'not loaded')
  return asset.data
}

const component = (fields: Record<string, unknown> = {}) => ModelComponentSchema.parse(fields)

describe('procedural test models', () => {
  it('are deterministic', () => {
    expect(hashBytes(buildHero())).toBe(hashBytes(buildHero()))
    expect(hashBytes(buildCritter())).toBe(hashBytes(buildCritter()))
    expect(buildCrate()['crate.gltf']).toBe(buildCrate()['crate.gltf'])
  })
})

describe('readGltfInfo', () => {
  it('describes a skinned glb without three.js', () => {
    const read = readGltfInfo(buildHero())
    expect(read.ok).toBe(true)
    if (!read.ok) return
    const info = read.info
    expect(info.clips.map((c) => c.name)).toEqual(['Idle', 'Walk', 'Run', 'Jump', 'Wave'])
    expect(info.clips.find((c) => c.name === 'Run')!.duration).toBeCloseTo(0.6, 3)
    expect(info.bones).toContain('HandR') // "Hand.R" in the file, three's spelling
    expect(info.bones).toHaveLength(19)
    expect(info.triangles).toBe(288)
    expect(info.skins).toBe(1)
    expect(info.externalFiles).toEqual([])
    expect(gltfSummary(info)).toBe('288 triangles · 19 bones · 5 animations')
  })

  it('lists the external files of a .gltf', () => {
    const read = readGltfInfo(new TextEncoder().encode(buildCrate()['crate.gltf']))
    expect(read.ok && read.info.externalFiles.sort()).toEqual(['crate.bin', 'crate.png'])
  })

  it('explains compressed and unknown files plainly', () => {
    const json = { asset: { version: '2.0' }, extensionsUsed: ['KHR_draco_mesh_compression'], extensionsRequired: ['KHR_draco_mesh_compression'] }
    const read = readGltfInfo(new TextEncoder().encode(JSON.stringify(json)))
    expect(read.ok && read.info.unsupported).toEqual(['KHR_draco_mesh_compression'])
    expect(unsupportedMessage('a.glb', ['KHR_draco_mesh_compression'])).toMatch(/Draco mesh compression.*Export it again without compression/)
    expect(unsupportedMessage('a.glb', ['KHR_draco_mesh_compression'], new Set(['KHR_draco_mesh_compression']))).toBeNull()
    expect(unsupportedMessage('a.glb', ['KHR_materials_unlit'])).toBeNull()
    expect(readGltfInfo(new TextEncoder().encode('{"asset":{"version":"1.0"}}'))).toMatchObject({ ok: false, error: expect.stringMatching(/only glTF 2.0/) })
    expect(readGltfInfo(new Uint8Array([1, 2, 3]))).toMatchObject({ ok: false })
  })

  it('sanitizes names like three.js', () => {
    expect(sanitizeName('UpperArm.L')).toBe('UpperArmL')
    expect(sanitizeName('my bone:1/[x]')).toBe('my_bone1x')
  })
})

describe('ModelAssets', () => {
  it('loads a model, reports errors plainly and reloads on invalidate', async () => {
    let loads = 0
    // Model files only: each load also looks for the model's motion sidecar (hero.motion.json).
    const counting = { fetchBinary: (url: string) => (/\.(glb|gltf|fbx)(\?|$)/.test(url) && loads++, io.fetchBinary(url)) }
    const assets = new ModelAssets({ url: (p) => p, io: counting })
    await assets.whenSettled(['assets/hero.glb', 'assets/missing.glb', 'assets/hero.fbx'])
    const hero = assets.get('assets/hero.glb')
    expect(hero.state).toBe('ready')
    expect(hero.data!.clipInfo.map((c) => c.name)).toContain('Walk')
    expect(assets.get('assets/missing.glb')).toMatchObject({ state: 'error', error: expect.stringMatching(/could not be read \(file not found\)/) })
    expect(assets.get('assets/hero.fbx').error).toMatch(/converted to a \.glb beside them through Foliage’s 3D tools.*use that \.glb/)
    const before = hero.data
    assets.invalidate('assets/hero.glb')
    await assets.whenSettled(['assets/hero.glb'])
    expect(hero.data).not.toBe(before)
    expect(loads).toBe(3)
    assets.dispose()
  })

  it('tracks the external files of a .gltf so a changed texture reloads it', async () => {
    const assets = new ModelAssets({ url: (p) => p, io })
    await assets.whenSettled(['assets/crate.gltf'])
    const crate = assets.get('assets/crate.gltf')
    // Images cannot be decoded under Node; the buffer and the file list are what matter here.
    expect([...crate.files].sort()).toEqual(['assets/crate.bin', 'assets/crate.gltf', 'assets/crate.png'])
    assets.dispose()
  })
})

describe('ModelTemplate', () => {
  it('measures the rest pose with skinning applied', async () => {
    const hero = await load('assets/hero.glb')
    expect(hero.skinned).toBe(true)
    expect(hero.roots).toEqual(['Root'])
    expect(hero.bounds.min.y).toBeCloseTo(0, 2)
    expect(hero.bounds.max.y).toBeGreaterThan(1.9)
    expect(hero.bounds.max.y).toBeLessThan(2.05)
    const windmill = await load('assets/windmill.glb')
    expect(windmill.skinned).toBe(false)
    expect(windmill.roots).toEqual([])
  })

  it('clones skinned hierarchies with their own skeletons and shared geometry', async () => {
    const hero = await load('assets/hero.glb')
    const a = hero.instantiate()
    const b = hero.instantiate()
    const meshA = a.getObjectByProperty('isSkinnedMesh', true) as SkinnedMesh
    const meshB = b.getObjectByProperty('isSkinnedMesh', true) as SkinnedMesh
    expect(meshA.geometry).toBe(meshB.geometry)
    expect(meshA.skeleton).not.toBe(meshB.skeleton)
    // Each skeleton drives the bones of its own copy.
    const bonesA = new Set<Bone>()
    a.traverse((o) => (o as Bone).isBone && bonesA.add(o as Bone))
    expect(meshA.skeleton.bones.every((bone) => bonesA.has(bone))).toBe(true)
    expect(meshB.skeleton.bones.some((bone) => bonesA.has(bone))).toBe(false)
    // Posing one copy leaves the other alone.
    a.getObjectByName('UpperArmL')!.rotation.z = 3
    a.updateMatrixWorld(true)
    b.updateMatrixWorld(true)
    expect(new Box3().setFromObject(a, true).max.y).toBeGreaterThan(new Box3().setFromObject(b, true).max.y + 0.05)
  })

  it('removes root motion for in-place clips', async () => {
    const hero = await load('assets/hero.glb')
    const walk = hero.clip('Walk', false)!
    expect(rootTravel(walk, hero.roots)).toBeCloseTo(1.4, 2)
    const inPlace = hero.clip('Walk', true)!
    expect(inPlace).not.toBe(walk)
    expect(rootTravel(inPlace, hero.roots)).toBe(0)
    expect(hero.clip('Walk', true)).toBe(inPlace) // cached
    // Clips without root movement stay the same object.
    expect(makeInPlace(hero.clip('Idle', false)!, hero.roots)).toBe(hero.clip('Idle', false))
    expect(findClip(hero.clips, 'walk')?.name).toBe('Walk')
  })

  it('gives collision triangles and animated bounds', async () => {
    const hero = await load('assets/hero.glb')
    const tris = hero.collisionTriangles()
    expect(tris.indices.length / 3).toBe(288)
    const jump = hero.animatedBounds(['Jump'])
    expect(jump.max.y).toBeGreaterThan(hero.bounds.max.y + 0.3) // arms up and a leap
  })
})

describe('modelFit', () => {
  const bounds = { min: { x: -0.4, y: 0.5, z: -0.2 }, max: { x: 0.6, y: 2.5, z: 0.2 } }
  it('scales to a height and puts the anchor on the origin, front toward -Z', () => {
    const fit = modelFit(bounds, 1, 'bottom')
    expect(fit.scale).toBeCloseTo(0.5)
    const b = fitBounds(fit, bounds)
    expect(b.min[1]).toBeCloseTo(0)
    expect(b.max[1]).toBeCloseTo(1)
    expect((b.min[0] + b.max[0]) / 2).toBeCloseTo(0)
    // The file's front (+Z) faces the entity's forward (-Z).
    expect(fitPoint(modelFit(null, 0, 'file'), 0, 0, 1)).toEqual([0, 0, -1])
    expect(fitPoint(modelFit(bounds, 0, 'center'), 0.1, 1.5, 0)).toEqual([0, 0, 0])
    expect(modelFit(bounds, 0, 'file').scale).toBe(1)
  })
})

describe('ModelView', () => {
  it('plays, crossfades, finishes one-shots and returns to the rest pose', async () => {
    const assets = new ModelAssets({ url: (p) => p, io })
    const finished: string[] = []
    const view = new ModelView(assets, { entityId: 'e1', onFinished: (_v, clip) => finished.push(clip) })
    view.apply(component({ file: 'assets/hero.glb', animation: 'Idle' }))
    expect(view.animation).toBe('Idle') // remembered while loading
    await assets.whenSettled(['assets/hero.glb'])
    expect(view.state).toBe('ready')
    expect(view.playing).toBe(true)
    let mesh: SkinnedMesh | null = null
    view.instance!.traverse((o) => ((o as SkinnedMesh).isSkinnedMesh ? (mesh = o as SkinnedMesh) : null))
    expect(mesh!.userData.entityId).toBe('e1')

    expect(view.play('Run', { fade: 0.2 })).toBe(true)
    expect(view.play('Run')).toBe(true) // already playing: no restart
    view.update(0.1)
    expect(view.time).toBeCloseTo(0.1, 5)
    expect(view.play('Nope')).toBe(false)

    let calls = 0
    view.play('Jump', { loop: false, fade: 0, onFinish: () => calls++ })
    for (let i = 0; i < 60; i++) view.update(1 / 30)
    expect(view.finished).toBe(true)
    expect(view.playing).toBe(false)
    expect(calls).toBe(1)
    expect(finished).toEqual(['Jump'])
    expect(view.time).toBeCloseTo(0.9, 3) // holds the last frame

    const hand = view.bone('Hand.R')!
    expect(hand).toBe(view.bone('HandR'))
    view.rest()
    view.object.updateMatrixWorld(true)
    expect(view.animation).toBe('')
    // At rest the right hand hangs at its bind position (x = -0.25 in the file, +0.25 on the entity after the 180° turn).
    expect(hand.getWorldPosition(new Vector3()).x).toBeCloseTo(0.25, 2)
    view.dispose()
    assets.dispose()
  })

  it('holds the first frame without autoplay, and places by height and anchor', async () => {
    const assets = new ModelAssets({ url: (p) => p, io })
    const view = new ModelView(assets)
    view.apply(component({ file: 'assets/hero.glb', animation: 'Walk', autoplay: false, height: 1, anchor: 'bottom' }))
    await assets.whenSettled(['assets/hero.glb'])
    expect(view.animation).toBe('Walk')
    expect(view.playing).toBe(false)
    view.update(0.5)
    expect(view.time).toBe(0)
    const box = view.localBounds()
    expect(box.max.y - box.min.y).toBeCloseTo(1, 3)
    expect(box.min.y).toBeCloseTo(0, 3)
    view.dispose()
    assets.dispose()
  })

  it('shows a placeholder for an empty or broken file', async () => {
    const assets = new ModelAssets({ url: (p) => p, io })
    const view = new ModelView(assets)
    view.apply(component({ file: 'assets/missing.glb' }))
    await assets.whenSettled(['assets/missing.glb'])
    expect(view.state).toBe('error')
    expect(view.object.getObjectByName('ModelPlaceholder')!.visible).toBe(true)
    expect(view.localBounds().getSize(new Vector3()).toArray()).toEqual([1, 1, 1])
    view.dispose()
    assets.dispose()
  })
})

describe('colliders from models', () => {
  const geometry = () => {
    throw new Error('unused')
  }
  const col = (fields: Record<string, unknown> = {}) => ({ shape: 'auto' as const, size: [1, 1, 1] as [number, number, number], offset: [0, 0, 0] as [number, number, number], friction: 0.5, bounciness: 0, trigger: false, ...fields })
  const one = { x: 1, y: 1, z: 1 }
  const tri = { vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) }
  it('fits a capsule around characters and a box around props', () => {
    const character = { min: [-0.35, 0, -0.2] as [number, number, number], max: [0.35, 1.9, 0.2] as [number, number, number], skinned: true, triangles: () => tri }
    const plan = planCollider(col(), undefined, one, 'kinematic', geometry, null, character)
    expect(plan.label).toBe('capsule')
    expect(plan.offset[1]).toBeCloseTo(0.95)
    const capsule = plan.shape as { radius: number; halfHeight: number }
    expect(capsule.radius).toBeCloseTo(0.275)
    expect(capsule.halfHeight * 2 + capsule.radius * 2).toBeCloseTo(1.9)
    const prop = planCollider(col(), undefined, { x: 2, y: 1, z: 1 }, 'dynamic', geometry, null, { ...character, skinned: false })
    expect(prop.label).toBe('box')
    expect(shapeVolume(prop.shape)).toBeCloseTo(1.4 * 1.9 * 0.4)
    expect(prop.offset[1]).toBeCloseTo(0.95)
  })
  it('uses the exact triangles for mesh colliders (hull when dynamic)', () => {
    const model = { min: [0, 0, 0] as [number, number, number], max: [1, 1, 0] as [number, number, number], skinned: false, triangles: () => tri }
    expect(planCollider(col({ shape: 'mesh' }), undefined, { x: 2, y: 2, z: 2 }, 'static', geometry, null, model).shape).toMatchObject({ kind: 'trimesh', vertices: new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]) })
    const dynamic = planCollider(col({ shape: 'mesh' }), undefined, one, 'dynamic', geometry, null, model)
    expect(dynamic.label).toBe('hull')
    expect(dynamic.warning).toMatch(/convex hull of its model/)
  })
})

describe('entity.model in the running game', () => {
  const hero = (fields: Record<string, unknown> = {}) => ({
    id: 'hero',
    name: 'Hero',
    components: { model: { file: 'assets/hero.glb', animation: 'Idle', anchor: 'bottom' }, body: { kind: 'kinematic' }, collider: {}, ...fields },
  })

  it('loads before the first frame, animates on game time and fits an auto collider', async () => {
    const t = await createTestGame({ entities: [hero()] }, [], { modelIO: io })
    const entity = t.world.getEntity('hero')!
    expect(entity.model!.ready).toBe(true)
    expect(entity.model!.animations).toEqual(['Idle', 'Walk', 'Run', 'Jump', 'Wave'])
    expect(entity.collider!.shape).toBe('capsule')
    expect(entity.model!.playing).toBe(true)
    t.step(30)
    expect(entity.model!.time).toBeCloseTo(0.5, 2)
    t.clock.paused = true
    t.frames(60, 30)
    expect(entity.model!.time).toBeCloseTo(0.5, 2)
    t.clock.paused = false
    t.clock.scale = 0.5
    t.frames(60, 30)
    expect(entity.model!.time).toBeCloseTo(0.75, 1)
    expect(entity.model!.size.y).toBeGreaterThan(1.9)
    expect(t.errors).toEqual([])
    t.dispose()
  })

  it('keeps the playing clip, tint and speed in clones', async () => {
    const t = await createTestGame({ entities: [hero()] }, [], { modelIO: io })
    const entity = t.world.getEntity('hero')!
    entity.model!.play('Run')
    entity.model!.color = '#ff0000'
    entity.model!.speed = 2
    const copy = entity.clone()
    expect(copy.model!.animation).toBe('Run')
    expect(copy.model!.color).toBe('#ff0000')
    expect(copy.model!.speed).toBe(2)
    expect(copy.model!.playing).toBe(true)
    expect(() => entity.model!.play('')).toThrow(/needs an animation name/)
    expect(entity.model!.play('Fly')).toBe(false)
    expect(t.warnings.join('\n')).toMatch(/no animation "Fly" \(it has: Idle \(2\.00 s\), Walk/)
    t.dispose()
  })

  it('moves an attached entity with a bone', async () => {
    const plain = hero()
    delete (plain.components as Record<string, unknown>).body
    delete (plain.components as Record<string, unknown>).collider
    const t = await createTestGame({ entities: [plain, { id: 'sword', name: 'Sword', components: { mesh: { shape: 'box' } } }] }, [], { modelIO: io })
    const entity = t.world.getEntity('hero')!
    const sword = t.world.getEntity('sword')!
    entity.model!.attach(sword, 'Hand.R')
    expect(() => entity.model!.attach(sword, 'Tail')).toThrow(/no bone "Tail" \(it has: Root, Hips/)
    entity.model!.attach(sword, 'Hand.R')
    entity.model!.play('Wave', { fade: 0 })
    t.step(10)
    const hand = entity.model!.boneWorldPosition('Hand.R')!
    expect(sword.getWorldPosition(new Vector3()).distanceTo(hand)).toBeLessThan(1e-4)
    expect(hand.y).toBeGreaterThan(1.8) // waving: the hand is up
    entity.model!.detach(sword)
    t.dispose()
  })

  it('reports a missing model and keeps running', async () => {
    const t = await createTestGame({ entities: [hero({ model: { file: 'assets/gone.glb' } })] }, [], { modelIO: io })
    expect(t.world.getEntity('hero')!.model!.error).toMatch(/file not found/)
    expect(t.warnings.join('\n')).toMatch(/gone\.glb/)
    t.step(2)
    t.dispose()
  })
})

describe('bake camera', () => {
  it('names and spaces directions from the front, turning toward the screen right', () => {
    expect(directionFacings(8)).toEqual([0, 45, 90, 135, 180, 225, 270, 315])
    expect(directionFacings(4, 45)).toEqual([45, 135, 225, 315])
    expect(directionNames(8)[2]).toBe('right')
    expect(ISOMETRIC_Y_SCALE).toBeCloseTo(0.8165, 4)
  })

  it('puts the target exactly on the pivot pixel corner, in pixels per unit', () => {
    const setup = bakeCamera({ pixelsPerUnit: 32, pitch: 30, pivot: [32, 60] }, 64, 64, 1)
    expect(viewToPixel(setup, 64, 64, 0, 0)).toEqual([32, 60])
    // One meter right is 32 pixels right; one meter up (in view space) 32 pixels up.
    expect(viewToPixel(setup, 64, 64, 1, 1)).toEqual([64, 28])
    expect(setup.forward[1]).toBeCloseTo(-0.5) // looking down 30°
  })

  it('fits a canvas around every direction with even sizes and a centered pivot', () => {
    const bounds = { min: [-0.4, 0, -0.2] as [number, number, number], max: [0.4, 1.9, 0.2] as [number, number, number] }
    const canvas = fitCanvas(bounds, directionFacings(8), 30, 20, 2)
    expect(canvas.width % 2).toBe(0)
    expect(canvas.height % 2).toBe(0)
    expect(canvas.pivot[0]).toBe(canvas.width / 2)
    // Side view at 20 px/m: 1.9 m is 38 px tall plus padding.
    expect(fitCanvas(bounds, [0], 0, 20, 2).height).toBe(42)
  })
})

describe('resolveModelBuffers', () => {
  /** 2x2 output at S = 2: per-sample ids (material, part), depth and light. */
  function buffers(samples: { m: number; p: number; d?: number; l?: number; flags?: number }[], S = 2, out = 1): ModelBuffers {
    const W = out * S
    const n = W * W
    const ids = new Uint8Array(n * 4)
    const normalDepth = new Float32Array(n * 4)
    const lightRest = new Float32Array(n * 4)
    const albedo = new Uint8Array(n * 4)
    samples.forEach((s, i) => {
      if (!s.m) return
      ids.set([s.m, s.p, s.flags ?? 0, 255], i * 4)
      normalDepth.set([0, 0, 1, s.d ?? 5], i * 4)
      lightRest.set([s.l ?? 0.5, i, 0, 0], i * 4)
      albedo.set([s.m * 10, s.p * 10, i, 255], i * 4)
    })
    return { width: W, height: W, samples: S, outputWidth: out, outputHeight: out, ids, normalDepth, lightRest, albedo, lit: null, materials: [], parts: [], points: {}, rootMotion: [0, 0, 0], rootMotionPixels: [0, 0], camera: null as never, ms: 0 }
  }

  it('takes the mode per cell, never an average', () => {
    const frame = resolveModelBuffers(buffers([{ m: 1, p: 2, l: 0.2 }, { m: 1, p: 2, l: 0.9 }, { m: 3, p: 1, l: 0.4 }, { m: 1, p: 2, l: 0.6 }]))
    expect(frame.coverage[0]).toBe(1)
    expect([frame.material[0], frame.part[0]]).toEqual([1, 2])
    expect(frame.light![0]).toBeCloseTo(0.6) // median of the winners
    expect(Array.from(frame.albedo!.subarray(0, 3))).toEqual([10, 20, 0]) // a real sample's color
  })

  it('needs half the samples covered, unless a thin part touches the cell', () => {
    expect(resolveModelBuffers(buffers([{ m: 1, p: 1 }, { m: 0, p: 0 }, { m: 0, p: 0 }, { m: 0, p: 0 }])).coverage[0]).toBe(0)
    const thin = resolveModelBuffers(buffers([{ m: 1, p: 4, flags: PART_FLAG_THIN }, { m: 0, p: 0 }, { m: 0, p: 0 }, { m: 0, p: 0 }]))
    expect([thin.coverage[0], thin.part[0]]).toEqual([1, 4])
  })

  it('breaks ties by depth (nearer wins)', () => {
    const frame = resolveModelBuffers(buffers([{ m: 1, p: 1, d: 9 }, { m: 1, p: 1, d: 9 }, { m: 2, p: 2, d: 3 }, { m: 2, p: 2, d: 3 }]))
    expect(frame.part[0]).toBe(2)
    expect(frame.depth![0]).toBe(3)
  })

  it('lays frames out on a contact sheet', () => {
    const img = { width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]) }
    const sheet = contactSheet([[img, null], [img]], { zoom: 2, gap: 1, background: [0, 0, 0, 255] })
    expect([sheet.width, sheet.height]).toEqual([2 * 4 + 3, 2 * 2 + 3])
    expect(Array.from(sheet.data.subarray((1 * sheet.width + 1) * 4, (1 * sheet.width + 1) * 4 + 4))).toEqual([255, 0, 0, 255])
  })
})

describe('compressed models', () => {
  it('decodes a meshopt-compressed file to the same model, and explains it plainly without the decoder', async () => {
    const { buildHeroMeshopt } = await import('../../../../scripts/test-models.mjs')
    const { createModelDecoders } = await import('./index')
    const bytes = await buildHeroMeshopt()
    if (!bytes) return // meshoptimizer is not installed
    expect(bytes.byteLength).toBeLessThan(buildHero().byteLength * 0.7)
    const files = { 'assets/hero-meshopt.glb': bytes }
    const fileIO = { fetchBinary: async (url: string) => { const b = files[url.split('?')[0] as keyof typeof files]; if (!b) throw new Error('file not found'); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer } }
    const without = new ModelAssets({ url: (p) => p, io: fileIO, decoders: null })
    await without.whenSettled(['assets/hero-meshopt.glb'])
    expect(without.get('assets/hero-meshopt.glb').error).toMatch(/meshopt compression, which the engine can't read yet/)
    const assets = new ModelAssets({ url: (p) => p, io: fileIO, decoders: createModelDecoders() })
    await assets.whenSettled(['assets/hero-meshopt.glb'])
    const compressed = assets.get('assets/hero-meshopt.glb').data!
    const plain = await load('assets/hero.glb')
    expect(compressed.clipInfo).toEqual(plain.clipInfo)
    expect(compressed.bones).toEqual(plain.bones)
    expect(compressed.bounds.min.toArray()).toEqual(plain.bounds.min.toArray())
    expect(compressed.bounds.max.toArray()).toEqual(plain.bounds.max.toArray())
    expect(compressed.collisionTriangles().vertices).toEqual(plain.collisionTriangles().vertices)
    without.dispose()
    assets.dispose()
  })
})
