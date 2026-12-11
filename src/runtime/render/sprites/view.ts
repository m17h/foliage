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
import { directionFromVector, quadLayout, SpriteAnimator, writeQuadUvs, type QuadLayout, type ResolvedClip } from './math'
import { directionalAnimation } from '@shared/sprite'
import { rigAssetKey, type RigOverridesSpec } from './rig'
import { bakedGearKey, type BakedWorn } from './baked-gear'
import { isSpriteSheetPath } from '@shared/sprite'
import { drawnFit, kitFit, mirrorFit, type SpriteFit } from './fit'
import { isRigPath } from '@shared/rig/format'
import { movesLive } from '@shared/rig/motion'
import { LiveRig, type GroundProbe } from './rig-live'
import { addDissolveAttributes, dissolveKey, writeDissolve } from './dissolve'
import { ColorCycler, withColorCycles } from '../color-cycle'
import { cycleLimitProblem } from '@shared/color-cycle'
import { createSpriteMaterial } from './assets'
import { addSwayAttributes, swayMode, writeSpriteSway } from './sway'
import { DEFAULT_SWAY } from '@shared/sway'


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
  addDissolveAttributes(geometry, (size) => new BufferAttribute(new Float32Array(4 * size), size).setUsage(DynamicDrawUsage))
  addSwayAttributes(geometry, (count, size) => new BufferAttribute(new Float32Array(count * size), size).setUsage(DynamicDrawUsage))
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
  /** A layered character's animation reached a frame with an event ("footstep", "hit"). */
  onEvent?(view: SpriteView, event: string, animation: string): void
  /**
   * Draw layered characters that move by themselves (chains, stepping legs) live, reacting to how
   * the object moves (a running game). Off in editors, which show the composed sheet.
   */
  live?: boolean
  /** Ground under a world point for stepping legs in side view (a running game's physics). */
  groundBelow?: GroundProbe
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
  /** Runtime changes of a layered character (equipment, faces). */
  private rigSpec: RigOverridesSpec = {}
  /** Asset being loaded to replace the shown one without a gap (a recomposed character). */
  private incoming: { asset: SpriteAsset; unsubscribe: () => void } | null = null
  /** Steps passed since the animation started (unwrapped), for events; -1 before the first. */
  private eventStep = -1
  private shownEquip = '{}'
  /** Animation asked for by name ("walk"); the clip played may be "walk@up". */
  private baseAnimation = ''
  /** The clip shown is another direction's, drawn flipped (a mirrored direction). */
  private directionFlip = false
  /** Live drawing of a layered character that moves by itself (rig-live.ts). */
  private liveRig: LiveRig | null = null
  /** Color cycles (the sheet's and the component's), made when first needed. */
  private cycler: ColorCycler | null = null
  /** This sprite's own materials while it cycles colors (the sheet's shared ones cannot). */
  private cycleMaterials: { data: SpriteSheetData | null; lit: Material | null; unlit: Material | null } = { data: null, lit: null, unlit: null }

  constructor(
    readonly assets: SpriteAssets,
    private readonly options: SpriteViewOptions = {},
  ) {
    this.object = new Mesh(createSpriteGeometry(), assets.placeholder('empty'))
    this.object.name = 'Sprite'
    // The 2D layer compositor finds the sprite of a mesh here (layers2d).
    this.object.userData.spriteView = this
    this.object.visible = false
  }

  /** The loaded sheet, or null (no image, still loading, or failed). Live characters: their own frame's texture. */
  get sheet(): SpriteSheetData | null {
    return this.liveRig?.asset.data ?? this.asset?.data ?? null
  }

  /** Called when live drawing starts (game code settings carry over to it). */
  onLiveCreated: ((live: LiveRig) => void) | null = null

  /** The live drawing of a self-moving layered character in a game, or null. */
  get live(): LiveRig | null {
    return this.liveRig
  }

  /** Starts or stops live drawing to match the loaded sheet. */
  private syncLive(): void {
    const data = this.asset?.data ?? null
    const wanted = !!this.options.live && !!data?.rig && movesLive(data.rig.loaded.rig)
    if (this.liveRig && (!wanted || this.liveRig.base !== data)) {
      this.liveRig.dispose()
      this.liveRig = null
    }
    if (wanted && !this.liveRig) {
      this.liveRig = new LiveRig(data!)
      this.onLiveCreated?.(this.liveRig)
      this.drawLive(0)
    }
  }

  /** Composes the live frame for this moment. */
  private drawLive(dt: number): void {
    const live = this.liveRig
    if (!live) return
    const clip = this.animator.clip
    const name = clip ? clip.name : this.restClipName()
    const step = clip ? this.animator.step : 0
    live.update(name, step, this.object.parent, this.component.flipX !== this.directionFlip, dt, this.options.groundBelow ?? null)
  }

  /** Name of the rest clip for the facing shown ('' for one-facing art). */
  private restClipName(): string {
    const data = this.asset?.data
    const direction = this.component.direction ?? ''
    if (!data || !direction) return data?.sheet.directions?.length ? '_rest@' + (data.rig?.composed.defaultView ?? '') : ''
    if (data.clips.get('_rest@' + direction)) return '_rest@' + direction
    const source = data.sheet.mirror?.[direction]
    return source && data.clips.get('_rest@' + source) ? '_rest@' + source : ''
  }

  /** `loading`, `ready`, `empty` (no image) or `error` (see `error`). */
  get state(): SpriteAsset['state'] {
    return this.asset?.state ?? 'empty'
  }

  get error(): string | null {
    return this.asset?.error ?? null
  }

  /** The sheet's unlit material (2D-lit layers draw lit sprites with it; layers2d), or null while not loaded. */
  unlitMaterial(): Material | null {
    return this.materialFor(false)
  }

  // --- color cycles -------------------------------------------------------------------

  /** The sprite's color cycles and their clock (created on first use; see render/color-cycle.ts). */
  get colorCycles(): ColorCycler {
    if (!this.cycler) {
      this.cycler = new ColorCycler()
      this.cycler.set(this.asset?.data?.sheet.cycles, this.component.cycles)
    }
    return this.cycler
  }

  /** Some color cycle of the sheet or the sprite is on. */
  get cycling(): boolean {
    return !!this.cycler?.active
  }

  /** The cycles changed (component or sheet): swap between the shared and an own material. */
  private updateCycles(): void {
    const sheetCycles = this.asset?.data?.sheet.cycles
    const own = this.component.cycles
    if (!this.cycler && !sheetCycles?.length && !own?.length) return
    const fresh = !this.cycler
    // (A new cycler takes the cycles when made, so `set` then reports no change.)
    if (!this.colorCycles.set(sheetCycles, own) && !fresh) return
    if (!this.cycler!.active) this.disposeCycleMaterials()
    // Past the shader's limits some cycles are left out: say so instead of leaving them still.
    const limit = cycleLimitProblem(`"${this.component.image}"`, sheetCycles, own)
    if (limit) this.problem(limit.replace(/\.$/, ''))
  }

  /**
   * Moves the colors on by `dt` seconds (the runtime calls it through
   * `update` with game time; the editor with real time). Returns whether
   * what shows changed.
   */
  advanceCycles(dt: number): boolean {
    return this.cycler?.active ? this.cycler.advance(dt) : false
  }

  private disposeCycleMaterials(): void {
    const m = this.cycleMaterials
    m.lit?.dispose()
    m.unlit?.dispose()
    this.cycleMaterials = { data: null, lit: null, unlit: null }
  }

  /** The material the sprite draws with: the sheet's shared one, or its own while it cycles colors. */
  private materialFor(lit: boolean): Material | null {
    const asset = this.asset
    const data = asset?.data
    if (!asset || !data) return null
    if (!this.cycler?.active) return asset.material(lit)
    if (this.cycleMaterials.data !== data) {
      this.disposeCycleMaterials()
      this.cycleMaterials.data = data
    }
    const key = lit ? 'lit' : 'unlit'
    return (this.cycleMaterials[key] ??= withColorCycles(
      createSpriteMaterial(data.texture, lit ? data.normalTexture : null, lit, data.sheet.filter === 'pixel'),
      this.cycler.uniforms,
    ))
  }

  /** Index of the frame shown, or -1 while nothing is shown. */
  get frameIndex(): number {
    return this.shownFrame
  }

  private fitKey = ''
  private fitCache: SpriteFit | null = null

  /**
   * What an `auto` collider fits (fit.ts): the 2D kit's declared body for
   * kit sprites, else the drawn pixels of the rest pose ("idle" frames, or
   * the sprite's own frame), mirrored with the quad; null while not loaded
   * or when nothing can be read (the collider then fits the frame).
   */
  autoFit(): SpriteFit | null {
    const asset = this.asset
    const data = asset?.data
    if (!asset || !data || asset.state !== 'ready') return null
    const c = this.component
    const key = `${asset.version}|${c.image}|${String(c.frame)}|${c.flipX}|${c.flipY}`
    if (key === this.fitKey) return this.fitCache
    let fit = kitFit(c.image)
    if (!fit) {
      const rects = data.opaque?.() ?? null
      if (rects) {
        const idle = [...data.clips.values()].filter((clip) => clip.name === 'idle' || clip.name.startsWith('idle@'))
        const frames = idle.length ? idle.flatMap((clip) => clip.frames) : [this.resolveFrame(c.frame)]
        fit = drawnFit(data.frames, frames, rects, data.sheet.pixelsPerUnit)
      }
    }
    this.fitKey = key
    this.fitCache = fit ? mirrorFit(fit, c.flipX, c.flipY) : null
    return this.fitCache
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
    const directionChanged = (previous.direction ?? '') !== (component.direction ?? '')
    Object.assign(this.component, component)
    if (!component.equip) delete this.component.equip
    if (!component.direction) delete this.component.direction
    if (!component.dissolve) delete this.component.dissolve
    if (!component.cycles) delete this.component.cycles
    // Sway with every setting filled in (a scene written by hand may give only some).
    if (!component.sway) delete this.component.sway
    else this.component.sway = { ...DEFAULT_SWAY, ...component.sway }
    // Every optional setting that was removed goes too (shadow, glow, occluder, sort, reflect...);
    // settings with a default keep the one shown.
    for (const key of Object.keys(this.component)) {
      if (!(key in DEFAULT_COMPONENT) && (component as Record<string, unknown>)[key] === undefined) delete (this.component as Record<string, unknown>)[key]
    }
    if (imageChanged) this.setImage(component.image)
    const equip = JSON.stringify(component.equip ?? {})
    if (equip !== this.shownEquip) {
      this.shownEquip = equip
      if (isRigPath(component.image)) this.setRigOverrides({ ...this.rigSpec, variants: { ...(component.equip ?? {}) } })
    }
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
    this.updateCycles()
    if (directionChanged) this.reresolve()
    else this.refresh()
  }

  /** Switches to another image or sprite sheet (project-relative path). Keeps the animation name if the new sheet has it. */
  setImage(path: string): void {
    if (path !== this.component.image) this.rigSpec = { variants: { ...(this.component.equip ?? {}) }, ...(this.rigSpec.gear ? { gear: this.rigSpec.gear } : {}) }
    this.component.image = path
    this.switchTo(this.assets.get(this.assetKey(path)), false)
  }

  /** The asset for an image with this sprite's runtime changes (a layered character's, or gear on a baked sheet). */
  private assetKey(path: string): string {
    if (isRigPath(path)) return rigAssetKey(path, this.rigSpec)
    if (this.rigSpec.gear && isSpriteSheetPath(path)) {
      const worn: BakedWorn = {}
      for (const [slot, w] of Object.entries(this.rigSpec.gear)) worn[slot] = { item: w.item, ...(w.colors?.length ? { colors: w.colors } : {}) }
      return bakedGearKey(path, worn)
    }
    return path
  }

  /** Runtime changes of a layered character: variants shown per part, replaced part images. */
  get rigOverrides(): Readonly<RigOverridesSpec> {
    return this.rigSpec
  }

  /**
   * Shows a layered character with other parts (an equipped sword, a
   * changed face). The character is composed again in the background; the
   * current look stays on screen until the new one is ready.
   */
  setRigOverrides(spec: RigOverridesSpec): void {
    this.rigSpec = { variants: { ...(spec.variants ?? {}) }, images: { ...(spec.images ?? {}) }, ...(spec.gear && Object.keys(spec.gear).length ? { gear: { ...spec.gear } } : {}) }
    if (!isRigPath(this.component.image) && !isSpriteSheetPath(this.component.image)) return
    this.switchTo(this.assets.get(this.assetKey(this.component.image)), true)
  }

  private switchTo(asset: SpriteAsset, keepWhileLoading: boolean): void {
    this.incoming?.unsubscribe()
    this.incoming = null
    if (asset === this.asset) return
    if (keepWhileLoading && this.asset?.data && !asset.data) {
      const unsubscribe = asset.subscribe(() => {
        if (this.incoming?.asset !== asset || asset.state === 'loading') return
        this.incoming.unsubscribe()
        this.incoming = null
        this.switchTo(asset, false)
        this.options.onChange?.(this)
      })
      this.incoming = { asset, unsubscribe }
      return
    }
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
    this.syncLive()
    this.updateCycles()
    if (data) {
      this.staticFrame = this.resolveFrame(this.component.frame)
      const pending = this.pending
      const current = this.animator.clip
      if (pending) {
        this.pending = null
        this.play(pending.name, { restart: true, loop: pending.loop ?? undefined, onFinish: pending.onFinish ?? undefined })
      } else if (current) {
        // Reloaded sheet: keep playing the same animation (its frames may have changed).
        const resolved = this.resolveDirectional(this.baseAnimation || current.name)
        if (resolved) {
          this.animator.clip = resolved.clip
          this.directionFlip = resolved.flip
        } else {
          this.animator.clip = null
          this.problem(`the sheet has no animation "${this.baseAnimation || current.name}" any more`)
        }
      }
    }
    this.shownVersion = -1
    if (this.component.direction) this.reresolve()
    else this.refresh()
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
    const resolved = this.resolveDirectional(name)
    const clip = resolved?.clip
    if (!clip) {
      const known = this.animationNames()
      this.problem(`"${this.component.image}" has no animation "${name}"${known.length ? ` (it has: ${known.join(', ')})` : ' (it has no animations)'}`)
      return false
    }
    const animator = this.animator
    if (!options.restart && animator.clip === clip && animator.playing && animator.loopOverride === loop) {
      if (options.onFinish) this.onFinish = options.onFinish
      return true
    }
    animator.play(clip, loop)
    this.directionFlip = resolved!.flip
    this.baseAnimation = name
    this.eventStep = -1
    this.onFinish = options.onFinish ?? null
    this.component.animation = name
    this.refresh()
    return true
  }

  /** Animation names a game plays (direction clips "walk@up" and internal ones folded away). */
  animationNames(): string[] {
    const data = this.asset?.data
    if (!data) return []
    const names = new Set<string>()
    for (const key of data.clips.keys()) {
      if (key.startsWith('_')) continue
      const at = key.lastIndexOf('@')
      names.add(at > 0 && this.directions.includes(key.slice(at + 1)) ? key.slice(0, at) : key)
    }
    return [...names]
  }

  /** Name of the animation playing as asked for ("walk", not "walk@up"). */
  get animationName(): string {
    return this.animator.clip ? this.baseAnimation || this.animator.clip.name : ''
  }

  /** Facing directions the art has (drawn or mirrored), empty for one-direction art. */
  get directions(): string[] {
    const sheet = this.asset?.data?.sheet
    if (!sheet?.directions?.length) return []
    return [...new Set([...sheet.directions, ...Object.keys(sheet.mirror ?? {})])]
  }

  /**
   * The clip that shows `name` for the current direction: "name@direction",
   * else the mirror source's clip (drawn flipped), else plain "name".
   */
  private resolveDirectional(name: string): { clip: ResolvedClip; flip: boolean } | null {
    const data = this.asset?.data
    if (!data) return null
    const direction = this.component.direction ?? ''
    if (direction) {
      const own = data.clips.get(directionalAnimation(name, direction))
      if (own) return { clip: own, flip: false }
      const source = data.sheet.mirror?.[direction]
      const mirrored = source ? data.clips.get(directionalAnimation(name, source)) : undefined
      if (mirrored) return { clip: mirrored, flip: true }
    }
    const plain = data.clips.get(name)
    return plain ? { clip: plain, flip: !!direction && !data.sheet.directions?.includes(direction) && !!data.sheet.mirror?.[direction] } : null
  }

  /**
   * Turns the sprite to face a direction ("down", "up-left"...; '' for none).
   * A playing animation switches to that direction's clip and keeps its time.
   */
  setDirection(direction: string): void {
    if ((this.component.direction ?? '') === direction) return
    if (direction) this.component.direction = direction
    else delete this.component.direction
    this.reresolve()
  }

  /**
   * Faces the direction nearest a vector (x right, y up), keeping the current
   * one near the boundary between two so it does not flicker. Art without
   * directions turns left or right with flipX instead. Returns the facing.
   */
  face(x: number, y: number): string {
    const directions = this.directions
    if (!directions.length) {
      if (x < -1e-3) this.component.flipX = true
      else if (x > 1e-3) this.component.flipX = false
      this.refresh()
      return this.component.flipX ? 'left' : 'right'
    }
    const next = directionFromVector(x, y, directions, this.component.direction ?? null)
    if (next) this.setDirection(next)
    return this.component.direction ?? ''
  }

  /** After a direction or sheet change: show the right clip for the animation, at the same time. */
  private reresolve(): void {
    const data = this.asset?.data
    if (data && this.animator.clip && this.baseAnimation) {
      const resolved = this.resolveDirectional(this.baseAnimation)
      if (resolved) {
        this.animator.clip = resolved.clip
        this.directionFlip = resolved.flip
      }
    } else if (data) {
      this.directionFlip = false
      const direction = this.component.direction ?? ''
      const rest = direction ? data.clips.get('_rest@' + direction) ?? data.clips.get('_rest@' + (data.sheet.mirror?.[direction] ?? '')) : undefined
      if (rest) {
        this.staticFrame = rest.frames[0]!
        this.directionFlip = !data.clips.get('_rest@' + direction)
      } else if (direction && data.sheet.mirror?.[direction]) this.directionFlip = true
    }
    this.refresh()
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
    const recolored = this.advanceCycles(dt)
    if (this.liveRig && !this.animator.playing) {
      // Still drawn live: the character moves, chains swing and legs step without an animation.
      this.drawLive(dt)
      this.refresh()
      return recolored
    }
    if (!this.animator.playing) return recolored
    const finished = this.animator.advance(dt)
    const before = this.shownFrame
    this.drawLive(dt)
    this.refresh()
    this.fireEvents()
    if (finished && this.onFinish) {
      const fn = this.onFinish
      this.onFinish = null
      if (this.options.runCallback) this.options.runCallback(fn)
      else fn()
    }
    return this.shownFrame !== before || recolored
  }

  /** Fires the events of every step reached since the last call (layered characters). */
  private fireEvents(): void {
    const rig = this.asset?.data?.rig
    const clip = this.animator.clip
    if (!rig || !clip || !this.options.onEvent) return
    const count = clip.frames.length
    const raw = Math.floor(this.animator.time * clip.fps + 1e-9)
    const reached = this.animator.loop ? raw : Math.min(count - 1, raw)
    if (reached <= this.eventStep) return
    const from = Math.max(this.eventStep + 1, reached - 64)
    this.eventStep = reached
    for (let step = from; step <= reached; step++) {
      for (const event of rig.events(clip.name, ((step % count) + count) % count)) {
        const fn = () => this.options.onEvent?.(this, event, this.baseAnimation || clip.name)
        if (this.options.runCallback) this.options.runCallback(fn)
        else fn()
      }
    }
  }

  /** Step of the animation shown (0-based), or -1 without an animation. */
  get step(): number {
    return this.animator.clip ? this.animator.step : -1
  }

  // --- drawing --------------------------------------------------------------------

  /** Rewrites what changed: material, frame UVs, size, tint. Cheap when nothing did. */
  refresh(): void {
    if (this.disposed) return
    const mesh = this.object
    const component = this.component
    const asset = this.liveRig?.asset ?? this.asset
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
      this.swayArt = null
      this.applySway()
    } else {
      mesh.visible = true
      const material = this.materialFor(component.lit)!
      if (mesh.material !== material) mesh.material = material
      const flipX = component.flipX !== this.directionFlip
      let index = this.animator.clip ? this.animator.frameIndex : this.staticFrame
      if (index < 0 || index >= data.frames.length) index = 0
      if (
        index !== this.shownFrame ||
        flipX !== this.shownFlipX ||
        component.flipY !== this.shownFlipY ||
        this.shownVersion !== asset!.version
      ) {
        writeQuadUvs(data.uvs[index]!, flipX, component.flipY, uv.array as Float32Array)
        uv.needsUpdate = true
        this.shownFrame = index
        this.shownFlipX = flipX
        this.shownFlipY = component.flipY
        this.shownVersion = asset!.version
      }
      const frame = data.frames[index]!
      this.setLayout(frame.width, frame.height, frame.pivot, data.sheet.pixelsPerUnit)
      this.applyDissolve(frame.width, frame.height, data.sheet.filter !== 'pixel')
      this.swayArt = { width: frame.width, height: frame.height, smooth: data.sheet.filter !== 'pixel' }
      this.applySway()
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

  /** How far the art's far end leans now (art pixels; the scene's wind and touch set it, see runtime sway). */
  private swayX = 0
  private swayY = 0
  private shownSway = ''
  /** The frame shown, for sway (null: nothing drawn). */
  private swayArt: { width: number; height: number; smooth: boolean } | null = null

  /** Size in art pixels of the frame shown (null while nothing is drawn). */
  get artSize(): { width: number; height: number } | null {
    return this.swayArt
  }

  /** Where the art's far end is moved to by sway (art pixels; x right, y up). */
  get swayShift(): { x: number; y: number } {
    return { x: this.swayX, y: this.swayY }
  }

  /** Moves the art's far end (`sway`'s anchor decides which end stays): art pixels, x right, y up. 0, 0 draws it as made. */
  setSway(x: number, y: number): void {
    if (x === this.swayX && y === this.swayY) return
    this.swayX = x
    this.swayY = y
    this.applySway()
  }

  /** Writes the sway attributes when they changed. */
  private applySway(): void {
    const art = this.swayArt
    const anchor = this.component.sway?.anchor
    const moving = !!anchor && !!art && (this.swayX !== 0 || this.swayY !== 0)
    const mode = moving ? swayMode(anchor, art.smooth) : 0
    const key = mode ? `${mode}|${this.swayX}|${this.swayY}|${art!.width}|${art!.height}|${this.shownFrame}|${this.shownFlipX}|${this.shownFlipY}|${this.shownVersion}` : ''
    if (key === this.shownSway) return
    this.shownSway = key
    const uv = this.object.geometry.getAttribute('uv') as BufferAttribute
    writeSpriteSway(this.object.geometry, mode, this.swayX, this.swayY, art?.width ?? 1, art?.height ?? 1, uv.array as Float32Array)
  }

  private shownColor = ''
  private shownOpacity = -1
  private shownDissolve = ''

  /** Writes the sprite's dissolve (how much of its art is eaten away) when it changed. */
  private applyDissolve(width: number, height: number, smooth: boolean): void {
    const d = this.component.dissolve
    const key = dissolveKey(d, width, height, smooth)
    if (key === this.shownDissolve) return
    this.shownDissolve = key
    writeDissolve(this.object.geometry, d, width, height, smooth)
  }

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
    this.incoming?.unsubscribe()
    this.incoming = null
    this.unsubscribe?.()
    this.unsubscribe = null
    this.liveRig?.dispose()
    this.liveRig = null
    this.disposeCycleMaterials()
    this.object.removeFromParent()
    disposeSpriteGeometry(this.object.geometry)
  }
}

