/** Gear on 3D characters: an item's model rides on the bone its slot names, at its own size, and hides what it covers. */
import { describe, expect, it } from 'vitest'
import { Bone, BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import { ModelAsset, type ModelAssets } from './assets'
import { ModelGearSet } from './gear'
import type { ModelTemplate } from './template'

function character(): { root: Group; hand: Bone; head: Bone; hair: Mesh } {
  const root = new Group()
  const hips = new Bone()
  hips.name = 'Hips'
  const hand = new Bone()
  hand.name = 'RightHand'
  hand.position.set(0.4, 1, 0)
  const head = new Bone()
  head.name = 'Head'
  head.position.set(0, 1.6, 0)
  hips.add(hand, head)
  const hair = new Mesh(new BoxGeometry(0.2, 0.1, 0.2), new MeshBasicMaterial())
  hair.name = 'Hair'
  head.add(hair)
  root.add(hips)
  root.scale.setScalar(0.01) // a model made in centimeters, scaled to meters
  return { root, hand, head, hair }
}

function assets(): ModelAssets {
  const sword = new ModelAsset('models/sword.glb')
  const template = { instantiate: () => new Mesh(new BoxGeometry(0.05, 1, 0.05), new MeshBasicMaterial()) } as unknown as ModelTemplate
  sword.setData(template, 'ready', null)
  return { get: (path: string) => (path === 'models/sword.glb' ? sword : new ModelAsset(path)) } as unknown as ModelAssets
}

describe('gear on 3D characters', () => {
  it('puts the item on the bone the slot names, at its own size, and takes it off', () => {
    const { root, hand } = character()
    const template = { motion: { sidecar: { gear: { 'main-hand': { bone: 'RightHand', at: [0, 0.1, 0] } } }, mapping: { slots: {} } } } as unknown as ModelTemplate
    const gear = new ModelGearSet(assets())
    gear.set(root, template, { 'main-hand': { item: 'weapons/sword', model: 'models/sword.glb', hint: 'main-hand' } })
    const copy = hand.children.find((c) => c.name === 'gear:main-hand')!
    expect(copy).toBeTruthy()
    root.updateWorldMatrix(true, true)
    const size = new Vector3()
    copy.getWorldScale(size)
    expect(size.x).toBeCloseTo(1, 5) // meters, whatever the character's scale
    const handAt = hand.getWorldPosition(new Vector3())
    const at = copy.getWorldPosition(new Vector3())
    expect(at.y - handAt.y).toBeCloseTo(0.1, 5)
    expect(gear.items).toEqual({ 'main-hand': 'weapons/sword' })
    gear.set(root, template, {})
    expect(hand.children.some((c) => c.name === 'gear:main-hand')).toBe(false)
  })

  it('guesses the bone from the slot\'s "shows" and hides meshes the model says', () => {
    const { root, head, hair } = character()
    const template = { motion: { sidecar: { gear: { head: { bone: 'Head', hides: ['Hair'] } } }, mapping: { slots: { hand_r: 'RightHand' } } } } as unknown as ModelTemplate
    const gear = new ModelGearSet(assets())
    gear.set(root, template, { weapon: { item: 'weapons/sword', model: 'models/sword.glb', hint: 'hand' }, head: { item: 'armor/helm', model: 'models/sword.glb', hint: 'head' } })
    expect(root.getObjectByName('RightHand')!.children.some((c) => c.name === 'gear:weapon')).toBe(true)
    expect(head.children.some((c) => c.name === 'gear:head')).toBe(true)
    expect(hair.visible).toBe(false)
    gear.set(root, template, { weapon: { item: 'weapons/sword', model: 'models/sword.glb', hint: 'hand' } })
    expect(hair.visible).toBe(true)
  })
})

describe('items made on the character\'s skeleton', () => {
  it('binds a skinned item to the character\'s own bones by name (names as loaders spell them), and its extra bones hang from their parent', async () => {
    const { SkinnedMesh, Skeleton, Float32BufferAttribute, Uint16BufferAttribute } = await import('three')
    const { findBone, wearItem } = await import('./gear')
    const { root, head } = character()
    head.name = 'Head'
    const cape = new Bone()
    cape.name = 'CapeLow' // not on the character: hangs from the item's Head
    const itemHead = new Bone()
    itemHead.name = 'Head'
    itemHead.add(cape)
    const geometry = new BoxGeometry(0.1, 0.1, 0.1)
    const n = geometry.getAttribute('position').count
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Array(n * 4).fill(0), 4))
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(new Array(n).fill([1, 0, 0, 0]).flat(), 4))
    const item = new Group()
    const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial())
    item.add(itemHead, mesh)
    mesh.bind(new Skeleton([itemHead, cape]))
    const added = wearItem(root, null, 'back', 'armor/cape', { instantiate: () => item }, { bone: ['spine_03'] })
    expect(added[0]).toBe(item)
    expect(mesh.skeleton.bones[0]).toBe(head)
    expect(cape.parent).toBe(head)
    expect(added).toContain(cape)
    // "Hand.R" in a file is "HandR" once loaded.
    const hand = new Bone()
    hand.name = 'HandR'
    root.add(hand)
    expect(findBone(root, null, 'Hand.R')).toBe(hand)
  })
})
