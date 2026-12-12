import { describe, expect, it } from 'vitest'
import { SceneDocSchema, type SceneDoc } from '@shared/scene'
import { cameraStart } from '@shared/character2d/camera-start'
import { defaultLayers, type TilemapDoc } from '@shared/tilemap/format'
import template from '../../../templates/2d/scenes/main.scene.json'
import { fitSceneToMap } from '@/tilemap/scene-fit'
import { addPlayableCharacter2D } from './playable'
import { cameraOnPlayer } from './camera'

const fresh = (): SceneDoc => SceneDocSchema.parse(template)
const map = (w: number, h: number, start: [number, number]): TilemapDoc => ({
  format: 'foliage.tilemap', version: 1, size: [w, h], look: 'rich', view: 'side', layers: defaultLayers('side'), terrains: [], tiles: [], places: [{ id: 'player-start', kind: 'player-start', x: start[0], y: start[1] }], seed: 1,
})
const cameraOf = (d: SceneDoc) => d.entities.find((e) => e.components.camera)!

describe('the 2D camera starts at the player', () => {
  it('cameraStart: the follow aim at the feet, kept inside level edges', () => {
    const cam = { components: { camera: { projection: 'orthographic', orthoSize: 6 } } } as never
    expect(cameraStart(cam, [10, 2])).toEqual([10, 3])
    // Near the left edge of a map from -36: half the view (6 x 16/9) stays inside.
    expect(cameraStart(cam, [-32.5, -7], { minX: -36, maxX: 36, minY: -16, maxY: 16 })).toEqual([-25.33, -6])
    const aimed = { components: { camera: { projection: 'orthographic', orthoSize: 6 }, behaviors: { FollowCamera2D: { offset: [0, 2, 0] } } } } as never
    expect(cameraStart(aimed, [0, 0])).toEqual([0, 2])
  })

  it('a new map moves the template camera (no FollowCamera2D yet) to its start, and says so', () => {
    const moved = { player: [] as string[], camera: null as string | null }
    const d = fitSceneToMap(fresh(), map(72, 32, [3, 22]), [-36, 16, 0], moved)
    const cam = cameraOf(d)
    expect(moved.camera).toBe(cam.id)
    expect(moved.player).toEqual([])
    // Start feet: [-32.5, -7]; aim 1 m up, inside the map.
    expect(cam.transform.position[0]).toBeCloseTo(-36 + 6 * (16 / 9), 1)
    expect(cam.transform.position[1]).toBeCloseTo(-6, 5)
    expect(cam.transform.position[2]).toBe(fresh().entities.find((e) => e.components.camera)!.transform.position[2])
  })

  it('frames the farmyard on a fresh camera and keeps a custom zoom', () => {
    const farm: TilemapDoc = { ...map(112, 80, [27, 39]), view: 'top', start: 'farm 112x80 seed 7' }
    const scene = fresh()
    const camera = () => cameraOf(fitSceneToMap(scene, farm, [-56, 40, 0])).components.camera!
    expect(camera().orthoSize).toBe(6.5)
    cameraOf(scene).components.camera!.orthoSize = 3.25
    expect(camera().orthoSize).toBe(3.25)
  })

  it('a camera that starts following a player is moved to it; one already following and in view stays', () => {
    const made = addPlayableCharacter2D(fresh(), { at: [20, 4] })
    const r = cameraOnPlayer(made.doc, made.player, made.camera, true)
    expect(r.moved).toEqual([20, 5.02])
    expect(cameraOf(r.doc).transform.position.slice(0, 2)).toEqual([20, 5.02])
    // Already following, a little off (set by hand): left alone.
    const nudged = { ...r.doc, entities: r.doc.entities.map((e) => (e.id === made.camera ? { ...e, transform: { ...e.transform, position: [21, 5.5, 50] as [number, number, number] } } : e)) }
    expect(cameraOnPlayer(nudged, made.player, made.camera, false).moved).toBeNull()
    // Following, but so far away the player would not be in view: brought back.
    const lost = { ...r.doc, entities: r.doc.entities.map((e) => (e.id === made.camera ? { ...e, transform: { ...e.transform, position: [-30, 0, 50] as [number, number, number] } } : e)) }
    expect(cameraOnPlayer(lost, made.player, made.camera, false).moved).toEqual([20, 5.02])
  })
})

describe('a new map replaces the starter ground strip it covers', () => {
  const groundOf = (d: SceneDoc) => d.entities.filter((e) => e.components.sprite?.image === 'builtin:ground')
  const withGround = () => addPlayableCharacter2D(fresh(), { at: [0, 0] }).doc

  it('removes the one-click character\'s ground strip under a new side map, and says so', () => {
    const before = withGround()
    expect(groundOf(before)).toHaveLength(1)
    const moved: { player: string[]; camera: string | null; removed?: string[] } = { player: [], camera: null }
    const d = fitSceneToMap(before, map(72, 32, [3, 22]), [-36, 16, 0], moved)
    expect(groundOf(d)).toEqual([])
    expect(moved.removed).toEqual(['Ground'])
    // The player is still there (moved to the start).
    expect(moved.player).toEqual(['Player'])
  })

  it('keeps a strip changed by hand and one away from the map; a top-down map replaces it too', () => {
    const resized = withGround()
    const g = groundOf(resized)[0]!
    const custom = { ...resized, entities: resized.entities.map((e) => (e.id === g.id ? { ...e, components: { ...e.components, collider: { ...e.components.collider!, size: [40, 1.8, 1] as [number, number, number] } } } : e)) }
    const moved: { player: string[]; camera: string | null; removed?: string[] } = { player: [], camera: null }
    expect(groundOf(fitSceneToMap(custom, map(72, 32, [3, 22]), [-36, 16, 0], moved))).toHaveLength(1)
    expect(moved.removed).toEqual([])
    // A map far to the right of the strip.
    expect(groundOf(fitSceneToMap(withGround(), map(72, 32, [3, 22]), [100, 16, 0]))).toHaveLength(1)
    // A top-down map: the solid strip would be a wall across it.
    const top = { ...map(72, 32, [3, 22]), view: 'top' as const, layers: defaultLayers('top') }
    expect(groundOf(fitSceneToMap(withGround(), top, [-36, 16, 0]))).toEqual([])
  })
})
