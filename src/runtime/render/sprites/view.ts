/**
 * The three.js object of one `sprite` component, shared by the game runtime
 * and the editor viewport so both draw sprites identically.
 *
 * A sprite is a Mesh (add `view.object` to the entity's object). Every
 * sprite shares one quad's positions, normals and indices; its own geometry
 * only holds its 4 texture coordinates (frame and flips) and 4 vertex colors
 * (tint and opacity). Sprites of the same sheet share one material. Changing
 * a frame rewrites 8 numbers; nothing is allocated per frame.
 *
 * The mesh's transform under the entity holds the quad's size (scale) and
 * pivot offset (position). Billboards set the mesh's world matrix directly in
 * `faceCamera`, which must run after the scene's world matrices were updated
 * and before rendering.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Mesh,
  Quaternion,
  Uint16BufferAttribute,
  Vector3,
  type Camera,
  type Material,
} from 'three'
import { SpriteComponentSchema, type SpriteBillboard, type SpriteComponent } from '@shared/scene'
import type { SpriteAsset, SpriteAssets, SpriteSheetData } from './assets'
import { quadLayout, SpriteAnimator, writeQuadUvs, type QuadLayout } from './math'

// Shared quad: 1 x 1, centered, facing +Z. Vertex order: top-left, top-right, bottom-left, bottom-right.
const QUAD_POSITIONS = new Float32BufferAttribute([-0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, -0.5, 0], 3)
const QUAD_NORMALS = new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3)
const QUAD_INDEX = new Uint16BufferAttribute([0, 2, 1, 2, 3, 1], 1)
const FULL_UVS = [0, 1, 1, 1, 0, 0, 1, 0]

/** A geometry using the shared quad with its own uv and color attributes. */
function createSpriteGeometry(): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setIndex(QUAD_INDEX)
  geometry.setAttribute('position', QUAD_POSITIONS)
  geometry.setAttribute('normal', QUAD_NORMALS)
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(FULL_UVS), 2).setUsage(DynamicDrawUsage))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(16).fill(1), 4).setUsage(DynamicDrawUsage))
  geometry.boundingBox = null
  geometry.computeBoundingSphere()
  geometry.computeBoundingBox()
  return geometry
}

/** Disposes a sprite geometry without freeing the GPU buffers of the shared quad. */
function disposeSpriteGeometry(geometry: BufferGeometry): void {
  geometry.setIndex(null)
  geometry.deleteAttribute('position')
  geometry.deleteAttribute('normal')
  geometry.dispose()
}

export interface PlayOptions {
  /** Start over even when this animation is already playing. Default false. */
  restart?: boolean
  /** Overrides the animation's own loop setting. */
  loop?: boolean
  /** Called once when a one-shot animation reaches its last frame (not when interrupted). */
  onFinish?: () => void
}

const DEFAULT_COMPONENT: SpriteComponent = SpriteComponentSchema.parse({})

const _color = new Color()
const _pos = new Vector3()
const _quat = new Quaternion()
const _scale = new Vector3()
const _offset = new Vector3()
const _dir = new Vector3()
const UP_YAW = new Vector3(0, 1, 0)

export interface SpriteViewOptions {
  /** Something visible changed (an asset loaded); the editor redraws. */
  onChange?(view: SpriteView): void
  /** A one-shot animation finished; the runtime calls `onFinish` callbacks through this to report their errors. */
  runCallback?(fn: () => void): void
  /** Something is wrong with how the sprite uses its sheet (unknown animation or frame). Reported once per message. */
  onProblem?(view: SpriteView, message: string): void
}

export class SpriteView {
  readonly object: Mesh<BufferGeometry, Material>
  readonly animator = new SpriteAnimator()
  /** Current component values (a copy; `apply` replaces it). */
  readonly component: SpriteComponent = { ...DEFAULT_COMPONENT }
  /** Size and pivot placement of the quad shown (before the entity's scale). */
  readonly layout: QuadLayout = { width: 1, height: 1, centerX: 0, centerY: 0 }
  private asset: SpriteAsset | null = null
  private unsubscribe: (() => void) | null = null
  /** Frame shown when no animation is active. */
  private staticFrame = 0
  /** Index shown last (-1 = none yet), to skip rewriting UVs. */
  private shownFrame = -1
  private shownFlipX = false
  private shownFlipY = false
  private shownVersion = -1
  /** Animation requested before the sheet was loaded. */
  private pending: { name: string; loop: boolean | null; onFinish: (() => void) | null } | null = null
  private onFinish: (() => void) | null = null
  private readonly reported = new Set<string>()
  private disposed = false

  constructor(
    private readonly assets: SpriteAssets,
    private readonly options: SpriteViewOptions = {},
  ) {
    this.object = new Mesh(createSpriteGeometry(), assets.placeholder('empty'))
    this.object.name = 'Sprite'
    this.object.visible = false
  }

  /** The loaded sheet, or null (no image, still loading, or failed). */
  get sheet(): SpriteSheetData | null {
    return this.asset?.data ?? null
  }

  /** `loading`, `ready`, `empty` (no image) or `error` (see `error`). */
  get state(): SpriteAsset['state'] {
    return this.asset?.state ?? 'empty'
  }

  get error(): string | null {
    return this.asset?.error ?? null
  }

  /** Index of the frame shown, or -1 while nothing is shown. */
  get frameIndex(): number {
    return this.shownFrame
  }

  /**
   * Applies a whole component (on creation, or when the editor's document
   * changed). Starts `animation` from its first frame when `autoplay` is on
   * and the animation or image changed.
   */
  apply(component: SpriteComponent): void {
    const previous = this.component
    const first = this.asset === null
    const imageChanged = first || previous.image !== component.image
    const animationChanged = previous.animation !== component.animation || previous.autoplay !== component.autoplay
    Object.assign(this.component, component)
    if (imageChanged) this.setImage(component.image)
    if (first || imageChanged || animationChanged || previous.frame !== component.frame) {
      this.animator.clip = null
      this.animator.playing = false
      this.animator.finished = false
      this.pending = null
      this.onFinish = null
      this.staticFrame = this.resolveFrame(component.frame)
      if (component.animation && component.autoplay) this.play(component.animation, { restart: true })
    }
    this.animator.speed = component.speed
    this.refresh()
  }

  /** Switches to another image or sprite sheet (project-relative path). Keeps the animation name if the new sheet has it. */
  setImage(path: string): void {
    this.component.image = path
    const asset = this.assets.get(path)
    if (asset === this.asset) return
    this.unsubscribe?.()
    this.asset = asset
    this.shownVersion = -1
    this.unsubscribe = asset.subscribe(() => this.onAssetChanged())
    if (asset.data) this.onAssetChanged(false)
    else this.refresh()
  }

  private onAssetChanged(notify = true): void {
    if (this.disposed) return
    const data = this.asset?.data
    if (data) {
      this.staticFrame = this.resolveFrame(this.component.frame)
      const pending = this.pending
      const current = this.animator.clip
      if (pending) {
        this.pending = null
        this.play(pending.name, { restart: true, loop: pending.loop ?? undefined, onFinish: pending.onFinish ?? undefined })
      } else if (current) {
        // Reloaded sheet: keep playing the same animation (its frames may have changed).
        const clip = data.clips.get(current.name)
        if (clip) this.animator.clip = clip
        else {
          this.animator.clip = null
          this.problem(`the sheet has no animation "${current.name}" any more`)
        }
      }
    }
    this.shownVersion = -1
    this.refresh()
    if (notify) this.options.onChange?.(this)
  }

  private resolveFrame(frame: number | string): number {
    const data = this.asset?.data
    if (!data) return typeof frame === 'number' ? frame : 0
    const index = data.frameIndex(frame)
    if (index < 0) {
      this.problem(`frame ${JSON.stringify(frame)} does not exist in "${this.component.image}" (${data.frames.length} frames); showing frame 0`)
      return 0
    }
    return index
  }

  private problem(message: string): void {
    if (this.reported.has(message)) return
    this.reported.add(message)
    this.options.onProblem?.(this, message)
  }

  // --- playback -------------------------------------------------------------------

  /**
   * Plays an animation of the sheet. Calling it again with the animation
   * that is already playing does nothing (so it is safe every frame) unless
   * `restart` is set. Returns false when the sheet has no such animation.
   */
  play(name: string, options: PlayOptions = {}): boolean {
    const data = this.asset?.data
    const loop = options.loop ?? null
    if (!data) {
      // Not loaded yet: start once it is.
      if (this.pending?.name !== name || options.restart) this.pending = { name, loop, onFinish: options.onFinish ?? null }
      this.component.animation = name
      return true
    }
    const clip = data.clips.get(name)
    if (!clip) {
      const known = [...data.clips.keys()]
      this.problem(`"${this.component.image}" has no animation "${name}"${known.length ? ` (it has: ${known.join(', ')})` : ' (it has no animations)'}`)
      return false
    }
    const animator = this.animator
    if (!options.restart && animator.clip === clip && animator.playing && animator.loopOverride === loop) {
      if (options.onFinish) this.onFinish = options.onFinish
      return true
    }
    animator.play(clip, loop)
    this.onFinish = options.onFinish ?? null
    this.component.animation = name
    this.refresh()
    return true
  }

  /** Stops the animation on the frame it shows. */
  stop(): void {
    if (this.animator.clip) this.staticFrame = this.animator.frameIndex
    this.animator.clip = null
    this.animator.playing = false
    this.pending = null
    this.onFinish = null
    this.refresh()
  }

  /** Shows a frame (index, or name for hand-placed frames) and stops any animation. */
  setFrame(frame: number | string): void {
    this.component.frame = frame
    this.animator.clip = null
    this.animator.playing = false
    this.animator.finished = false
    this.pending = null
    this.onFinish = null
    this.staticFrame = this.resolveFrame(frame)
    this.refresh()
  }

  /** Advances the animation by `dt` seconds of game time. Returns true when the frame shown changed. */
  update(dt: number): boolean {
    if (!this.animator.playing) return false
    const finished = this.animator.advance(dt)
    const before = this.shownFrame
    this.refresh()
    if (finished && this.onFinish) {
      const fn = this.onFinish
      this.onFinish = null
      if (this.options.runCallback) this.options.runCallback(fn)
      else fn()
    }
    return this.shownFrame !== before
  }

  // --- drawing --------------------------------------------------------------------

  /** Rewrites what changed: material, frame UVs, size, tint. Cheap when nothing did. */
  refresh(): void {
    if (this.disposed) return
    const mesh = this.object
    const component = this.component
    const asset = this.asset
    const data = asset?.data ?? null
    const geometry = mesh.geometry
    const uv = geometry.getAttribute('uv') as BufferAttribute

    if (!data) {
      // Placeholder: empty image or failed load. Hidden while a first load is in progress.
      const state = asset?.state ?? 'empty'
      mesh.visible = state === 'empty' || state === 'error'
      mesh.material = this.assets.placeholder(state === 'error' ? 'error' : 'empty')
      if (this.shownVersion !== -2) {
        ;(uv.array as Float32Array).set(FULL_UVS)
        uv.needsUpdate = true
        this.shownVersion = -2
        this.shownFrame = -1
      }
      this.setLayout(1, 1, [0.5, 0.5], 1)
    } else {
      mesh.visible = true
      const material = asset!.material(component.lit)!
      if (mesh.material !== material) mesh.material = material
      let index = this.animator.clip ? this.animator.frameIndex : this.staticFrame
      if (index < 0 || index >= data.frames.length) index = 0
      if (
        index !== this.shownFrame ||
        component.flipX !== this.shownFlipX ||
        component.flipY !== this.shownFlipY ||
        this.shownVersion !== asset!.version
      ) {
        writeQuadUvs(data.uvs[index]!, component.flipX, component.flipY, uv.array as Float32Array)
        uv.needsUpdate = true
        this.shownFrame = index
        this.shownFlipX = component.flipX
        this.shownFlipY = component.flipY
        this.shownVersion = asset!.version
      }
      const frame = data.frames[index]!
      this.setLayout(frame.width, frame.height, frame.pivot, data.sheet.pixelsPerUnit)
    }

    this.applyColor()
    mesh.renderOrder = component.order
    const lit = component.lit && data !== null
    mesh.receiveShadow = lit
    mesh.castShadow = lit && component.opacity > 0.01
    mesh.matrixWorldAutoUpdate = component.billboard === 'none'
  }

  private setLayout(frameWidth: number, frameHeight: number, pivot: readonly [number, number], ppu: number): void {
    const c = this.component
    const l = quadLayout(frameWidth, frameHeight, pivot, ppu, c.flipX, c.flipY, this.layout)
    const mesh = this.object
    mesh.scale.set(l.width || 1e-6, l.height || 1e-6, 1)
    mesh.position.set(l.centerX, l.centerY, 0)
  }

  private shownColor = ''
  private shownOpacity = -1

  private applyColor(): void {
    const { color, opacity } = this.component
    if (color === this.shownColor && opacity === this.shownOpacity) return
    this.shownColor = color
    this.shownOpacity = opacity
    // Vertex colors are linear; `set` converts the sRGB hex.
    _color.set(color)
    const attribute = this.object.geometry.getAttribute('color') as BufferAttribute
    const array = attribute.array as Float32Array
    for (let i = 0; i < 4; i++) {
      array[i * 4] = _color.r
      array[i * 4 + 1] = _color.g
      array[i * 4 + 2] = _color.b
      array[i * 4 + 3] = opacity
    }
    attribute.needsUpdate = true
  }

  /** Sets tint and opacity (also through `component`). */
  setColor(color: string, opacity = this.component.opacity): void {
    this.component.color = color
    this.component.opacity = Math.min(1, Math.max(0, opacity))
    this.refresh()
  }

  /**
   * Turns a billboard sprite towards a camera. Call after the scene's world
   * matrices are up to date, before rendering; does nothing for `none`.
   *   camera   faces the camera fully (always flat on the screen)
   *   upright  stays vertical and only turns around world Y (2.5D characters)
   */
  faceCamera(camera: Camera): void {
    const mode: SpriteBillboard = this.component.billboard
    const mesh = this.object
    if (mode === 'none' || !mesh.parent) return
    mesh.parent.matrixWorld.decompose(_pos, _quat, _scale)
    if (mode === 'camera') {
      camera.getWorldQuaternion(_quat)
    } else {
      camera.getWorldDirection(_dir)
      const yaw = Math.atan2(-_dir.x, -_dir.z)
      _quat.setFromAxisAngle(UP_YAW, yaw)
    }
    const l = this.layout
    _offset.set(l.centerX * _scale.x, l.centerY * _scale.y, 0).applyQuaternion(_quat)
    _pos.add(_offset)
    _scale.set(Math.abs(l.width * _scale.x) || 1e-6, Math.abs(l.height * _scale.y) || 1e-6, 1)
    mesh.matrixWorld.compose(_pos, _quat, _scale)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.unsubscribe?.()
    this.unsubscribe = null
    this.object.removeFromParent()
    disposeSpriteGeometry(this.object.geometry)
  }
}

