import { describe, expect, it } from 'vitest'
import { createEmptyScene, type Entity, type SceneDoc, type Vec3 } from '@shared/scene'
import type { HostMessage } from '@shared/play'
import { LiveBridge } from './bridge'
import { UndoMemory, rememberedChannels } from './undo-memory'

const crate = (position: Vec3, extra: Partial<Entity> = {}): Entity => ({
  id: 'crate',
  name: 'Crate',
  parent: null,
  enabled: true,
  transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1] },
  components: {},
  ...extra,
})
const doc = (...entities: Entity[]): SceneDoc => ({ ...createEmptyScene(), entities })

function setup() {
  const sent: HostMessage[] = []
  const moved: string[] = []
  let pending: (() => void) | null = null
  const bridge = new LiveBridge({
    post: (m) => sent.push(m),
    moved: (m) => moved.push(m.entityId),
    schedule: (run) => {
      pending = run
      return () => (pending = null)
    },
  })
  return { bridge, sent, moved, frame: () => pending?.() }
}

describe('the live bridge', () => {
  it('coalesces moves while dragging into one per frame, then sends a final move of the touched channels', () => {
    const { bridge, sent, frame, moved } = setup()
    const a = doc(crate([0, 0, 0]))
    const b = doc(crate([1, 0, 0]))
    const c = doc(crate([2, 0, 0]))
    bridge.sceneChanged(a, b, true, false)
    bridge.sceneChanged(b, c, true, true)
    expect(sent).toEqual([])
    expect(moved).toEqual(['crate', 'crate'])
    frame()
    expect(sent).toEqual([{ type: 'set-transform', entityId: 'crate', position: [2, 0, 0], final: false }])
    // The drag ends: no document change, one final move.
    bridge.sceneChanged(c, c, false, true)
    expect(sent.at(-1)).toEqual({ type: 'set-transform', entityId: 'crate', position: [2, 0, 0], final: true })
  })

  it('sends other changes at once, after the queued moves', () => {
    const { bridge, sent } = setup()
    const a = doc(crate([0, 0, 0]))
    const b = doc(crate([1, 0, 0]))
    bridge.sceneChanged(a, b, true, false)
    const named = doc(crate([1, 0, 0], { name: 'Box' }))
    bridge.sceneChanged(b, named, false, true)
    expect(sent.map((m) => m.type)).toEqual(['set-transform', 'set-components', 'set-transform'])
  })

  it('undo of a step made on the paused game sends where it was in the game, not the file', () => {
    const { bridge, sent } = setup()
    const memory = new UndoMemory()
    // The crate starts at 0 in the file, fell to y -2 in the game, was dragged to x 5.
    memory.record(42, new Map([['crate', { position: [0, -2, 0] as Vec3 }]]))
    bridge.undoing(memory.before(42))
    bridge.sceneChanged(doc(crate([5, -2, 0])), doc(crate([0, 0, 0])), false, false)
    expect(sent).toEqual([{ type: 'set-transform', entityId: 'crate', position: [0, -2, 0], final: true }])
    // Only the next change: a later undo of another step sends the file's values.
    bridge.sceneChanged(doc(crate([0, 0, 0])), doc(crate([1, 0, 0])), false, false)
    expect(sent.at(-1)).toMatchObject({ position: [1, 0, 0] })
  })

  it('memory keeps the newest steps only', () => {
    const memory = new UndoMemory(2)
    for (const id of [1, 2, 3]) memory.record(id, new Map([['a', { position: [id, 0, 0] as Vec3 }]]))
    expect(memory.size).toBe(2)
    expect(memory.before(1)).toBeUndefined()
    expect(memory.before(3)?.get('a')?.position).toEqual([3, 0, 0])
  })

  it('remembered channels replace only the channels a change sends', () => {
    expect(rememberedChannels({ position: [1, 1, 1] as Vec3 }, { position: [0, 0, 0] as Vec3, rotation: [0, 90, 0] as Vec3 })).toEqual({ position: [0, 0, 0] })
  })
})
