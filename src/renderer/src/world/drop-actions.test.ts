import { describe, expect, it } from 'vitest'
import type { Entity } from '@shared/scene'
import { dropIntent, friendlyName } from './drop-actions'

const entity = (id: string, components: Record<string, unknown>): Entity => ({
  id,
  name: id === 'crate' ? 'Crate' : id === 'bush' ? 'Bush' : id === 'oak' ? 'Oak' : id,
  parent: null,
  enabled: true,
  transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  components: components as never,
})

const crate = entity('crate', { mesh: { shape: 'box' } })
const bush = entity('bush', { sprite: { image: 'art/bush.png' } })
const oak = entity('oak', { model: { file: 'models/oak.glb' } })
const ground = entity('ground', { terrain: { file: 'terrain/a.terrain.json' } })
const keys = { alt: false, shift: false, flat: false }

describe('what a drop from Assets does (viewport and paused game)', () => {
  it('a material on a Shape paints it; elsewhere it does nothing', () => {
    expect(dropIntent('materials/stone.material.json', { target: crate, ...keys })).toMatchObject({ action: 'material', targetId: 'crate', hint: 'Paint Crate with stone' })
    expect(dropIntent('materials/stone.material.json', { target: null, ...keys }).action).toBe('none')
    expect(dropIntent('materials/stone.material.json', { target: crate, ...keys, flat: true }).action).toBe('none')
  })

  it('an image: placed as a sprite; Alt replaces a sprite image or paints a Shape (3D); Shift makes a decal', () => {
    expect(dropIntent('art/grass.png', { target: crate, ...keys })).toMatchObject({ action: 'place-sprite' })
    expect(dropIntent('art/grass.png', { target: crate, ...keys }).hint).toContain('Alt: paint Crate')
    expect(dropIntent('art/grass.png', { target: crate, ...keys, alt: true })).toMatchObject({ action: 'material', hint: 'Alt: paint Crate with grass' })
    expect(dropIntent('art/leaf.png', { target: bush, ...keys, alt: true })).toMatchObject({ action: 'replace-image', targetId: 'bush' })
    expect(dropIntent('art/grass.png', { target: crate, ...keys, shift: true }).action).toBe('decal')
    expect(dropIntent('art/grass.png', { target: crate, ...keys, flat: true, alt: true }).action).toBe('place-sprite')
  })

  it('a model: placed; Alt over a model replaces its file', () => {
    expect(dropIntent('models/pine.glb', { target: oak, ...keys }).action).toBe('place-model')
    expect(dropIntent('models/pine.glb', { target: oak, ...keys, alt: true })).toMatchObject({ action: 'replace-model', targetId: 'oak' })
  })

  it('a sound: onto an object it plays from it (never the ground); else a sound object', () => {
    expect(dropIntent('sounds/hum.ogg', { target: crate, ...keys })).toMatchObject({ action: 'attach-sound', targetId: 'crate' })
    expect(dropIntent('sounds/hum.ogg', { target: ground, ...keys }).action).toBe('place-sound')
  })

  it('a reusable object is placed there', () => {
    expect(dropIntent('assets/objects/Barrel.object.json', { target: crate, ...keys })).toMatchObject({ action: 'place-object', hint: 'Place Barrel here' })
  })

  it('hints name files in plain words, never with their file endings', () => {
    expect(friendlyName('assets/sprites/gem.sprite.json')).toBe('gem')
    expect(friendlyName('models\\House.glb')).toBe('House')
    expect(friendlyName('materials/stone.material.json')).toBe('stone')
    expect(dropIntent('assets/sprites/gem.sprite.json', { target: null, ...keys, flat: true }).hint).toBe('Place gem here')
    for (const path of ['art/gem.sprite.json', 'models/pine.glb', 'sounds/hum.ogg', 'materials/stone.material.json']) {
      expect(dropIntent(path, { target: crate, ...keys }).hint).not.toMatch(/\.(json|glb|ogg|png)/)
    }
  })

  it('without Alt the hint says what Alt would do; with Alt held it says what Alt does', () => {
    expect(dropIntent('art/leaf.png', { target: bush, ...keys, flat: true }).hint).toBe('Place leaf here  ·  Alt: Bush shows it instead')
    expect(dropIntent('art/leaf.png', { target: bush, ...keys, flat: true, alt: true }).hint).toBe('Alt: Bush shows leaf instead')
    expect(dropIntent('models/pine.glb', { target: oak, ...keys }).hint).toBe('Place pine here  ·  Alt: Oak shows it instead')
    expect(dropIntent('models/pine.glb', { target: oak, ...keys, alt: true }).hint).toBe('Alt: Oak shows pine instead')
    // Alt over nothing it can change: the hint says where Alt works.
    expect(dropIntent('art/leaf.png', { target: null, ...keys, flat: true, alt: true }).hint).toBe('Place leaf here  ·  Alt over a sprite: use leaf there instead')
    expect(dropIntent('models/pine.glb', { target: crate, ...keys, alt: true })).toMatchObject({ action: 'place-model', hint: 'Place pine here  ·  Alt over a model: show pine there instead' })
  })
})
