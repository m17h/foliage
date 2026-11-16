/**
 * Meshes that belong in a splat: light taken from the splat's own colours
 * and soft shadows where they stand.
 *
 * - "Lit by the splat": each splat with `lightObjects` (default on) brings a
 *   light probe volume (three's `isLightProbeGrid`: spherical-harmonic light
 *   per pixel, trilinear between probes) over its space, from the floor to
 *   the top. The probes were made from the splat's colours when its collision
 *   was built (shared/splat/collision/probes.ts); here they are turned into
 *   the scene's linear light the way the splat itself is drawn (core's
 *   inverse tone curve and reference exposure, render/splats/tonemap.ts) and
 *   tinted by the same mood ratio, so a mesh in a warm lamp-lit room is warm,
 *   in a dim room dim, at night darker; a floor keeps it readable. Every
 *   object inside gets the light where it stands, updated as it moves, at
 *   no per-object cost. While the player (else the camera) is inside such a
 *   splat, the scene's own lights (sun, fill, sky) are turned down to
 *   `sceneLight`, since the capture's light replaces them there.
 * - Soft shadows on the splat's ground (one instanced draw, faint, no hard
 *   edges): a contact shadow under each foot (bones named foot/ankle, else
 *   the body), a wider faint one under the body, and, when the splat's light
 *   comes mostly from one side, a long soft one stretched away from it. They
 *   fade as the thing rises.
 *
 * One `SplatLighting` per scene root; `update` once per frame.
 */
import {
  Box3,
  Data3DTexture,
  DataTexture,
  DataUtils,
  DynamicDrawUsage,
  Group,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedMesh,
  Light,
  LinearFilter,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  RGBAFormat,
  ShaderMaterial,
  Vector3,
  type Bone,
  type Object3D,
} from 'three'
import { dominantLight, probeAt } from '@shared/splat/collision/probes'
import { inverseToneMap, TONE_CURVES } from '../render/splats/tonemap'
import { splatWorldsOf, type SplatWorld } from './world'

/** What the splat renderer used this frame (render/splats/frame.ts `SplatFrame`): how splat colours become light. */
export interface SplatLookFrame {
  /** Index into TONE_CURVES, or -1 when nothing is tone mapped. */
  toneRow: number
  /** The mood's light relative to a clear day (rgb). */
  mood: readonly number[] | [number, number, number]
}

/** The renderer's reference exposure: a splat that follows the mood shows as captured under it (render/splats/system.ts). */
const REFERENCE_EXPOSURE = 1.12
let lookFrame: SplatLookFrame = { toneRow: 0, mood: [1, 1, 1] }
let lookVersion = 0

/** Called where splats are prepared each frame (game.ts, the editor's splats), so meshes take the same light. */
export function noteSplatFrame(frame: SplatLookFrame): void {
  const m = frame.mood
  const o = lookFrame.mood
  if (frame.toneRow !== lookFrame.toneRow || Math.abs(m[0]! - o[0]!) + Math.abs(m[1]! - o[1]!) + Math.abs(m[2]! - o[2]!) > 0.01) {
    lookFrame = { toneRow: frame.toneRow, mood: [m[0]!, m[1]!, m[2]!] }
    lookVersion++
  }
}

/** Scene-linear light of a display-linear splat brightness (as the splat renderer turns its colours into light). */
function splatLinear(y: number): number {
  if (lookFrame.toneRow < 0) return y
  const curve = TONE_CURVES[lookFrame.toneRow] ?? 'neutral'
  return inverseToneMap(curve, Math.min(0.999, y)) / REFERENCE_EXPOSURE
}

/** Light below this (luminance of the average light) is raised to it: a player in a dim room still reads. */
export const MIN_SPLAT_LIGHT = 0.045

const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/**
 * One splat's light as a probe volume three's renderer reads (`isLightProbeGrid`):
 * 7 RGBA sub-volumes of the 9 RGB coefficients stacked along Z, one padding
 * slice at each end of each (LightProbeGridWebGL's layout).
 */
class SplatProbeVolume extends Light {
  readonly isLightProbeGrid = true
  texture: Data3DTexture | null = null
  readonly boundingBox = new Box3()
  readonly resolution = new Vector3()
  priority = 0
  /** World matrix, data and look the texture was made for. */
  madeFor = { matrix: new Matrix4(), data: null as unknown, look: -1, gain: -1 }

  constructor() {
    super(0xffffff, 0)
    this.name = 'Splat light'
  }

  override dispose(): void {
    this.texture?.dispose()
    this.texture = null
    super.dispose()
  }
}

const _m = new Matrix4()
const _inv = new Matrix4()
const _p = new Vector3()
const _q = new Quaternion()
const _v = new Vector3()
const _up = new Vector3(0, 1, 0)
const sh = new Float32Array(27)

/** (Re)makes a volume's texture for a splat world in its current place and the current look. */
function fillVolume(volume: SplatProbeVolume, world: SplatWorld, gain: number): boolean {
  const probes = world.data?.probes
  const file = world.data?.file
  if (!probes || !file?.bounds) return false
  const toWorld = world.toWorld(_m)
  _inv.copy(toWorld).invert()
  // The stored frame's probe box (floor to top), as a world-aligned box.
  const floorH = file.floor?.height ?? file.bounds.min[1]
  const up = file.floor?.up ?? [0, 1, 0]
  const top = Math.max(2, file.floor?.top ?? file.bounds.max[1] - floorH)
  const box = new Box3()
  const [a, b] = [file.bounds.min, file.bounds.max]
  for (let i = 0; i < 8; i++) {
    _p.set(i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2])
    // Clamp heights to the floor .. top band (along up, which is near the frame's Y once built).
    const h = _p.x * up[0] + _p.y * up[1] + _p.z * up[2]
    const clamped = Math.min(floorH + top + 0.5, Math.max(floorH - 0.5, h))
    _p.addScaledVector(_v.set(up[0], up[1], up[2]), clamped - h)
    box.expandByPoint(_p.applyMatrix4(toWorld))
  }
  const size = box.getSize(new Vector3())
  const cell = Math.max(0.75, Math.max(size.x, size.z) / 20)
  const nx = Math.max(2, Math.min(32, Math.round(size.x / cell) + 1))
  const ny = Math.max(2, Math.min(8, Math.round(size.y / 1.2) + 1))
  const nz = Math.max(2, Math.min(32, Math.round(size.z / cell) + 1))
  // Bounds hold one cell per probe (probes at the cell centres).
  volume.resolution.set(nx, ny, nz)
  volume.boundingBox.copy(box)
  const scale = toWorld.getMaxScaleOnAxis() || 1
  const rot = new Matrix4().extractRotation(toWorld)
  const rotated = Math.abs(rot.elements[0]! - 1) > 1e-3 || Math.abs(rot.elements[5]! - 1) > 1e-3 || Math.abs(rot.elements[10]! - 1) > 1e-3
  const slices = nz + 2
  const data = new Uint16Array(nx * ny * 7 * slices * 4)
  const mood = lookFrame.mood
  const coeff = new Float32Array(28)
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    _p.set(box.min.x + ((i + 0.5) / nx) * size.x, box.min.y + ((j + 0.5) / ny) * size.y, box.min.z + ((k + 0.5) / nz) * size.z).applyMatrix4(_inv)
    probeAt(probes, _p.x, _p.y, _p.z, sh)
    void scale
    if (rotated) {
      // The first band turns with the splat; the second is dropped (small, and not worth rotating).
      for (let c = 0; c < 3; c++) {
        _v.set(sh[3 * 3 + c]!, sh[1 * 3 + c]!, sh[2 * 3 + c]!).applyMatrix4(rot)
        sh[3 * 3 + c] = _v.x
        sh[1 * 3 + c] = _v.y
        sh[2 * 3 + c] = _v.z
        for (let q = 4; q < 9; q++) sh[q * 3 + c] = 0
      }
    }
    // Display light -> scene light, like the splat; then the mood; then a readable floor.
    const y = lum(sh[0]!, sh[1]!, sh[2]!) * 0.282095
    const kk = y > 1e-5 ? splatLinear(y) / y : 1
    for (let q = 0; q < 27; q++) coeff[q] = sh[q]! * kk * mood[q % 3]! * gain
    const l0 = lum(coeff[0]!, coeff[1]!, coeff[2]!) * 0.282095
    if (l0 < MIN_SPLAT_LIGHT) {
      const add = (MIN_SPLAT_LIGHT - l0) / 0.282095
      for (let c = 0; c < 3; c++) coeff[c]! += add
    }
    coeff[27] = 0
    for (let t = 0; t < 7; t++) {
      const z = t * slices + 1 + k
      const at = (i + nx * (j + ny * z)) * 4
      for (let c = 0; c < 4; c++) data[at + c] = DataUtils.toHalfFloat(coeff[t * 4 + c]!)
    }
  }
  // Padding slices: copies of the first and last data slice of each sub-volume.
  const plane = nx * ny * 4
  for (let t = 0; t < 7; t++) {
    data.copyWithin(t * slices * plane, (t * slices + 1) * plane, (t * slices + 2) * plane)
    data.copyWithin((t * slices + nz + 1) * plane, (t * slices + nz) * plane, (t * slices + nz + 1) * plane)
  }
  const tex = volume.texture
  if (tex && tex.image.width === nx && tex.image.height === ny && tex.image.depth === 7 * slices) {
    ;(tex.image.data as Uint16Array).set(data)
    tex.needsUpdate = true
  } else {
    tex?.dispose()
    const t = new Data3DTexture(data, nx, ny, 7 * slices)
    t.format = RGBAFormat
    t.type = HalfFloatType
    t.minFilter = t.magFilter = LinearFilter
    t.unpackAlignment = 1
    t.needsUpdate = true
    volume.texture = t
  }
  return true
}

// ------------------------------------------------------------------- shadows

function blobTexture(): DataTexture {
  const n = 64
  const data = new Uint8Array(n * n * 4)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = ((x + 0.5) / n) * 2 - 1, dy = ((y + 0.5) / n) * 2 - 1
    const r = Math.min(1, Math.sqrt(dx * dx + dy * dy))
    // A Gaussian-like falloff that reaches zero at the edge: soft, no rim.
    const a = Math.exp(-4.5 * r * r) * (1 - r * r)
    const i = (y * n + x) * 4
    data[i] = data[i + 1] = data[i + 2] = data[i + 3] = Math.round(a * 255)
  }
  const t = new DataTexture(data, n, n, RGBAFormat)
  t.minFilter = t.magFilter = LinearFilter
  t.needsUpdate = true
  return t
}

const BLOB_VERTEX = /* glsl */ `
attribute float aStrength;
varying vec2 vUv;
varying float vStrength;
#include <common>
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vStrength = aStrength;
  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`
const BLOB_FRAGMENT = /* glsl */ `
uniform sampler2D map;
varying vec2 vUv;
varying float vStrength;
#include <common>
#include <fog_pars_fragment>
void main() {
  float a = texture2D(map, vUv).a * vStrength;
  if (a < 0.003) discard;
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
  #include <fog_fragment>
}`

const MAX_BLOBS = 128

export interface ShadowCaster {
  object: Object3D
  /** Radius of its footprint (m). */
  radius: number
}

interface Feet {
  bones: Bone[]
}
const feetOf = new WeakMap<Object3D, Feet>()

/** Foot bones of a character (left and right), found once. */
function feet(object: Object3D): Bone[] {
  let f = feetOf.get(object)
  if (!f) {
    const all: Bone[] = []
    object.traverse((o) => {
      const b = o as Bone
      if (b.isBone && /(foot|ankle)/i.test(b.name) && !/(toe|end|ik|pole|target)/i.test(b.name)) all.push(b)
    })
    // One per side: the highest in the hierarchy of each name family.
    const left = all.find((b) => /(^|[_.\s-])l($|[_.\s-])|left/i.test(b.name))
    const right = all.find((b) => /(^|[_.\s-])r($|[_.\s-])|right/i.test(b.name))
    f = { bones: left && right ? [left, right] : all.slice(0, 2) }
    feetOf.set(object, f)
  }
  return f.bones
}

export class SplatLighting {
  readonly root = new Group()
  private readonly volumes = new Map<SplatWorld, SplatProbeVolume>()
  private readonly blobs: InstancedMesh
  private readonly strength: InstancedBufferAttribute
  private weight = 0
  /** How much of the scene's own light (sun, sky, fill) stays while the focus is inside a splat that lights objects (0..1). */
  sceneLight = 0.15
  /** The splat's light on meshes relative to its surfaces' own brightness. */
  gain = 1.5
  /** Soft shadows on (editor and Play). */
  contactShadows = true

  constructor() {
    this.root.name = 'Splat lighting'
    const material = new ShaderMaterial({
      uniforms: { map: { value: blobTexture() }, fogColor: { value: null }, fogNear: { value: 1 }, fogFar: { value: 2000 }, fogDensity: { value: 0 } },
      vertexShader: BLOB_VERTEX,
      fragmentShader: BLOB_FRAGMENT,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
    const plane = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2)
    this.blobs = new InstancedMesh(plane, material, MAX_BLOBS)
    this.blobs.instanceMatrix.setUsage(DynamicDrawUsage)
    this.strength = new InstancedBufferAttribute(new Float32Array(MAX_BLOBS), 1)
    this.strength.setUsage(DynamicDrawUsage)
    plane.setAttribute('aStrength', this.strength)
    this.blobs.count = 0
    this.blobs.frustumCulled = false
    this.blobs.renderOrder = 2
    this.blobs.raycast = () => {}
    this.blobs.name = 'Splat shadows'
    this.root.add(this.blobs)
  }

  /** Probe volumes for the splats that light objects, remade when they move or the look changes. */
  private syncVolumes(worlds: readonly SplatWorld[]): void {
    const live = new Set<SplatWorld>()
    for (const w of worlds) {
      if (w.component.lightObjects === false || !w.data?.probes) continue
      live.add(w)
      let v = this.volumes.get(w)
      if (!v) {
        v = new SplatProbeVolume()
        this.volumes.set(w, v)
        this.root.add(v)
      }
      const m = w.toWorld(_m)
      if (v.madeFor.data !== w.data || v.madeFor.look !== lookVersion || v.madeFor.gain !== this.gain || !v.madeFor.matrix.equals(m)) {
        if (fillVolume(v, w, this.gain)) {
          v.madeFor.gain = this.gain
          v.madeFor.matrix.copy(m)
          v.madeFor.data = w.data
          v.madeFor.look = lookVersion
        }
      }
    }
    for (const [w, v] of this.volumes) {
      if (live.has(w)) continue
      this.root.remove(v)
      v.dispose()
      this.volumes.delete(w)
    }
  }

  /**
   * Once per frame: `focus` is where the player (else the camera) is,
   * `casters` what gets a soft shadow, `dt` seconds since the last frame
   * (0 for a still picture: no easing).
   */
  update(worlds: Iterable<SplatWorld>, focus: Vector3 | null, casters: readonly ShadowCaster[], dt: number): void {
    const list = [...worlds]
    this.syncVolumes(list)
    // Is the focus inside a splat that lights objects? Then its light replaces most of the scene's.
    let inside: SplatWorld | null = null
    if (focus) for (const w of list) if (this.volumes.has(w) && w.contains(focus, 0.5)) inside = w
    const target = inside ? 1 : 0
    const k = dt > 0 ? 1 - Math.exp(-dt * 6) : 1
    this.weight += (target - this.weight) * k
    if (Math.abs(this.weight - target) < 0.002) this.weight = target
    // Only under a roof does the capture's light replace the sky's: open to the sky, the sun stays.
    if (inside && focus) this.openness += ((this.opennessAt(inside, focus)) - this.openness) * (dt > 0 ? k : 1)
    this.factor = 1 - this.weight * (1 - this.sceneLight) * (1 - this.openness)
    this.dimScene(this.factor)
    this.hookScene()
    // The dominant light at the focus (for long shadows).
    let dom = { direction: [0, 1, 0] as [number, number, number], directional: 0 }
    if (inside && focus && inside.lightAt(focus, sh)) dom = dominantLight(sh)
    let n = 0
    if (this.contactShadows) {
      const away = _v.set(-dom.direction[0], 0, -dom.direction[2])
      const horizontal = away.length()
      if (horizontal > 1e-4) away.divideScalar(horizontal)
      const elevation = Math.atan2(Math.max(0.05, dom.direction[1]), horizontal)
      const longShadow = dom.directional > 0.2 && horizontal > 0.15
      const put = (at: Vector3, normal: Vector3, sx: number, sz: number, heading: Vector3 | null, offset: number, strength: number) => {
        if (n >= MAX_BLOBS || strength < 0.01) return
        _q.setFromUnitVectors(_up, normal)
        if (heading) {
          const yaw = Math.atan2(heading.x, heading.z)
          _q.multiply(new Quaternion().setFromAxisAngle(_up, yaw))
        }
        const pos = at.clone().addScaledVector(normal, 0.015)
        if (heading) pos.addScaledVector(heading, offset)
        _m.compose(pos, _q, new Vector3(sx, 1, sz))
        this.blobs.setMatrixAt(n, _m)
        this.strength.setX(n, strength)
        n++
      }
      for (const c of casters) {
        const base = c.object.getWorldPosition(new Vector3())
        const ground = this.groundUnder(list, base, 1.2)
        if (!ground) continue
        const lift = Math.max(0, base.y - ground.point.y)
        const fade = Math.max(0, 1 - lift / 1.5)
        if (fade <= 0) continue
        // A wide faint shade under the body.
        put(ground.point, ground.normal, c.radius * 1.25, c.radius * 1.25, null, 0, 0.5 * fade)
        // A small darker one under each foot, fading as the foot lifts.
        const bones = feet(c.object)
        for (const b of bones) {
          const f = b.getWorldPosition(new Vector3())
          // Under the middle of the foot: halfway to its toe bone when it has one.
          const toe = b.children.find((c) => (c as Bone).isBone) as Bone | undefined
          if (toe) f.lerp(toe.getWorldPosition(new Vector3()), 0.5)
          const g = this.groundUnder(list, f, 0.6)
          if (!g) continue
          const h = Math.max(0, f.y - g.point.y)
          const ff = Math.max(0, 1 - h / 0.35)
          put(g.point, g.normal, 0.17 + h * 0.2, 0.24 + h * 0.2, null, 0, 0.7 * ff * fade)
        }
        if (!bones.length) put(ground.point, ground.normal, c.radius * 0.8, c.radius * 0.8, null, 0, 0.3 * fade)
        // The long soft shadow away from the splat's light.
        if (longShadow) {
          const height = c.radius * 4.6
          const length = Math.min(3.5, height / Math.tan(Math.max(0.2, elevation)))
          put(ground.point, ground.normal, c.radius * 1.4, length * 0.5, away, length * 0.5, 0.3 * Math.min(1, dom.directional) * fade)
        }
      }
    }
    this.blobs.count = n
    if (n) {
      this.blobs.instanceMatrix.needsUpdate = true
      this.strength.needsUpdate = true
    }
  }

  private openness = 0
  private lastOpenAt = new Vector3(Infinity, 0, 0)
  private lastOpen = 0

  /** Share of the sky above `p` (rays up to 60° from up) that the splat leaves open. */
  private opennessAt(w: SplatWorld, p: Vector3): number {
    if (p.distanceToSquared(this.lastOpenAt) < 0.25) return this.lastOpen
    let open = 0, n = 0
    for (let ring = 0; ring < 3; ring++) {
      const tilt = ring * 0.5
      const count = ring === 0 ? 1 : 6
      for (let i = 0; i < count; i++) {
        const a = (i / count) * Math.PI * 2 + ring
        const dir = new Vector3(Math.sin(tilt) * Math.cos(a), Math.cos(tilt), Math.sin(tilt) * Math.sin(a))
        if (!w.raycast(p, dir, 40, 'camera')) open++
        n++
      }
    }
    this.lastOpenAt.copy(p)
    this.lastOpen = open / n
    return this.lastOpen
  }

  private groundUnder(list: readonly SplatWorld[], p: Vector3, reach: number): { point: Vector3; normal: Vector3 } | null {
    let ground: { point: Vector3; normal: Vector3 } | null = null
    for (const w of list) {
      if (!w.solid || !w.contains(p, 2)) continue
      const hit = w.raycast(new Vector3(p.x, p.y + 0.4, p.z), new Vector3(0, -1, 0), 0.4 + reach)
      if (hit && (!ground || hit.point.y > ground.point.y)) ground = hit
    }
    return ground
  }

  /**
   * Inside a splat its light replaces the sky's: the scene's other lights
   * and its environment light are scaled by `factor`, remembering what they
   * were (a mood change while inside is picked up as the new base).
   */
  /** The factor the scene's own lights are scaled by now. */
  private factor = 1
  private hooked: (Object3D & { onBeforeRender: (...a: unknown[]) => void }) | null = null
  private previousHook: ((...a: unknown[]) => void) | null = null

  /**
   * The scene's look sets some of its lights every frame after this runs, so the scaling is
   * applied again where three starts each render of the scene (after the look, before lights are read).
   */
  private hookScene(): void {
    let scene: Object3D | null = this.root
    while (scene?.parent) scene = scene.parent
    const sc = scene as (Object3D & { isScene?: boolean; onBeforeRender: (...a: unknown[]) => void }) | null
    if (!sc?.isScene || this.hooked === sc) return
    this.unhook()
    const previous = sc.onBeforeRender
    this.previousHook = previous
    this.hooked = sc
    sc.onBeforeRender = (...a: unknown[]) => {
      previous.apply(sc, a)
      if (this.root.parent) this.dimScene(this.factor)
    }
  }

  private unhook(): void {
    if (this.hooked && this.previousHook) this.hooked.onBeforeRender = this.previousHook
    this.hooked = null
    this.previousHook = null
  }

  private dimScene(factor: number): void {
    let scene: Object3D | null = this.root
    while (scene?.parent) scene = scene.parent
    if (!scene) return
    const apply = (o: { intensity: number; userData: Record<string, unknown> }, key: string) => {
      const u = o.userData
      const base = u[key] as number | undefined
      const last = u[key + 'F'] as number | undefined
      if (base === undefined || last === undefined || Math.abs(o.intensity - base * last) > 1e-4) u[key] = o.intensity
      o.intensity = (u[key] as number) * factor
      u[key + 'F'] = factor
    }
    scene.traverse((o) => {
      const light = o as Object3D & { isLight?: boolean; intensity: number; isLightProbeGrid?: boolean }
      if (!light.isLight || light.isLightProbeGrid) return
      if (factor >= 0.999 && light.userData.splatBase === undefined) return
      apply(light, 'splatBase')
    })
    const env = scene as Object3D & { environmentIntensity?: number; userData: Record<string, unknown> }
    if (typeof env.environmentIntensity === 'number' && (factor < 0.999 || env.userData.splatEnv !== undefined)) {
      const holder = { get intensity() { return env.environmentIntensity! }, set intensity(v: number) { env.environmentIntensity = v }, userData: env.userData }
      apply(holder, 'splatEnv')
    }
  }

  dispose(): void {
    this.dimScene(1)
    this.unhook()
    for (const v of this.volumes.values()) v.dispose()
    this.volumes.clear()
    this.blobs.geometry.dispose()
    const mat = this.blobs.material as ShaderMaterial
    ;(mat.uniforms.map!.value as DataTexture).dispose()
    mat.dispose()
    this.root.removeFromParent()
  }
}

interface PlayEntity {
  object3D: Object3D
  active: boolean
  tags: readonly string[]
  behaviors: readonly string[]
  model: unknown
  splatWorld?: SplatWorld | null
  body?: { kind?: string } | null
}

const byRoot = new WeakMap<Object3D, { lighting: SplatLighting; last: number }>()
const CHARACTERS = new Set(['ThirdPersonCharacter', 'FirstPersonCharacter', 'Enemy', 'Companion', 'Wanderer'])

/**
 * Play: once per frame (world.prepareTerrains) the light and soft shadows
 * of the scene's splats, around the player (else the camera).
 */
export function updatePlaySplatLighting(world: { root: Object3D; entities: Map<string, PlayEntity>; services: { physics: object } }, camera: Object3D, time: number): void {
  // Nothing to do (and nothing to walk through) in scenes without splats.
  if (!splatWorldsOf(world.services.physics).size && !byRoot.has(world.root)) return
  const worlds: SplatWorld[] = []
  let player: PlayEntity | null = null
  const casters: ShadowCaster[] = []
  for (const e of world.entities.values()) {
    if (!e.active) continue
    if (e.splatWorld) worlds.push(e.splatWorld)
    const character = e.behaviors.some((b) => CHARACTERS.has(b))
    if (!player && (e.tags.includes('player') || e.behaviors.includes('ThirdPersonCharacter') || e.behaviors.includes('FirstPersonCharacter'))) player = e
    if (e.model && (character || (e.body?.kind && e.body.kind !== 'static'))) casters.push({ object: e.object3D, radius: character ? 0.38 : 0.5 })
  }
  let state = byRoot.get(world.root)
  if (!worlds.length) {
    if (state) {
      state.lighting.dispose()
      byRoot.delete(world.root)
    }
    return
  }
  if (!state) {
    state = { lighting: new SplatLighting(), last: time }
    world.root.add(state.lighting.root)
    byRoot.set(world.root, state)
  }
  const dt = Math.max(0, Math.min(0.25, time - state.last))
  state.last = time
  const focus = (player ? player.object3D : camera).getWorldPosition(new Vector3())
  if (player) focus.y += 1
  state.lighting.update(worlds, focus, casters, dt)
}
