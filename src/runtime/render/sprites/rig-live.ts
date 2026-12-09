/**
 * Layered characters drawn live, one frame per object, in a running game.
 *
 * Characters normally show frames of a sheet composed once and shared by
 * every object that uses them. Characters that move by themselves (chains
 * that follow or hang, legs that step) need to react to how each object
 * really moves and to the ground under it, so in a game they compose their
 * own frame: the animation's pose at the step shown, plus the self-motion
 * (shared/rig/motion.ts), composed at the art's resolution with the same
 * composer (whole-pixel joints and RotSprite turning for pixel art, bending
 * meshes for painted art) into a small texture of their own. A frame is
 * only composed again when the pose changed, and turned parts are cached by
 * the composer, so a still creature costs nothing and a moving one a
 * fraction of a millisecond.
 *
 * The sheet still drives everything else: animation names, timing, events,
 * colliders. This only replaces the pixels the sprite shows.
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, Matrix4, NearestFilter, NoColorSpace, RGBAFormat, SRGBColorSpace, Vector3, type Object3D, type Texture } from 'three'
import type { PlacedPart } from '@shared/rig/compose'
import type { Pose } from '@shared/rig/evaluate'
import { rigOrigin, type Vec2 } from '@shared/rig/format'
import { RigMotion } from '@shared/rig/motion'
import { SpriteAsset, type SpriteSheetData } from './assets'
import { frameUv, PIXEL_INSET, SMOOTH_INSET } from './math'
import { dilateAlpha } from './textures'

/** World height (y) of the ground under a point, or null when there is none within `maxDistance` (world units). */
export type GroundProbe = (x: number, y: number, maxDistance: number) => number | null

const _m = new Matrix4()
const _inv = new Matrix4()
const _v = new Vector3()

export class LiveRig {
  /** The sheet data the sprite draws while live (its own texture). */
  readonly asset: SpriteAsset
  readonly motion = new RigMotion()
  /** Where each part is in the frame shown (chain segments "tail#3" included). */
  placements: Record<string, PlacedPart> | null = null
  private readonly color: DataTexture
  private readonly normal: DataTexture | null
  private readonly width: number
  private readonly height: number
  private readonly smooth: boolean
  private previous: Matrix4 | null = null
  private previousFlip = false
  private shownKey = ''

  constructor(readonly base: SpriteSheetData) {
    const rig = base.rig!
    this.width = rig.composed.frameWidth
    this.height = rig.composed.frameHeight
    this.smooth = rig.composed.smooth
    this.color = texture(this.width, this.height, this.smooth, false)
    this.normal = base.normalTexture ? texture(this.width, this.height, this.smooth, true) : null
    const uv = frameUv({ x: 0, y: 0, width: this.width, height: this.height }, this.width, this.height, this.smooth ? SMOOTH_INSET : PIXEL_INSET)
    const data: SpriteSheetData = {
      ...base,
      texture: this.color,
      normalTexture: this.normal,
      uvs: base.uvs.map(() => uv),
      frames: base.frames.map((f) => ({ ...f, x: 0, y: 0 })),
      imageWidth: this.width,
      imageHeight: this.height,
    }
    this.asset = new SpriteAsset(base.imagePath)
    this.asset.setData(data, 'ready', null)
  }

  /**
   * Composes the frame for this moment: `clip` at `step` ('' for the rest
   * pose), with the object at `object`'s world transform. Returns true when
   * the pixels changed.
   */
  update(clip: string, step: number, object: Object3D | null, flipX: boolean, dt: number, ground: GroundProbe | null): boolean {
    const info = this.base.rig!
    const { rig, poses } = info.clipPoses(clip)
    const source = poses[Math.max(0, Math.min(poses.length - 1, step))] ?? poses[0]
    if (!source) return false
    const composer = info.composer
    const ctx = composer.motionContext(rig, info.overrides)
    const pose = clonePose(source)
    // Frame pixels <-> the object's world space.
    const origin = rigOrigin(rig)
    const ppu = rig.pixelsPerUnit || 1
    const sx = flipX ? -1 : 1
    let carry: ((x: number, y: number) => Vec2) | null = null
    let velocity: Vec2 = [0, 0]
    let probe: ((x: number, y: number, depth: number) => number | null) | null = null
    if (object) {
      object.updateWorldMatrix(true, false)
      const now = object.matrixWorld
      if (this.previous && this.previousFlip === flipX) {
        _inv.copy(now).invert()
        _m.multiplyMatrices(_inv, this.previous)
        const m = _m.elements
        carry = (x, y) => {
          const lx = ((x - origin[0]) / ppu) * sx
          const ly = (origin[1] - y) / ppu
          const nx = m[0]! * lx + m[4]! * ly + m[12]!
          const ny = m[1]! * lx + m[5]! * ly + m[13]!
          return [origin[0] + nx * ppu * sx, origin[1] - ny * ppu]
        }
        const [ox, oy] = carry(origin[0], origin[1])
        const jump = Math.hypot(ox - origin[0], oy - origin[1])
        if (jump > Math.max(this.width, this.height)) {
          // Teleported: start over where it is now.
          this.motion.reset()
          carry = null
        } else if (dt > 0) velocity = [(origin[0] - ox) / dt, (origin[1] - oy) / dt]
      } else if (this.previous) this.motion.reset()
      this.previous = (this.previous ?? new Matrix4()).copy(now)
      this.previousFlip = flipX
      if (ground) {
        const world = now
        const inverse = _inv.copy(now).invert().clone()
        const scale = Math.abs(_v.setFromMatrixColumn(world, 1).length()) || 1
        probe = (x, y, depth) => {
          _v.set(((x - origin[0]) / ppu) * sx, (origin[1] - (y - depth)) / ppu, 0).applyMatrix4(world)
          const hit = ground(_v.x, _v.y, ((2 * depth) / ppu) * scale)
          if (hit === null) return null
          _v.y = hit
          _v.applyMatrix4(inverse)
          return origin[1] - _v.y * ppu
        }
      }
    }
    this.motion.step(ctx, pose, { dt, carry, velocity, ground: probe })
    const key = `${clip}|${step}|${poseKey(pose)}`
    if (key === this.shownKey) return false
    this.shownKey = key
    const frame = composer.compose(rig, pose, { overrides: info.overrides, normals: !!this.normal, quickNormals: true })
    this.placements = frame.parts
    upload(this.color, frame.color.data, this.width, this.height, this.smooth)
    if (this.normal && frame.normal) upload(this.normal, frame.normal.data, this.width, this.height, false)
    return true
  }

  dispose(): void {
    this.asset.dispose()
  }
}

function texture(width: number, height: number, smooth: boolean, normal: boolean): DataTexture {
  const t = new DataTexture(new Uint8Array(width * height * 4), width, height, RGBAFormat)
  t.colorSpace = normal ? NoColorSpace : SRGBColorSpace
  if (smooth) {
    t.magFilter = LinearFilter
    t.minFilter = LinearMipmapLinearFilter
    t.generateMipmaps = true
  } else {
    t.magFilter = NearestFilter
    t.minFilter = NearestFilter
    t.generateMipmaps = false
  }
  t.needsUpdate = true
  return t
}

/** Copies frame pixels (rows top first) into a texture (rows bottom first). */
function upload(target: Texture, pixels: Uint8ClampedArray, width: number, height: number, dilate: boolean): void {
  const data = (target as DataTexture).image.data as Uint8Array
  let src = pixels
  if (dilate) {
    src = new Uint8ClampedArray(pixels)
    dilateAlpha(src, width, height)
  }
  const row = width * 4
  for (let y = 0; y < height; y++) data.set(src.subarray(y * row, (y + 1) * row), (height - 1 - y) * row)
  target.needsUpdate = true
}

function clonePose(pose: Pose): Pose {
  const out: Pose = {}
  for (const [name, state] of Object.entries(pose)) out[name] = { ...state, reach: state.reach ? [state.reach[0], state.reach[1]] : null }
  return out
}

/** What the self-motion changes in a pose, as text (same text: same pixels). */
function poseKey(pose: Pose): string {
  let key = ''
  for (const [name, s] of Object.entries(pose)) {
    key += `${name}:${s.rot},${s.x},${s.y}`
    if (s.reach) key += `,${s.reach[0]},${s.reach[1]}`
    if (s.breath) key += `,${Math.round(s.breath * 50)}`
    key += ';'
  }
  return key
}
