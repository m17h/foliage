/**
 * The Joint section renders for a jointed object, and every scene-store
 * selector it uses gives the same value twice for the same state. A selector
 * that builds a new object each time makes React re-render forever (error
 * 185: the Inspector stopped working as soon as a jointed object was selected).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene, type SceneDoc } from '@shared/scene'

// The editor's modules reach for the app bridge when loaded; markup needs none of it.
vi.hoisted(() => {
  ;(globalThis as { window?: unknown }).window = { bridge: { on: () => () => undefined, send: () => undefined, invoke: async () => null } }
})

const unstable: string[] = []
vi.mock('@/store/scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/scene')>()
  const store = actual.useSceneStore
  // As React checks in development: the same state must give the same snapshot.
  const checked = ((selector?: (s: ReturnType<typeof store.getState>) => unknown) => {
    if (selector) {
      const state = store.getState()
      const a = selector(state)
      const b = selector(state)
      if (!Object.is(a, b)) unstable.push(String(selector).slice(0, 160))
    }
    // Markup only: read the state now (server rendering would read the store's first state, without the scene).
    return selector ? selector(store.getState()) : store.getState()
  }) as typeof store
  Object.assign(checked, store)
  return { ...actual, useSceneStore: checked }
})

const { TooltipProvider } = await import('@/components/ui')
const { sceneStore } = await import('@/store/scene')
const { JointSection } = await import('./JointSection')

const entity = (id: string, components: Record<string, unknown>, position: [number, number, number] = [0, 0, 0]) => ({ id, name: id, parent: null, enabled: true, transform: { position, rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }, components })

function show(doc: SceneDoc, ids: string[]): string {
  sceneStore.getState().load(doc, 'scenes/main.scene.json', serializeScene(doc))
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(JointSection, { ids })))
}

describe('the Joint section', () => {
  it.each([
    ['a hinge to a frame', { kind: 'hinge', to: 'frame' }],
    ['a rope to a missing object', { kind: 'rope', to: 'gone' }],
    ['a joint to the world', { kind: 'fixed' }],
  ])('renders %s with stable store reads', (_name, joint) => {
    unstable.length = 0
    const doc: SceneDoc = { ...createEmptyScene('T'), entities: [entity('door', { body: { kind: 'dynamic' }, joint }, [1, 1, 0]), entity('frame', {}, [0, 1, 0])] }
    const html = show(doc, ['door'])
    expect(html).toContain('Holds to')
    expect(unstable).toEqual([])
  })
})
