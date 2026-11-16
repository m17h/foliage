import { describe, expect, it } from 'vitest'
import { Group, Mesh, Scene, type Object3D } from 'three'
import { SLOT, standAwareSort, standInfo, useStandSortRenderer, type StandSortItem } from './stand-sort'

const renderer = { info: { render: { frame: 1 } } } as never
useStandSortRenderer(renderer)

let nextId = 1
/** An entity object at (x, y, z) with a sprite mesh (component fields as given). */
function thing(scene: Object3D, y: number, sprite: Record<string, unknown> | null = {}, z = 0, parent?: Group) {
  const entity = new Group()
  entity.userData.entityId = `e${nextId}`
  entity.position.set(0, y, z)
  ;(parent ?? scene).add(entity)
  const mesh = new Mesh()
  if (sprite) mesh.userData.spriteView = { component: { order: 0, ...sprite } }
  entity.add(mesh)
  return { entity, mesh }
}

function item(object: Mesh, z = 0, renderOrder = 0): StandSortItem {
  return { id: nextId++, groupOrder: 0, renderOrder, z, object }
}

function sorted(scene: Scene, items: StandSortItem[]): StandSortItem[] {
  scene.updateMatrixWorld(true)
  ;(renderer as { info: { render: { frame: number } } }).info.render.frame++
  return [...items].sort(standAwareSort)
}

describe('sort by where things stand', () => {
  it('draws things lower on screen in front, whatever their z or order, in feet scenes', () => {
    const scene = new Scene()
    scene.userData.sort2d = 'feet'
    const tree = thing(scene, 2)
    const knight = thing(scene, 0)
    const barrel = thing(scene, -1)
    const order = sorted(scene, [item(barrel.mesh), item(knight.mesh, 0, 5), item(tree.mesh)])
    expect(order.map((i) => i.object)).toEqual([tree.mesh, knight.mesh, barrel.mesh])
    // The knight walks below the barrel: now it is in front.
    knight.entity.position.y = -2
    const again = sorted(scene, [item(barrel.mesh), item(knight.mesh), item(tree.mesh)])
    expect(again.map((i) => i.object)).toEqual([tree.mesh, barrel.mesh, knight.mesh])
  })

  it('keeps depth order exactly in scenes that are not sorted by feet', () => {
    const scene = new Scene()
    const a = thing(scene, 5)
    const b = thing(scene, -5)
    const near = item(a.mesh, 0.1)
    const far = item(b.mesh, 0.9)
    expect(sorted(scene, [near, far])).toEqual([far, near])
  })

  it('puts flat things under standing ones, unsorted ones over them, tile slots outside', () => {
    const scene = new Scene()
    scene.userData.sort2d = 'feet'
    const rug = thing(scene, -10, { sort: 'flat' })
    const person = thing(scene, 3)
    const label = thing(scene, 20, { sort: 'none' })
    const below = new Mesh()
    below.userData.sortSlot = 'below'
    const above = new Mesh()
    above.userData.sortSlot = 'above'
    scene.add(below, above)
    const ground = thing(scene, 50, {}, -1) // a big ground picture behind: flat without saying so
    const order = sorted(scene, [item(above), item(label.mesh), item(person.mesh), item(rug.mesh), item(below), item(ground.mesh, 0.9)])
    expect(order.map((i) => i.object)).toEqual([below, ground.mesh, rug.mesh, person.mesh, label.mesh, above])
  })

  it('sorts children with the outermost standing parent, and honours sortOffset and standY', () => {
    const scene = new Scene()
    scene.userData.sort2d = 'feet'
    const knight = thing(scene, 0)
    const sword = thing(scene, 1.5, {}, 0, knight.entity) // held high: still sorts at the knight's feet
    const post = thing(scene, 0.5)
    sword.entity.position.y = 1.5
    const order = sorted(scene, [item(sword.mesh, 0, 1), item(post.mesh), item(knight.mesh)])
    expect(order.map((i) => i.object)).toEqual([post.mesh, knight.mesh, sword.mesh])
    expect(standInfo(sword.mesh, 99).y).toBeCloseTo(0)
    // A house whose pivot is its center: its line moved down to the wall's foot.
    const house = thing(scene, 3, { sortOffset: -4 })
    scene.updateMatrixWorld(true)
    expect(standInfo(house.mesh, 100).y).toBeCloseTo(-1)
    // A tile row giving its own line.
    const row = new Mesh()
    row.userData.standY = -0.25
    scene.add(row)
    const info = standInfo(row, 101)
    expect(info.slot).toBe(SLOT.feet)
    expect(info.y).toBe(-0.25)
  })

  it('costs about what the plain depth sort costs (5000 sprites)', () => {
    // Measured against the plain sort on the same machine and moment, best of 3, so a busy machine
    // (several app launches during verify) slows both alike. Typically about 2x; the bound is generous.
    const make = (feet: boolean) => {
      const scene = new Scene()
      if (feet) scene.userData.sort2d = 'feet'
      const items: StandSortItem[] = []
      for (let i = 0; i < 5000; i++) items.push(item(thing(scene, (i * 7919) % 100).mesh, Math.random()))
      return { scene, items }
    }
    const best = (feet: boolean) => {
      const { scene, items } = make(feet)
      let ms = Infinity
      for (let r = 0; r < 3; r++) {
        const t0 = performance.now()
        sorted(scene, items)
        ms = Math.min(ms, performance.now() - t0)
      }
      return ms
    }
    const plain = best(false)
    const feet = best(true)
    expect(feet).toBeLessThan(Math.max(plain * 8, 40))
  })
})
