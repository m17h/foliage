import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { createEmptyScene, type Entity, type SceneDoc } from '@shared/scene'
import type { EntityPose } from '@shared/play'
import { sceneStore } from '@/store/scene'

vi.mock('@/lib/bridge', () => ({ bridge: { invoke: async () => null, on: () => () => undefined, send: () => undefined } }))
vi.mock('@/shell/agent-handoff', () => ({ draftAgentRequest: () => undefined }))
vi.mock('@/panels/code/code-store', () => ({ openCodeView: () => undefined }))
vi.mock('../controller', () => ({ currentSession: () => null }))
import { duplicateInPausedGame, movedTo, startHere } from './actions'
import { pauseEditStore, resetPauseEdit, startKey } from './store'

const PATH = 'scenes/main.scene.json'

const entity = (id: string, position: [number, number, number], components: Entity['components'] = {}): Entity => ({
  id,
  name: id[0]!.toUpperCase() + id.slice(1),
  parent: null,
  enabled: true,
  transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1] },
  components,
})

/** Where the game has an object (no parent): at `position`, turned `rotation` degrees. */
function pose(position: [number, number, number], rotation: [number, number, number] = [0, 0, 0], size = 1): EntityPose {
  const q = new Quaternion().setFromEuler(new Euler(...(rotation.map((d) => (d * Math.PI) / 180) as [number, number, number]), 'XYZ'))
  return {
    local: { position, rotation, scale: [1, 1, 1] },
    world: { position, quaternion: [q.x, q.y, q.z, q.w], scale: [1, 1, 1] },
    parent: null,
    parentWorld: new Matrix4().toArray(),
    bounds: { min: [position[0] - size / 2, position[1] - size / 2, position[2] - size / 2], max: [position[0] + size / 2, position[1] + size / 2, position[2] + size / 2] },
  }
}

function open(entities: Entity[]): void {
  const doc: SceneDoc = { ...createEmptyScene(), entities }
  sceneStore.getState().load(doc, PATH, JSON.stringify(doc))
  pauseEditStore.setState({ editing: true, gameScene: PATH })
}

const doc = () => sceneStore.getState().doc!
const find = (id: string) => doc().entities.find((e) => e.id === id)!

describe('changing the paused game: Start here, Duplicate, moved during play', () => {
  beforeEach(() => resetPauseEdit())
  afterEach(() => sceneStore.getState().unload())

  it('Start here makes where the game has it the start, in tidy numbers, and then it is no longer "moved"', () => {
    open([entity('crate', [0, 0.4, 0])])
    pauseEditStore.setState({ poses: { crate: pose([5.4414, -0.0306, 2.00004], [0, 12.3456, -0.0027]) } })
    expect(movedTo('crate')).not.toBeNull()
    expect(startHere(['crate'])).toBe(1)
    expect(find('crate').transform).toEqual({ position: [5.44, -0.03, 2], rotation: [0, 12.3, 0], scale: [1, 1, 1] })
    expect(movedTo('crate')).toBeNull()
    expect(pauseEditStore.getState().saved?.text).toBe('Crate starts here now')
  })

  it('where the game stands a thing right after its start changed is "at its start" (no endless Start here)', () => {
    open([entity('player', [1, 0.8, 2])])
    // The game keeps it 5 cm above its start (a placement offset of its own).
    const live = pose([1, 0.85, 2])
    pauseEditStore.setState({ poses: { player: live }, settled: { player: { start: startKey(find('player').transform), live: { position: [1, 0.85, 2], rotation: [0, 0, 0], scale: [1, 1, 1] } } } })
    expect(movedTo('player')).toBeNull()
    // Walked off: moved.
    pauseEditStore.setState({ poses: { player: pose([3, 0.85, 2]) } })
    expect(movedTo('player')?.position).toEqual([3, 0.85, 2])
  })

  it('things their own behaviors bob and spin in place are not "moved during play"', () => {
    open([entity('ring', [0, 1, -3.5], { behaviors: { Collectible: {} } } as never)])
    pauseEditStore.setState({ poses: { ring: pose([0, 1.14, -3.5], [90, 137, 0]) } })
    expect(movedTo('ring')).toBeNull()
    pauseEditStore.setState({ poses: { ring: pose([2, 1, -3.5]) } })
    expect(movedTo('ring')).not.toBeNull()
  })

  it('Duplicate puts the copy beside where the original is in the game, as its start (not at the saved start, off screen)', () => {
    open([entity('cube', [2.5, 0.5, -1])])
    // The cube was pushed across the room while playing; the view looks down -Z (its right is +X).
    pauseEditStore.setState({
      poses: { cube: pose([-2.5, 0.5, 1]) },
      view: { camera: { projection: 'perspective', position: [0, 3, 8], quaternion: [0, 0, 0, 1], fov: 50, zoom: 1, near: 0.1, far: 100, orthoHeight: 0 }, size: { width: 800, height: 600 }, flat: false, free: false },
    })
    sceneStore.getState().select('cube', 'replace')
    expect(duplicateInPausedGame()).toBe(1)
    const [copyId] = sceneStore.getState().selection
    expect(copyId).not.toBe('cube')
    const copy = find(copyId!)
    expect(copy.transform.position[0]).toBeGreaterThan(-2.5)
    expect(copy.transform.position[0]).toBeLessThan(-1)
    expect(copy.transform.position.slice(1)).toEqual([0.5, 1])
    // The original keeps its start; one undo step.
    expect(find('cube').transform.position).toEqual([2.5, 0.5, -1])
    expect(sceneStore.getState().past.at(-1)?.label).toBe('Duplicate object')
    expect(new Vector3(...copy.transform.position).distanceTo(new Vector3(-2.5, 0.5, 1))).toBeLessThan(2)
  })
})
