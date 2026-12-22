/**
 * FollowCamera2D in side view, played headlessly: the lead seen while
 * running is the look-ahead set (the follow lag is made up), and a short
 * stop keeps it (no swing back and forth at every wall or ledge).
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { OrthographicCamera } from 'three'
import { createTestGame, type TestGame } from './testing'
import type { EntityImpl } from './world'
import { PLACEHOLDER_COLLIDER } from '@shared/character2d/placeholder'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

function scene(follow: Record<string, unknown> = {}) {
  return {
    format: 'foliage.scene',
    name: 'Camera test',
    mode: '2d',
    gravity: [0, -9.81, 0],
    entities: [
      { id: 'cam', name: 'Camera', transform: { position: [0, 1, 50] }, components: { camera: { projection: 'orthographic', orthoSize: 6 }, behaviors: { FollowCamera2D: { pixelSnap: false, ...follow } } } },
      { id: 'ground', name: 'Ground', transform: { position: [0, -0.5, 0], scale: [400, 1, 1] }, components: { collider: { shape: 'box' } } },
      { id: 'player', name: 'Player', transform: { position: [0, 0.02, 0] }, components: { sprite: { image: 'builtin:sprout', animation: 'idle', order: 10 }, body: { kind: 'kinematic' }, collider: PLACEHOLDER_COLLIDER, tags: ['player'], behaviors: { PlatformerCharacter: {} } } },
    ],
  }
}

const key = (code: string, down: boolean) => t!.input.applySynthetic([{ kind: 'key', code, down }])
const lead = () => t!.world.getEntity('cam')!.position.x - t!.world.getEntity('player')!.position.x
const seconds = (s: number) => t!.step(Math.round(s * 60))

describe('FollowCamera2D (side view)', () => {
  it('leads a running player by the look-ahead set, and holds it through a short stop', async () => {
    t = await createTestGame(scene())
    expect(t.errors).toEqual([])
    seconds(0.5)
    key('KeyD', true)
    seconds(3)
    // Running at top speed: the lead is the look-ahead (2.5 m), not look-ahead minus the follow lag (~1.4 m).
    expect(lead()).toBeGreaterThan(2.2)
    expect(lead()).toBeLessThan(2.9)
    key('KeyD', false)
    seconds(0.35)
    // A short stop: the view stays ahead.
    expect(lead()).toBeGreaterThan(2)
    // A long stop: it settles to half the look-ahead the way the player faces.
    seconds(4)
    expect(lead()).toBeGreaterThan(1)
    expect(lead()).toBeLessThan(1.5)
  })

  it('a light hit while a big shake fades does not bring the big one back; shaking off stays still', async () => {
    t = await createTestGame(scene({ lookAhead: 0 }))
    seconds(3)
    const cam = t.world.getEntity('cam')!
    const rest = cam.position.clone()
    const most = (frames: number) => {
      let far = 0
      for (let i = 0; i < frames; i++) {
        t!.step(1)
        far = Math.max(far, cam.position.distanceTo(rest))
      }
      return far
    }
    t.game.events.emit('camera-shake', { strength: 0.6, seconds: 0.5 })
    expect(most(27)).toBeGreaterThan(0.3)
    t.game.events.emit('camera-shake', { strength: 0.05, seconds: 0.12 })
    expect(most(12)).toBeLessThan(0.2)
    expect(most(3)).toBeLessThan(0.01)
    t.game.settings.set('shaking', 'off')
    t.game.events.emit('camera-shake', { strength: 0.6, seconds: 0.5 })
    expect(most(20)).toBeLessThan(0.01)
  })

  it('look-ahead and hold stay editable: none at all keeps the camera on the player', async () => {
    t = await createTestGame(scene({ lookAhead: 0, lookAheadHold: 0 }))
    seconds(0.5)
    key('KeyD', true)
    seconds(3)
    expect(Math.abs(lead())).toBeLessThan(0.3)
    key('KeyD', false)
    seconds(2)
    expect(Math.abs(lead())).toBeLessThan(0.1)
  })

  it('drawn wider for a picture it stays inside the level there, and keeps its own place for the panel', async () => {
    t = await createTestGame(scene({ lookAhead: 0, useBounds: true, minX: -8, maxX: 60, minY: -20, maxY: 40 }))
    const entity = t.world.getEntity('cam')!
    const camera = entity.camera as OrthographicCamera
    const wide = (aspect: number) => Object.assign(camera, { left: -camera.top * aspect, right: camera.top * aspect })
    wide(0.5)
    seconds(3)
    const panel = entity.position.x
    // The player at 0: the narrow panel (3 m to each side) shows them in the middle.
    expect(panel).toBeCloseTo(0, 1)
    wide(16 / 9)
    camera.userData.homeView = [0.5 / (16 / 9), 1]
    seconds(1)
    expect(entity.position.x).toBeCloseTo(-8 + camera.right, 2)
    // Back: where it was at once, no easing back from the picture's place.
    delete camera.userData.homeView
    wide(0.5)
    t.step(1)
    expect(entity.position.x).toBeCloseTo(panel, 2)
    // A world that stands still (paused): asked for once.
    wide(16 / 9)
    const hooks = [...(entity as EntityImpl).instances].map((i) => i.hooks as { reframe?(): void }).find((h) => h.reframe)!
    hooks.reframe!()
    expect(entity.position.x).toBeCloseTo(-8 + camera.right, 2)
  })
})
