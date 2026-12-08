import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseScene, serializeScene } from './scene'
import { parseObject } from './objects/format'
import { parseSliders } from './sliders/format'
import { resetRemovedFeatureNotices } from './removed-features'

/** A scene as a project made before Gaussian splats were removed has it on disk. */
const OLD_SCENE = JSON.stringify({
  format: 'foliage.scene',
  version: 1,
  name: 'Courtyard',
  entities: [
    { id: 'room', name: 'Scanned room', components: { splat: { file: 'assets/room.spz', collision: true, fix: { turn: 90 } }, health: { max: 3 } } },
    { id: 'statue', name: 'Statue', parent: 'room', components: { splat: { file: 'assets/statue.ply' }, collider: {} } },
    { id: 'box', name: 'Crate', components: { mesh: { shape: 'box' } } },
  ],
})

let warn: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  resetRemovedFeatureNotices()
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => warn.mockRestore())

describe('projects from before Gaussian splats were removed', () => {
  it('open with the splat components left out, everything else kept, and say so once', () => {
    const result = parseScene(OLD_SCENE)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const [room, statue, box] = result.doc.entities
    expect(Object.keys(room!.components)).toEqual(['health'])
    expect(room!.components.health).toEqual({ max: 3 })
    expect(statue!.parent).toBe('room')
    expect(statue!.components.collider).toBeDefined()
    expect(statue!.components).not.toHaveProperty('splat')
    expect(box!.components.mesh).toBeDefined()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('Gaussian splats were removed from Foliage; the splats on "Scanned room" and "Statue" were left out.')
    // Read again (the editor and Play both read it): not said twice.
    parseScene(OLD_SCENE)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('save the scene without them', () => {
    const result = parseScene(OLD_SCENE)
    if (!result.ok) throw new Error(result.error)
    const saved = serializeScene(result.doc)
    expect(saved).not.toContain('"splat"')
    expect(saved).toContain('"health"')
    expect(parseScene(saved).ok).toBe(true)
  })

  it('name one object in the singular (by its id when it has no name), and leave scenes without splats alone', () => {
    const one = parseScene(JSON.stringify({ entities: [{ id: 'x', components: { splat: { file: 'a.spz' } } }] }))
    expect(one.ok && one.doc.entities[0]!.components).toEqual({})
    expect(warn).toHaveBeenCalledWith('Gaussian splats were removed from Foliage; the splat on "x" was left out.')
    warn.mockClear()
    expect(parseScene(JSON.stringify({ entities: [{ id: 'y', name: 'Plain', components: { mesh: {} } }] })).ok).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })

  it('open reusable objects with a splat part', () => {
    const result = parseObject(JSON.stringify({
      format: 'foliage.object',
      version: 1,
      name: 'Shrine',
      entities: [{ id: 'root', name: 'Shrine', parent: null, components: { splat: { file: 'shrine.sog' }, mesh: { shape: 'box' } } }],
    }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.doc.entities[0]!.components).not.toHaveProperty('splat')
    expect(result.doc.entities[0]!.components.mesh).toBeDefined()
    expect(warn).toHaveBeenCalledWith('Gaussian splats were removed from Foliage; the splat on "Shrine" was left out.')
  })

  it('keep sliders, without the targets that drove a splat', () => {
    const result = parseSliders(JSON.stringify({
      format: 'foliage.sliders',
      version: 1,
      sliders: [
        { id: 'fade', label: 'Room fade', value: 1, targets: [{ on: 'object:room', field: 'splat.opacity' }, { on: 'object:lamp', field: 'light.intensity' }] },
        { id: 'all', label: 'All splats', value: 1, targets: [{ on: 'all:splat', field: 'opacity' }] },
        { id: 'fog', label: 'Fog', value: 0.5, targets: [{ on: 'environment', field: 'fog.amount' }] },
      ],
    }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.doc.sliders.map((s) => s.targets.map((t) => t.field))).toEqual([['light.intensity'], [], ['fog.amount']])
    expect(warn).toHaveBeenCalledWith('Gaussian splats were removed from Foliage; the sliders "Room fade" and "All splats" no longer drive a splat.')
  })
})
