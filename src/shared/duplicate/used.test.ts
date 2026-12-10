import { expect, it } from 'vitest'
import type { Entity } from '../scene'
import { assetOf, assetsUsed, usersOf } from './used'

const entity = (id: string, components: Record<string, unknown>) => ({ id, name: id, parent: null, components }) as unknown as Entity
const files = new Set(['art/bat.sprite.json', 'art/bat.png', 'art/bat-2.sprite.json', 'fx/glow.effect.json', 'behaviors/Bat.ts'])
const exists = (path: string) => files.has(path)

it('names the assets an object is made of, one per asset, the telling one first', () => {
  const bat = entity('bat', { effect: { effect: 'fx/glow.effect.json' }, sprite: { sheet: 'art/bat.sprite.json', image: 'art/bat.png', note: 'art/gone.png' }, behaviors: { Bat: { hit: 'builtin:spark' } } })
  expect(assetsUsed([bat], exists).map((a) => [a.name, a.kind])).toEqual([['bat', 'sprite'], ['glow', 'effect']])
  expect(assetsUsed([entity('box', { mesh: { shape: 'box', color: '#fff' } })], exists)).toEqual([])
  // Built-in art is nobody's to change.
  expect(assetsUsed([entity('torch', { effect: { effect: 'builtin:torch' } })], () => true)).toEqual([])
})

it('finds who else uses an asset: any of its files, parts of a placed object as that object, never its unique copy', () => {
  const scene = [
    entity('one', { sprite: { sheet: 'art/bat.sprite.json' } }),
    entity('two', { sprite: { image: 'art/bat.png' } }),
    entity('unique', { sprite: { sheet: 'art/bat-2.sprite.json' } }),
    entity('nest', { copyOf: { file: 'assets/objects/nest.object.json' } }),
    entity('nest/a', { sprite: { sheet: 'art/bat.sprite.json' } }),
    entity('nest/b', { sprite: { sheet: 'art/bat.sprite.json' } }),
  ]
  expect(usersOf(scene, assetOf('art/bat.png').key, exists)).toEqual(['one', 'two', 'nest'])
  expect(usersOf(scene, assetOf('art/bat-2.sprite.json').key, exists)).toEqual(['unique'])
})
