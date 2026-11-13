/** Plays the bare 3D and 2D templates headlessly: they start, run and stop cleanly with nothing in them. */
import { OrthographicCamera, PerspectiveCamera } from 'three'
import { afterEach, describe, expect, it } from 'vitest'
import scene3d from '../templates/3d/scenes/main.scene.json'
import scene2d from '../templates/2d/scenes/main.scene.json'
import { pixelPerfectFit } from './render/sprites/math'
import { createTestGame, type TestGame } from './testing'

let t: TestGame | null = null
afterEach(() => {
  t?.dispose()
  t = null
})

describe('bare templates', () => {
  it.each([
    ['3d', scene3d, PerspectiveCamera],
    ['2d', scene2d, OrthographicCamera],
  ] as const)('%s plays without errors, rendering from its camera', async (mode, scene, Camera) => {
    t = await createTestGame(scene)
    expect(t.game.sceneMode).toBe(mode)
    expect(t.game.camera).toBeInstanceOf(Camera)
    expect(t.world.list.map((e) => e.id)).toEqual(['main-camera', mode === '3d' ? 'sun' : 'light'])
    // Pressing Play with no game code and no input, then moving the stick: nothing to do, nothing breaks.
    t.step(60)
    t.input.applySynthetic([{ kind: 'action', id: 'move', value: [1, 0] }, { kind: 'action', id: 'jump', value: true }])
    t.step(60)
    expect(t.errors).toEqual([])
    expect(t.warnings).toEqual([])
  })

  it('2d shows 320 x 180 art pixels, scaled by whole numbers on common screens', () => {
    const camera = scene2d.entities[0]!.components.camera!
    for (const [width, height, zoom] of [[1280, 720, 4], [1920, 1080, 6], [2560, 1440, 8], [3840, 2160, 12]] as const) {
      const fit = pixelPerfectFit(width, height, camera.orthoSize, camera.pixelsPerUnit)
      expect(fit.zoom).toBe(zoom)
      expect(fit.halfHeight * 2 * camera.pixelsPerUnit).toBeCloseTo(180)
      expect(fit.halfWidth * 2 * camera.pixelsPerUnit).toBeCloseTo(320)
    }
  })
})
