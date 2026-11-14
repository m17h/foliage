/**
 * Characters' automatic colliders fit a standing pose, not a T-pose: the
 * first frame of the idle clip when there is one, otherwise arms let down.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { buildMotionLibrary, buildStocky } from '../../../../../scripts/test-models.mjs'
import { createTestGame, type TestGame } from '../../../testing'

const enc = (text: string) => new TextEncoder().encode(text)
function io(files: Record<string, Uint8Array | string>) {
  return {
    async fetchBinary(url: string) {
      const data = files[url.split('?')[0]!]
      if (data === undefined) throw new Error('file not found')
      const bytes = typeof data === 'string' ? enc(data) : data
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    },
  }
}
const scene = {
  format: 'foliage.scene',
  version: 1,
  name: 'T',
  mode: '3d',
  entities: [{ id: 'c', name: 'C', transform: { position: [0, 0, 0] }, components: { model: { file: 'assets/c.glb', anchor: 'bottom', height: 1.8 }, body: { kind: 'kinematic' }, collider: {} } }],
}

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

describe('standing colliders', () => {
  for (const withIdle of [false, true]) {
    it(withIdle ? 'fits the idle pose' : 'lets a T-pose’s arms down', async () => {
      const files: Record<string, Uint8Array | string> = { 'assets/c.glb': buildStocky() }
      if (withIdle) {
        files['assets/c.motion.json'] = JSON.stringify({ libraries: ['assets/lib.glb'] })
        files['assets/lib.glb'] = buildMotionLibrary()
      }
      t = await createTestGame(scene, [], { modelIO: io(files) })
      t.step(2)
      const e = t.world.getEntity('c')!
      const view = e.model!.view
      const rest = view.localBounds()
      const standing = view.standingBounds()
      const shape = e.collider!.raw.shape as unknown as { radius: number; halfHeight: number }
      const span = rest.max.x - rest.min.x
      // A T-pose spans far wider than the body; standing does not.
      expect(standing.max.x - standing.min.x).toBeLessThan(span * 0.6)
      expect(shape.radius).toBeLessThan(0.36)
      expect(shape.radius).toBeGreaterThan(0.15)
      // Head height: the capsule reaches the top of the head.
      expect(2 * (shape.halfHeight + shape.radius)).toBeGreaterThan(1.6)
      expect(standing.max.y - standing.min.y).toBeCloseTo(rest.max.y - rest.min.y, 0)
    })
  }
})

describe('standing pose in the editor', () => {
  it('a character shows its Standing clip’s first pose; others keep the rest pose', async () => {
    const { ModelAssets, ModelView } = await import('../index')
    const { ModelComponentSchema } = await import('@shared/scene')
    const files: Record<string, Uint8Array | string> = {
      'assets/c.glb': buildStocky(),
      'assets/c.motion.json': JSON.stringify({ libraries: ['assets/lib.glb'] }),
      'assets/lib.glb': buildMotionLibrary(),
    }
    const assets = new ModelAssets({ url: (p) => p, io: io(files) })
    await assets.whenSettled(['assets/c.glb'])
    const view = new ModelView(assets)
    view.apply(ModelComponentSchema.parse({ file: 'assets/c.glb' }))
    expect(view.animation).toBe('')
    view.setStanding(true)
    expect(view.animation).toBe('Idle_Loop')
    expect(view.playing).toBe(false)
    // Its own animation wins; clearing it goes back to standing; not a character: rest pose.
    view.apply(ModelComponentSchema.parse({ file: 'assets/c.glb', animation: 'Walk_Loop' }))
    expect(view.animation).toBe('Walk_Loop')
    view.apply(ModelComponentSchema.parse({ file: 'assets/c.glb' }))
    expect(view.animation).toBe('Idle_Loop')
    view.setStanding(false)
    expect(view.animation).toBe('')
    view.dispose()
    assets.dispose()
  })
})
