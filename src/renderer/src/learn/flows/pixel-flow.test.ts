import { describe, expect, it } from 'vitest'
import { ADVENTURER_CLIPS, buildAdventurer } from '@shared/bake/adventurer'
import { canGo, defaultLook, initialPixelFlow, isDone, pixelFlow, usualClips, type PixelFlowState } from './pixel-flow'

const run = (state: PixelFlowState, ...actions: Parameters<typeof pixelFlow>[1][]) => actions.reduce(pixelFlow, state)

describe('pixel character flow', () => {
  it('starts at the model, or at its animations when started from a model', () => {
    expect(initialPixelFlow('top-down').step).toBe('model')
    const fromMenu = initialPixelFlow('top-down', 'assets/knight.glb')
    expect(fromMenu.step).toBe('animations')
    expect(fromMenu.source).toBe('project')
  })

  it('looks from the side for platformers and from above in eight directions otherwise', () => {
    expect(defaultLook('platformer')).toMatchObject({ view: 'side', directions: 1 })
    expect(defaultLook('top-down')).toMatchObject({ view: 'topdown', directions: 8 })
    expect(defaultLook('3d')).toMatchObject({ view: 'topdown', directions: 8 })
  })

  it('cannot go past a step that needs something', () => {
    const start = initialPixelFlow('top-down')
    expect(canGo(start, 'animations')).toBe(false)
    expect(run(start, { type: 'next' }).step).toBe('model')
    expect(run(start, { type: 'go', step: 'place' }).step).toBe('model')
    const chosen = run(start, { type: 'model', path: 'assets/models/adventurer.glb', source: 'builtin' })
    expect(chosen.step).toBe('animations')
    expect(canGo(chosen, 'look')).toBe(true)
    expect(canGo(chosen, 'place')).toBe(false)
  })

  it('walks model › animations › look › bake › play it', () => {
    let s = initialPixelFlow('platformer')
    s = run(s, { type: 'model', path: 'm.glb', source: 'import' }, { type: 'clips', clips: ['Idle', 'Walk'] }, { type: 'next' })
    expect(s.step).toBe('look')
    expect(isDone(s, 'animations')).toBe(true)
    s = run(s, { type: 'look', patch: { height: 40 } }, { type: 'next' })
    expect(s.step).toBe('bake')
    s = run(s, { type: 'baked', recipe: 'm-side.bake.json', sheet: 'm-side.sprite.json' })
    expect(s.step).toBe('place')
    expect(isDone(s, 'bake')).toBe(true)
    s = run(s, { type: 'placed', id: 'player' })
    expect(isDone(s, 'place')).toBe(true)
    expect(run(s, { type: 'back' }).step).toBe('bake')
  })

  it('keeps one facing for a side view and gives views from above more', () => {
    const s = initialPixelFlow('top-down', 'm.glb')
    expect(run(s, { type: 'look', patch: { view: 'side' } }).look.directions).toBe(1)
    expect(run(s, { type: 'look', patch: { view: 'side' } }, { type: 'look', patch: { view: 'isometric' } }).look.directions).toBe(8)
    expect(run(s, { type: 'look', patch: { directions: 4 } }, { type: 'look', patch: { view: 'isometric' } }).look.directions).toBe(4)
  })

  it('starts over from the animations when the model changes', () => {
    const s = run(initialPixelFlow('top-down'), { type: 'model', path: 'a.glb', source: 'project' }, { type: 'clips', clips: ['Walk'] }, { type: 'next' }, { type: 'next' }, { type: 'baked', recipe: 'r', sheet: 's' })
    const other = run(s, { type: 'model', path: 'b.glb', source: 'project' })
    expect(other).toMatchObject({ step: 'animations', clips: null, recipe: null, sheet: null })
  })

  it('picks the usual animations from what a model has', () => {
    expect(usualClips(ADVENTURER_CLIPS)).toEqual(['Idle', 'Walk', 'Run', 'Jump', 'Attack', 'Hurt', 'Die'])
    expect(usualClips(['mixamo.com|Idle', 'Walking', 'Sword Slash', 'Wave'])).toEqual(['mixamo.com|Idle', 'Walking', 'Sword Slash'])
    expect(usualClips(['Spin'])).toEqual([])
  })
})

describe('the built-in adventurer', () => {
  it('is a valid glTF binary with a skeleton and its twelve animations', () => {
    const glb = buildAdventurer()
    const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength)
    expect(view.getUint32(0, true)).toBe(0x46546c67)
    expect(view.getUint32(8, true)).toBe(glb.byteLength)
    const jsonLength = view.getUint32(12, true)
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as { skins: unknown[]; animations: { name: string }[]; meshes: unknown[] }
    expect(json.skins).toHaveLength(1)
    expect(json.meshes).toHaveLength(1)
    expect(json.animations.map((a) => a.name)).toEqual([...ADVENTURER_CLIPS])
    expect(ADVENTURER_CLIPS).toHaveLength(12)
  })

  it('is the same every time', () => {
    expect(buildAdventurer()).toEqual(buildAdventurer())
  })
})
