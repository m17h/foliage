/**
 * Lights come and go without a stop.
 *
 * How many lights of each kind there are is part of every lit shader. One lamp more, a first muzzle flash,
 * a torch that goes out: three.js then builds the shader of every lit material in view again, and the game
 * stands still for it (half a second in a small game, nine seconds in a big one).
 *
 * The room is how many of each kind the shaders now in use have place for. Places no light uses hold a dark
 * stand-in, which adds exactly nothing to the picture (and is skipped per pixel, light-chunks.ts), so lights
 * can go and come back freely. A scene starts with a place for every light in it, lit or not, and a few lamps
 * more. When more shine than there are places, shaders with more places are made in the background, and the new
 * light shines once they are ready (a moment later the first time; a lamp with shadows meanwhile shines without
 * them if it can). To make that moment rare, more places are made ready once all are taken.
 *
 * Making shaders is never free, also in the background: the graphics driver does part of it one at a time, and
 * whatever else needs it then (this page's own text and buttons, too) waits. So none are made just in case.
 *
 * Nothing limits how many lights there can be. The scene is left as it was after each frame: game code never
 * meets a stand-in.
 */
import { DataTexture, DirectionalLight, DoubleSide, HemisphereLight, LightProbe, Object3D, PointLight, RectAreaLight, Scene, SpotLight, type Camera, type Light, type Material, type Mesh, type Texture } from 'three'
import { SunLight } from 'three/addons/lights/SunLight.js'
import type { ProgramGate } from './warmup'

/** Kinds of light a shader counts. */
export const LIGHT_KINDS = ['sun', 'sunShadow', 'dir', 'dirShadow', 'point', 'pointShadow', 'spot', 'spotShadow', 'spotMap', 'spotMapShadow', 'hemi', 'rect', 'probe'] as const
export type LightKind = (typeof LIGHT_KINDS)[number]
export type Room = Record<LightKind, number>

/** The same light without (or with) its shadow. */
const PLAIN: Partial<Record<LightKind, LightKind>> = { sunShadow: 'sun', dirShadow: 'dir', pointShadow: 'point', spotShadow: 'spot', spotMapShadow: 'spotMap' }
const SHADOWED: Partial<Record<LightKind, LightKind>> = { sun: 'sunShadow', dir: 'dirShadow', point: 'pointShadow', spot: 'spotShadow', spotMap: 'spotMapShadow' }

/** Lamps come in numbers: places for them are added a few at a time. */
const STEPS: Partial<Record<LightKind, number>> = { point: 4, spot: 2 }
/** Work on the next room per frame while nothing waits for it, and while a light does (milliseconds). */
const CALM_MS = 1.5
const URGENT_MS = 5
/** Programs in the making at once, in the same two cases. */
const CALM_AT_ONCE = 2
const URGENT_AT_ONCE = 8
/** Frames between looks for materials that are new since the next room was made ready. */
const LOOK_AGAIN = 120

type AnyLight = Light & {
  isAmbientLight?: boolean; isSunLight?: boolean; isDirectionalLight?: boolean; isPointLight?: boolean; isSpotLight?: boolean; isHemisphereLight?: boolean; isRectAreaLight?: boolean; isLightProbe?: boolean
  map?: Texture | null
  shadow?: { intensity: number; autoUpdate: boolean; needsUpdate: boolean; mapSize: { set(x: number, y: number): void }; camera: { far?: number }; dispose?(): void }
}

export const emptyRoom = (): Room => Object.fromEntries(LIGHT_KINDS.map((k) => [k, 0])) as Room

export function lightKind(light: Light): LightKind | null {
  const l = light as AnyLight
  const shadow = l.castShadow ? 'Shadow' : ''
  if (l.isPointLight) return `point${shadow}`
  if (l.isSpotLight) return l.map ? `spotMap${shadow}` : `spot${shadow}`
  if (l.isSunLight) return `sun${shadow}`
  if (l.isDirectionalLight) return `dir${shadow}`
  if (l.isHemisphereLight) return 'hemi'
  if (l.isRectAreaLight) return 'rect'
  if (l.isLightProbe) return 'probe'
  return null
}

/** Whether everything in `need` has a place in `room`. */
export function fits(need: Room, room: Room): boolean {
  for (const kind of LIGHT_KINDS) if (need[kind] > room[kind]) return false
  return true
}

/** A room with a place for all of `need` and all `room` has; kinds that did not fit grow a step at a time. */
export function grown(room: Room, need: Room): Room {
  const out = emptyRoom()
  for (const kind of LIGHT_KINDS) {
    const step = STEPS[kind] ?? 1
    out[kind] = need[kind] <= room[kind] ? room[kind] : Math.ceil(need[kind] / step) * step
  }
  return out
}

/**
 * The room to have ready before it is needed: a few more lamps, of the kinds that come and go, where `need`
 * fills all places. `budget`: point and spot lights that shine at once.
 */
export function spareRoom(room: Room, budget: number, need = room): Room {
  const out = { ...room }
  for (const kind of ['point', 'spot'] as const) {
    if (need[kind] < room[kind]) continue
    const step = STEPS[kind]!
    out[kind] = Math.max(room[kind], Math.min(budget, Math.ceil((room[kind] + 1) / step) * step))
  }
  return out
}

let picture: DataTexture | null = null
function darkPicture(): DataTexture {
  if (!picture) {
    picture = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
    picture.needsUpdate = true
  }
  return picture
}

/** A light of `kind` that is dark and casts nothing (its tiny shadow map is made once). */
function darkLight(kind: LightKind): Light {
  const base = kind.replace('Shadow', '')
  const light = (base === 'point' ? new PointLight(0, 0) : base === 'spot' || base === 'spotMap' ? new SpotLight(0, 0) : base === 'sun' ? new SunLight(0, 0) : base === 'dir' ? new DirectionalLight(0, 0)
    : base === 'hemi' ? new HemisphereLight(0, 0, 0) : base === 'rect' ? new RectAreaLight(0, 0, 1, 1) : new LightProbe(undefined, 0)) as AnyLight
  light.name = 'Dark stand-in light'
  light.userData.standIn = true
  light.layers.enableAll()
  // Far from everything: nothing is at the light itself, and nothing falls into its shadow map.
  if (base !== 'sun' && base !== 'hemi') light.position.set(0, -1e6, 0)
  if (base === 'spotMap') light.map = darkPicture()
  if (kind.endsWith('Shadow')) {
    light.castShadow = true
    const shadow = light.shadow!
    shadow.intensity = 0
    shadow.mapSize.set(4, 4)
    if (base !== 'sun') shadow.camera.far = 1
    shadow.autoUpdate = false
    shadow.needsUpdate = true
  }
  const target = (light as unknown as { target?: Object3D }).target
  target?.position.set(0, -1e6 - 1, 0)
  target?.updateMatrixWorld()
  light.updateMatrixWorld()
  return light
}

/** A material whose shader has the lights in it. */
function takesLight(material: Material): boolean {
  const m = material as Material & { isMeshStandardMaterial?: boolean; isMeshLambertMaterial?: boolean; isMeshPhongMaterial?: boolean; isMeshToonMaterial?: boolean; isShadowMaterial?: boolean; lights?: boolean }
  return !!(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshToonMaterial || m.isShadowMaterial || m.lights === true)
}

/** What besides its material decides an object's shader, so that alike ones are asked for once. */
function shapeKey(object: Object3D): string {
  const o = object as Mesh & { isInstancedMesh?: boolean; isBatchedMesh?: boolean; isSkinnedMesh?: boolean; instanceColor?: unknown; morphTexture?: unknown; _colorsTexture?: unknown }
  const a = o.geometry?.attributes ?? {}
  const m = o.geometry?.morphAttributes ?? {}
  return `${o.type}${o.isInstancedMesh ? 'i' : ''}${o.isBatchedMesh ? 'b' : ''}${o.isSkinnedMesh ? 's' : ''}${o.instanceColor ? 'c' : ''}${o.morphTexture ? 'm' : ''}${o._colorsTexture ? 'C' : ''}${a.normal ? 'n' : ''}${a.tangent ? 't' : ''}${a.color ? a.color.itemSize : ''}${a.uv ? 'u' : ''}${m.position?.length ?? 0},${m.normal?.length ?? 0},${m.color?.length ?? 0}`
}

export interface LightRoomHost {
  scene: Scene
  gate: ProgramGate
  /** Everything that can be drawn, shown or not. */
  objects(): Object3D[]
  /** Asks for the shaders of `objects` with the lights, fog and surroundings of `stage`. */
  compile(objects: readonly Object3D[], camera: Camera, stage: Scene): void
  /** Changes when other things are in the scene (scan.ts). */
  signature(): number
  /** Point and spot lights that shine at once (crowd.ts). */
  budget(): number
}

interface NextRoom {
  room: Room
  /** Things still to be looked at, and those whose shaders are still to be asked for. */
  look: Object3D[]
  queue: Object3D[]
  /** What was asked for (material, its version, shape). */
  asked: Set<string>
  ready: boolean
  /** When everything in the scene was last looked at, and what was in it then. */
  lookedAt: number
  signature: number
  /** A light waits for it. */
  urgent: boolean
}

export class LightRoom {
  /** Places in the shaders now in use. */
  room = emptyRoom()
  /** Lights that waited for their place in the last frame (for tests and the readout). */
  waiting = 0
  private readonly pads = new Map<LightKind, Light[]>()
  private readonly group = new Object3D()
  /** What shone in the last frame. */
  private shown = new Set<Light>()
  private showing = new Set<Light>()
  private readonly need = emptyRoom()
  private readonly byKind = new Map<LightKind, Light[]>(LIGHT_KINDS.map((k) => [k, []]))
  private readonly changed: { light: AnyLight; mask: number; cast: boolean; shade: number }[] = []
  private next: NextRoom | null = null
  private frame = 0
  private inside = false
  /** Lights asked about by `allows` that found no place. */
  private readonly asked = emptyRoom()

  constructor(private readonly host: LightRoomHost) {
    this.group.name = 'Dark stand-in lights'
    this.group.layers.enableAll()
  }

  /** Another scene: its own lights decide the room, with places to spare. `expected`: what may come later in it. */
  reset(expected: Room = emptyRoom()): void {
    this.room = spareRoom(expected, this.host.budget())
    this.next = null
    this.shown.clear()
    this.waiting = 0
  }

  /**
   * Whether a light the engine itself wants to use has a place now (cascades in the sun's stead, the shade's
   * fill). If not, a room with one is made ready and the look stays as it is until then.
   */
  allows(light: Light): boolean {
    const kind = lightKind(light)
    if (!this.live || !kind || this.room[kind] > 0) return true
    if (this.next?.ready && this.next.room[kind] > 0) {
      this.room = this.next.room
      this.next = null
      return true
    }
    this.asked[kind] = 1
    return false
  }
  /** The game plays: nothing may wait. Otherwise (loading, still pictures) every light gets its place at once. */
  live = false

  /** Just before the scene is drawn, once the frame's lights are final. */
  begin(lights: readonly Light[], camera: Camera): void {
    if (this.inside) this.end()
    this.inside = true
    this.frame++
    const need = this.need
    for (const kind of LIGHT_KINDS) {
      need[kind] = 0
      this.byKind.get(kind)!.length = 0
    }
    for (let i = 0; i < lights.length; i++) {
      const light = lights[i]!
      if (!light.visible || !light.layers.test(camera.layers)) continue
      const kind = lightKind(light)
      if (!kind) continue
      need[kind]++
      this.byKind.get(kind)!.push(light)
    }
    this.waiting = 0
    if (!fits(need, this.room)) {
      if (!this.live) this.room = joined(this.room, need)
      else if (this.next?.ready && fits(need, this.next.room)) {
        this.room = this.next.room
        this.next = null
      } else {
        this.want(grown(this.room, joined(need, this.asked)), true)
        this.withhold()
      }
    }
    const showing = this.showing
    showing.clear()
    for (const kind of LIGHT_KINDS) for (const light of this.byKind.get(kind)!) showing.add(light)
    this.showing = this.shown
    this.shown = showing
    this.placeStandIns()
  }

  /** Lights without a place step back for this frame: those that were not there a frame ago first. */
  private withhold(): void {
    for (const kind of LIGHT_KINDS) {
      const list = this.byKind.get(kind)!
      const over = list.length - this.room[kind]
      if (over <= 0) continue
      // Those that shone before keep their place (a stable order within each).
      const out = [...list.filter((l) => this.shown.has(l)), ...list.filter((l) => !this.shown.has(l))].slice(-over)
      for (const light of out as AnyLight[]) {
        list.splice(list.indexOf(light), 1)
        this.waiting++
        this.changed.push({ light, mask: light.layers.mask, cast: light.castShadow, shade: light.shadow?.intensity ?? 0 })
        const plain = PLAIN[kind]
        const shadowed = SHADOWED[kind]
        if (plain && this.byKind.get(plain)!.length < this.room[plain]) {
          light.castShadow = false
          this.byKind.get(plain)!.push(light)
        } else if (shadowed && (this.shown.has(light) || kind === 'dir') && light.shadow && this.byKind.get(shadowed)!.length < this.room[shadowed]) {
          // It cast a shadow a frame ago: it does until the shader without one is there, unseen.
          light.castShadow = true
          light.shadow.intensity = 0
          this.byKind.get(shadowed)!.push(light)
        } else light.layers.mask = 0
      }
    }
  }

  private placeStandIns(): void {
    const children = this.group.children
    children.length = 0
    for (const kind of LIGHT_KINDS) {
      const lit = this.byKind.get(kind)!
      const missing = this.room[kind] - lit.length
      if (missing <= 0) continue
      let pads = this.pads.get(kind)
      if (!pads) this.pads.set(kind, (pads = []))
      while (pads.length < missing) pads.push(darkLight(kind))
      for (let i = 0; i < missing; i++) children.push(pads[i]!)
    }
    if (!children.length) return
    // Beside the scene's own, for this frame only (no events: nobody is to know).
    this.group.parent = this.host.scene
    this.host.scene.children.push(this.group)
  }

  /** Right after: everything is as it was. */
  end(): void {
    if (!this.inside) return
    this.inside = false
    if (this.group.parent) {
      const children = this.host.scene.children
      const at = children.lastIndexOf(this.group)
      if (at >= 0) children.splice(at, 1)
      this.group.parent = null
    }
    for (const c of this.changed) {
      c.light.layers.mask = c.mask
      c.light.castShadow = c.cast
      if (c.light.shadow) c.light.shadow.intensity = c.shade
    }
    this.changed.length = 0
  }

  private want(room: Room, urgent: boolean): void {
    if (this.next && fits(room, this.next.room)) {
      this.next.urgent ||= urgent
      return
    }
    // Lights already waited for keep their places in it.
    this.next = { room: this.next?.urgent ? joined(this.next.room, room) : room, look: [], queue: [], asked: new Set(), ready: false, lookedAt: -Infinity, signature: NaN, urgent }
  }

  /** After a frame of the game: a little work on the next room. Between `begin` and `end`, the renderer set up as for drawing. */
  advance(camera: Camera): void {
    if (LIGHT_KINDS.some((k) => this.asked[k] > 0)) {
      this.want(grown(this.room, joined(this.need, this.asked)), true)
      for (const kind of LIGHT_KINDS) this.asked[kind] = 0
    }
    if (!this.next) {
      const spare = spareRoom(this.room, this.host.budget(), this.need)
      if (fits(spare, this.room)) return
      this.want(spare, false)
    }
    const next = this.next!
    const { gate } = this.host
    if (!next.look.length && !next.queue.length && this.frame - next.lookedAt > LOOK_AGAIN && next.signature !== this.host.signature()) {
      next.lookedAt = this.frame
      next.signature = this.host.signature()
      next.look = this.host.objects()
    } else if (next.ready && !next.look.length) return
    const end = performance.now() + (next.urgent ? URGENT_MS : CALM_MS)
    const most = next.urgent ? URGENT_AT_ONCE : CALM_AT_ONCE
    while (next.look.length && performance.now() < end) this.look(next, next.look.splice(-32))
    let making = gate.settle(next.urgent ? URGENT_MS / 2 : CALM_MS / 2)
    // Something on its way to the screen waits for its own shader: what may be needed later waits for that.
    if (!next.urgent && gate.held) return
    if (next.queue.length) {
      const stage = this.stage(next.room)
      gate.ahead = true
      try {
        while (next.queue.length && making < most && performance.now() < end) {
          this.host.compile(next.queue.splice(-1), camera, stage)
          making = gate.pending
        }
      } finally {
        gate.ahead = false
      }
    } else if (making === 0 && !next.look.length) next.ready = true
  }

  /** Lit things whose shaders the next room needs, once per kind of material and shape. */
  private look(next: NextRoom, objects: readonly Object3D[]): void {
    for (const object of objects) {
      const list = (object as Mesh).material as Material | Material[]
      let fresh = false
      for (const material of Array.isArray(list) ? list : [list]) {
        if (!material || !takesLight(material) || material.userData.loading === true) continue
        // (Three marks see-through two-sided materials changed on every draw.)
        const key = `${material.id}:${material.transparent && material.side === DoubleSide ? '' : material.version}:${shapeKey(object)}`
        if (next.asked.has(key)) continue
        next.asked.add(key)
        fresh = true
      }
      if (!fresh) continue
      next.queue.push(object)
      next.ready = false
    }
  }

  private readonly stages = new Scene()
  private readonly stageLights: Light[] = []

  /** A scene for asking only: this one's fog and surroundings, and the lights of the next room. */
  private stage(room: Room): Scene {
    const { scene } = this.host
    const stage = this.stages
    stage.fog = scene.fog
    stage.environment = scene.environment
    stage.environmentRotation = scene.environmentRotation
    const lights = this.stageLights
    lights.length = 0
    for (const kind of LIGHT_KINDS) {
      let pads = this.pads.get(kind)
      if (!pads) this.pads.set(kind, (pads = []))
      while (pads.length < room[kind]) pads.push(darkLight(kind))
      for (let i = 0; i < room[kind]; i++) lights.push(pads[i]!)
    }
    stage.children = lights
    return stage
  }

  dispose(): void {
    this.end()
    for (const pads of this.pads.values()) for (const light of pads) (light as Light & { dispose(): void }).dispose()
    this.pads.clear()
    this.next = null
  }
}

function joined(a: Room, b: Room): Room {
  const out = emptyRoom()
  for (const kind of LIGHT_KINDS) out[kind] = Math.max(a[kind], b[kind])
  return out
}
