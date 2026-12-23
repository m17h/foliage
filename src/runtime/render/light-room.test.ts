import { describe, expect, it } from 'vitest'
import { BoxGeometry, DirectionalLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PointLight, Scene, SpotLight, type Light, type Object3D } from 'three'
import { emptyRoom, fits, grown, LightRoom, lightKind, LIGHT_KINDS, spareRoom, type Room } from './light-room'
import type { ProgramGate } from './warmup'

/** What three would count in this scene, as its shaders see it. */
function counted(scene: Scene): Partial<Room> {
  const room = emptyRoom()
  scene.traverseVisible((o) => {
    const kind = (o as Light).isLight && o.layers.mask ? lightKind(o as Light) : null
    if (kind) room[kind]++
  })
  return Object.fromEntries(LIGHT_KINDS.filter((k) => room[k]).map((k) => [k, room[k]]))
}

/** A game with a lit box: `frame` draws once and gives what the shaders counted; shaders are ready `slow` frames after they were asked for. */
function game(slow = 3) {
  const scene = new Scene()
  const camera = new PerspectiveCamera()
  const box = new Mesh(new BoxGeometry(), new MeshStandardMaterial())
  scene.add(box, new Mesh(new BoxGeometry(), new MeshBasicMaterial()))
  const asked: { objects: number; room: Partial<Room> }[] = []
  let making = 0
  const gate = { ahead: false, get pending() { return making > 0 ? 1 : 0 }, settle: () => (making > 0 ? making-- : 0) } as unknown as ProgramGate
  const room = new LightRoom({
    scene, gate, budget: () => 12, signature: () => scene.children.length,
    objects: () => scene.children.filter((o) => (o as Mesh).isMesh),
    compile: (objects: readonly Object3D[], _camera, stage) => { asked.push({ objects: objects.length, room: counted(stage) }); making = slow },
  })
  const frame = () => {
    const lights: Light[] = []
    scene.traverseVisible((o) => { if ((o as Light).isLight) lights.push(o as Light) })
    room.begin(lights, camera)
    const seen = counted(scene)
    if (room.live) room.advance(camera)
    room.end()
    return seen
  }
  const lamp = (shadow = false) => {
    const light = new PointLight()
    light.castShadow = shadow
    scene.add(light)
    return light
  }
  return { scene, room, frame, lamp, asked }
}

describe('rooms for lights', () => {
  it('grow a few lamps at a time, and others by what is needed', () => {
    const need = { ...emptyRoom(), point: 5, spot: 1, dirShadow: 1 }
    expect(grown(emptyRoom(), need)).toMatchObject({ point: 8, spot: 2, dirShadow: 1, hemi: 0 })
    expect(fits(need, grown(emptyRoom(), need))).toBe(true)
    // What fits already stays.
    expect(grown({ ...emptyRoom(), point: 6 }, need).point).toBe(6)
  })

  it('have some to spare, up to as many as shine at once', () => {
    expect(spareRoom(emptyRoom(), 12)).toMatchObject({ point: 4, spot: 2 })
    expect(spareRoom({ ...emptyRoom(), point: 3 }, 12).point).toBe(4)
    expect(spareRoom({ ...emptyRoom(), point: 4, spot: 2 }, 12)).toMatchObject({ point: 8, spot: 4 })
    // Only where all places are taken.
    expect(spareRoom({ ...emptyRoom(), point: 4, spot: 2 }, 12, { ...emptyRoom(), point: 4, spot: 1 })).toMatchObject({ point: 8, spot: 2 })
    expect(spareRoom({ ...emptyRoom(), point: 12, spot: 12 }, 12)).toEqual({ ...emptyRoom(), point: 12, spot: 12 })
    expect(spareRoom({ ...emptyRoom(), point: 40 }, 12).point).toBe(40)
  })
})

describe('lights that come and go', () => {
  it('leave the number the shaders count as it is', () => {
    const g = game()
    const [a, b] = [g.lamp(), g.lamp()]
    expect(g.frame()).toEqual({ point: 2 })
    g.room.live = true
    a.visible = false
    expect(g.frame()).toEqual({ point: 2 })
    b.removeFromParent()
    expect(g.frame()).toEqual({ point: 2 })
    a.visible = true
    expect(g.frame()).toEqual({ point: 2 })
    expect(g.room.waiting).toBe(0)
  })

  it('shine once shaders with a place for them are ready, and nothing else changes until then', () => {
    const g = game()
    g.lamp()
    g.frame()
    g.room.live = true
    const late = g.lamp()
    let frames = 0
    while (g.frame().point === 1 && frames < 50) {
      frames++
      expect(late.layers.mask).toBe(1)
    }
    expect(frames).toBeGreaterThan(2)
    expect(g.frame()).toEqual({ point: 4 })
    expect(g.room.waiting).toBe(0)
    // Asked with the lights they are drawn with, for the lit box only.
    expect(g.asked[0]).toEqual({ objects: 1, room: { point: 4 } })
  })

  it('do not wait when a little more room was made ready while playing', () => {
    const g = game()
    g.lamp()
    g.frame()
    g.room.live = true
    for (let i = 0; i < 20; i++) expect(g.frame()).toEqual({ point: 1 })
    g.lamp()
    expect(g.frame()).toMatchObject({ point: 4 })
    expect(g.room.waiting).toBe(0)
  })

  it('have places to spare from the start of a scene, and no shader is made just in case', () => {
    const g = game()
    g.room.reset({ ...emptyRoom(), point: 1 })
    g.lamp()
    g.room.live = true
    for (let i = 0; i < 3; i++) {
      for (let frames = 0; frames < 20; frames++) expect(g.frame()).toEqual({ point: 4, spot: 2 })
      expect(g.asked).toEqual([])
      if (i < 2) g.lamp()
    }
    // The last place is taken: now more are made ready.
    g.lamp()
    for (let frames = 0; frames < 20; frames++) expect(g.frame()).toEqual({ point: 4, spot: 2 })
    expect(g.asked[0]!.room).toEqual({ point: 8, spot: 2 })
    g.lamp()
    expect(g.frame()).toEqual({ point: 8, spot: 2 })
    expect(g.room.waiting).toBe(0)
  })

  it('shine without their shadow first when there is a place for that', () => {
    const g = game(200)
    g.lamp()
    const other = g.lamp()
    g.frame()
    g.room.live = true
    other.visible = false
    g.frame()
    const lamp = g.lamp(true)
    expect(g.frame()).toEqual({ point: 2 })
    expect(lamp.castShadow).toBe(true)
    expect(lamp.layers.mask).toBe(1)
  })

  it('keep the sun up while it changes how it casts its shadow', () => {
    const g = game(200)
    const sun = new DirectionalLight()
    sun.castShadow = true
    g.scene.add(sun)
    g.frame()
    g.room.live = true
    sun.castShadow = false
    const shade = sun.shadow.intensity
    expect(g.frame()).toEqual({ dirShadow: 1 })
    expect(sun.castShadow).toBe(false)
    expect(sun.shadow.intensity).toBe(shade)
  })

  it('all get their place at once while a scene loads or a still picture is taken', () => {
    const g = game()
    g.room.reset({ ...emptyRoom(), point: 4 })
    g.scene.add(new SpotLight())
    expect(g.frame()).toEqual({ point: 8, spot: 2 })
  })

  it('are never seen as stand-ins by game code', () => {
    const g = game()
    g.room.reset({ ...emptyRoom(), point: 4, pointShadow: 1, spotMap: 1, hemi: 1, rect: 1, sunShadow: 1, probe: 1, dirShadow: 1 })
    const before = [...g.scene.children]
    expect(g.frame()).toEqual({ point: 8, spot: 2, pointShadow: 1, spotMap: 1, hemi: 1, rect: 1, sunShadow: 1, probe: 1, dirShadow: 1 })
    expect(g.scene.children).toEqual(before)
  })

  it('that the engine itself wants are asked for, and allowed when there is a place', () => {
    const g = game()
    g.lamp()
    g.frame()
    g.room.live = true
    const sun = new DirectionalLight()
    expect(g.room.allows(sun)).toBe(false)
    for (let i = 0; i < 20 && !g.room.allows(sun); i++) g.frame()
    expect(g.room.allows(sun)).toBe(true)
    g.scene.add(sun)
    expect(g.frame()).toMatchObject({ dir: 1 })
    expect(g.room.waiting).toBe(0)
  })
})
