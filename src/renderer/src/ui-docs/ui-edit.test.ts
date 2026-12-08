/**
 * Sizing UI made by game code (`game.addUI`) by hand: the handle sits across from where it grows
 * from, the same point the drag measures from (it used to fix the nearest corner while the handle
 * said "Middle", so dragging inward made it bigger and the handle jumped).
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'

let edit: typeof import('./ui-edit')
let scene: typeof import('@/store/scene').sceneStore
let box: typeof import('./box-math')

beforeAll(async () => {
  vi.stubGlobal('window', { bridge: { invoke: async () => ({ ok: true, value: null }), on: () => () => undefined, send: () => undefined } })
  edit = await import('./ui-edit')
  scene = (await import('@/store/scene')).sceneStore
  box = await import('./box-math')
})

const view = { width: 960, height: 540 }

function load(): void {
  const doc = addEntity(createEmptyScene('World'), createEntity('empty', { id: 'light', name: 'Light' } as never))
  scene.getState().load(doc, 'world.scene.json', serializeScene(doc))
}

describe('code-made UI sized by hand', () => {
  it('grows from the corner nearest it, and its handle is on the corner across from it', () => {
    load()
    const target = { kind: 'code' as const, owner: scene.getState().doc!.entities[0]!.id, key: 'Banner#0' }
    const rect = { x: 800, y: 450, width: 100, height: 50 }
    const sides = edit.sizeSides(target, undefined, rect, view)
    expect(sides).toEqual({ h: 'end', v: 'end' })
    expect(box.handleCorner(sides)).toEqual({ right: false, bottom: false })
  })

  it('gets bigger dragged away from where it grows from, smaller dragged toward it, and keeps that corner', () => {
    load()
    const target = { kind: 'code' as const, owner: scene.getState().doc!.entities[0]!.id, key: 'Banner#0' }
    const rect = { x: 800, y: 450, width: 100, height: 50 }
    // The handle: the top-left corner.
    const out = edit.startUiEdit(target, 'size', rect, view, { x: 800, y: 450 })!
    const bigger = out.update({ x: 750, y: 425 }, true).rect
    expect(bigger.width).toBeGreaterThan(rect.width)
    expect(bigger.x + bigger.width).toBeCloseTo(rect.x + rect.width, 5)
    expect(bigger.y + bigger.height).toBeCloseTo(rect.y + rect.height, 5)
    const smaller = out.update({ x: 840, y: 470 }, true).rect
    expect(smaller.width).toBeLessThan(rect.width)
    out.end()
    const place = (scene.getState().doc!.entities[0]!.components as Record<string, unknown>).uiPlace as Record<string, { at: string; size: number }>
    expect(place['Banner#0']!.at).toBe('bottom-right')
    expect(place['Banner#0']!.size).toBeLessThan(1)
    // From now on the anchor is the one stored: the handle stays where it was.
    expect(edit.sizeSides(target, undefined, smaller, view)).toEqual({ h: 'end', v: 'end' })
  })
})
