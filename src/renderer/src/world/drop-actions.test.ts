import { describe, expect, it } from 'vitest'
import type { Entity } from '@shared/scene'
import { dropIntent } from './drop-actions'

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
    expect(dropIntent('materials/stone.material.json', { target: crate, ...keys })).toMatchObject({ action: 'material', targetId: 'crate', hint: 'Paint Crate with stone.material.json' })
    expect(dropIntent('materials/stone.material.json', { target: null, ...keys }).action).toBe('none')
    expect(dropIntent('materials/stone.material.json', { target: crate, ...keys, flat: true }).action).toBe('none')
  })

  it('an image: placed as a sprite; Alt replaces a sprite image or paints a Shape (3D); Shift makes a decal', () => {
    expect(dropIntent('art/grass.png', { target: crate, ...keys })).toMatchObject({ action: 'place-sprite' })
    expect(dropIntent('art/grass.png', { target: crate, ...keys }).hint).toContain('Alt: paint Crate')
    expect(dropIntent('art/grass.png', { target: crate, ...keys, alt: true })).toMatchObject({ action: 'material', hint: 'Alt: paint Crate with grass.png' })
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
})
