import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene } from '@shared/scene'
import { addEntity, createEntity } from '@shared/scene-ops'
import type { PickHit } from '@shared/play'

type Modules = {
  note: typeof import('./backdrop-note')
  click: typeof import('./click')
  store: typeof import('./store')
  scene: typeof import('@/store/scene')
}
let m: Modules

beforeAll(async () => {
  vi.stubGlobal('window', { bridge: { invoke: vi.fn(async () => null), on: vi.fn(() => () => undefined), send: vi.fn() } })
  m = { note: await import('./backdrop-note'), click: await import('./click'), store: await import('./store'), scene: await import('@/store/scene') }
})

const hit = (id: string, extra: Partial<PickHit> = {}): PickHit =>
  ({ id, name: id === 'ground' ? 'Ground' : id, chain: [id], behaviors: [], kind: 'Shape', inScene: true, point: [0, 0, 0], normal: null, pose: {} as never, ...extra }) as PickHit

describe('a click through a backdrop says why, with one click to make it clickable', () => {
  it('names it and its reason; Alt+click is still said', () => {
    expect(m.note.backdropText('Ground')).toBe('Ground is background, so clicks pass through')
    expect(m.note.backdropWhyText('layer')).toMatch(/background or foreground layer.*Alt\+click/)
    expect(m.click.backdropReason(hit('ground', { backdrop: true, backdropWhy: 'ground' }))).toBe('ground')
    expect(m.click.backdropReason(hit('ground'))).toBe('scene')
  })

  it('"Make it clickable" keeps backdrop: false on the object (one undo step) and selects it; then a plain click picks it', () => {
    const doc = addEntity(createEmptyScene('Main'), createEntity('box', { id: 'ground', name: 'Ground', components: { mesh: { shape: 'box' }, backdrop: true } as never }))
    const scene = m.scene.sceneStore.getState()
    scene.unload()
    m.scene.sceneStore.getState().load(doc, 'scenes/main.scene.json', serializeScene(doc))
    const ground = hit('ground', { backdrop: true, backdropWhy: 'marked' })
    const ctx = { doc: m.scene.sceneStore.getState().doc, selection: [], spawned: null, behind: false }
    expect(m.click.clickTarget({ ui: null, hits: [ground] }, ctx)).toEqual({ kind: 'none', backdrop: ground })
    m.note.noteBackdrop(ground, 'marked')
    const note = m.store.pauseEditStore.getState().backdropNote!
    expect(note.hit.id).toBe('ground')
    const steps = m.scene.sceneStore.getState().past.length
    m.note.makeClickable(note)
    const after = m.scene.sceneStore.getState()
    expect(after.past.length).toBe(steps + 1)
    expect(after.past.at(-1)!.label).toBe('Make Ground clickable')
    expect((after.doc!.entities[0]!.components as Record<string, unknown>).backdrop).toBe(false)
    expect(after.selection).toEqual(['ground'])
    expect(m.store.pauseEditStore.getState().backdropNote).toBeNull()
    // The game still says backdrop until it hears the change: the scene's "false" wins.
    expect(m.click.clickTarget({ ui: null, hits: [ground] }, { ...ctx, doc: after.doc, selection: [] })).toMatchObject({ kind: 'scene', id: 'ground' })
  })
})
