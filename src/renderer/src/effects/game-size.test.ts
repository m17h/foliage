import { describe, expect, it } from 'vitest'
import type { SceneDoc } from '@shared/scene'
import { gameSize } from './game-size'

const entity = (id: string, components: Record<string, unknown>, position: [number, number, number] = [0, 0, 0], parent: string | null = null) =>
  ({ id, name: id, parent, enabled: true, transform: { position, rotation: [0, 0, 0], scale: [1, 1, 1] }, components }) as SceneDoc['entities'][number]

describe('an effect at its size in the game', () => {
  it('2D pixel art: whole screen pixels per art pixel, as the pixel-perfect camera picks them', () => {
    const scene = { mode: '2d' as const, entities: [entity('cam', { camera: { projection: 'orthographic', orthoSize: 5, pixelPerfect: true, pixelsPerUnit: 16 } })] }
    const size = gameSize(scene, { pixel: true })
    // 1080 / (2 * 5 * 16) = 6.75: 6 screen pixels per art pixel.
    expect(size).toMatchObject({ pixelsPerUnit: 16, zoom: 6, pxPerMeter: 96 })
    // An effect drawn with finer art keeps the same size on screen.
    expect(gameSize(scene, { pixel: true, pixelsPerUnit: 32 })).toMatchObject({ zoom: 3, pxPerMeter: 96 })
  })

  it('3D: the camera\'s view at its distance from the effect', () => {
    const scene = { mode: '3d' as const, entities: [entity('cam', { camera: { fov: 60 } }, [0, 0, 10]), entity('fire', { effect: {} }, [0, 0, 0])] }
    const size = gameSize(scene, { pixel: false, entityId: 'fire' })
    expect(size.pxPerMeter).toBeCloseTo(1080 / (2 * 10 * Math.tan(Math.PI / 6)), 5)
    expect(size.label).toContain('10 m')
    // A camera following the player: its offset.
    const follow = { mode: '3d' as const, entities: [entity('p', {}), entity('cam', { camera: { fov: 60 } }, [0, 3, 4], 'p')] }
    expect(gameSize(follow, { pixel: false }).label).toContain('5 m')
    // No camera: 8 m away.
    expect(gameSize({ mode: '3d', entities: [] }, { pixel: false }).label).toContain('8 m')
  })
})
