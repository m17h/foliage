/**
 * Per-sprite layering: the materials the compositor draws sprites with when
 * they need more than their sheet's own material (a mixing mode, a color
 * overlay, a gradient map, the light mask of a lit layer, a glow halo), and
 * the extra quads some sprites carry (a shadow, an outline, stacked images).
 *
 * Extras are real meshes beside the sprite under its object (so they move,
 * sort, hide and get picked with it), marked `userData.layers2dFx`. They
 * share the sprite's geometry (its frame and tint) and are kept in step
 * every frame by `SpriteExtras.sync`.
 */
import {
  AddEquation,
  Color,
  CustomBlending,
  DoubleSide,
  DstColorFactor,
  Group,
  MaxEquation,
  Mesh,
  MeshBasicMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OneMinusSrcColorFactor,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  ZeroFactor,
  type Material,
  type Object3D,
  type Texture,
} from 'three'
import type { SpriteComponent } from '@shared/scene'
import type { GradientMap, SpriteMixMode, StackImage } from '@shared/layers2d/format'
import { spritePixelSnap, SpriteView, type SpriteAssets } from '../sprites'
import { GLOW_FRAGMENT, MASK_FRAGMENT, OUTLINE_FRAGMENT, SHADOW_FRAGMENT, SPRITE_FX_FRAGMENT, SPRITE_VERTEX } from './shaders'
import { hexToLinear } from './math'
import { bindColorCycles } from '../color-cycle'
import { SWAY_ATTRIBUTE_DEFAULTS } from '../sprites/sway'

/** Sprite component with the layering fields (they are optional on every sprite). */
export type LayeredSprite = SpriteComponent

export function setMixBlending(material: Material, mode: SpriteMixMode): void {
  material.blending = CustomBlending
  material.blendEquation = AddEquation
  material.blendEquationAlpha = AddEquation
  switch (mode) {
    case 'add':
      material.blendSrc = OneFactor
      material.blendDst = OneFactor
      material.blendSrcAlpha = ZeroFactor
      material.blendDstAlpha = OneFactor
      break
    case 'multiply':
      material.blendSrc = DstColorFactor
      material.blendDst = OneMinusSrcAlphaFactor
      material.blendSrcAlpha = ZeroFactor
      material.blendDstAlpha = OneFactor
      break
    case 'screen':
      material.blendSrc = OneFactor
      material.blendDst = OneMinusSrcColorFactor
      material.blendSrcAlpha = ZeroFactor
      material.blendDstAlpha = OneFactor
      break
    default:
      material.blendSrc = OneFactor
      material.blendDst = OneMinusSrcAlphaFactor
      material.blendSrcAlpha = OneFactor
      material.blendDstAlpha = OneMinusSrcAlphaFactor
  }
}

export function spriteShader(fragmentShader: string, uniforms: Record<string, { value: unknown }>, pixelSnap: boolean): ShaderMaterial {
  const material = new ShaderMaterial({
    vertexShader: SPRITE_VERTEX,
    fragmentShader,
    uniforms: { spriteSnap: spritePixelSnap, uExpand: { value: new Vector2(0, 0) }, uRect: { value: new Vector4(0, 0, 1, 1) }, ...uniforms },
    defines: pixelSnap ? { PIXEL_SNAP: '' } : {},
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
    fog: false,
  })
  // Meshes without the sprite attributes (tile map chunks in lit layers) neither sway nor dissolve.
  const defaults: Record<string, number[]> = { ...material.defaultAttributeValues, ...SWAY_ATTRIBUTE_DEFAULTS, dissolve: [0, 0, 0, 0], dissolveEdge: [0, 0, 0, 0] }
  ;(material as { defaultAttributeValues: Record<string, number[]> }).defaultAttributeValues = defaults
  return material
}

/** A sprite with a mixing mode, overlay or gradient map. One per sprite (its colors are its own). */
export class FxMaterial {
  readonly material: ShaderMaterial
  private mode: SpriteMixMode = 'normal'
  private key = ''

  constructor(private texture: Texture, pixelSnap: boolean) {
    this.material = spriteShader(
      SPRITE_FX_FRAGMENT,
      {
        map: { value: texture },
        uOverlay: { value: new Vector4(1, 1, 1, 0) },
        uStops: { value: [0, 1, 2, 3, 4].map(() => new Vector3()) },
        uStopCount: { value: 0 },
        uGradientAmount: { value: 0 },
      },
      pixelSnap,
    )
    this.material.name = 'SpriteLayered'
    setMixBlending(this.material, 'normal')
  }

  update(texture: Texture, component: LayeredSprite): void {
    const u = this.material.uniforms
    if (texture !== this.texture) {
      this.texture = texture
      u.map!.value = texture
    }
    const mode = component.mix ?? 'normal'
    if (mode !== this.mode) {
      this.mode = mode
      setMixBlending(this.material, mode)
      this.material.needsUpdate = true
    }
    const key = JSON.stringify([component.overlay, component.gradientMap])
    if (key === this.key) return
    this.key = key
    const overlay = component.overlay
    const o = u.uOverlay!.value as Vector4
    if (overlay) {
      const [r, g, b] = hexToLinear(overlay.color)
      o.set(r, g, b, overlay.amount)
    } else o.set(1, 1, 1, 0)
    setStops(u, component.gradientMap)
  }

  dispose(): void {
    this.material.dispose()
  }
}

function setStops(u: ShaderMaterial['uniforms'], map: GradientMap | undefined): void {
  const stops = u.uStops!.value as Vector3[]
  if (!map) {
    u.uStopCount!.value = 0
    u.uGradientAmount!.value = 0
    return
  }
  // Display colors: the gradient is looked up by display brightness.
  map.colors.slice(0, 5).forEach((hex, i) => {
    const n = Number.parseInt(hex.slice(1).length === 3 ? hex.slice(1).split('').map((c) => c + c).join('') : hex.slice(1), 16)
    stops[i]!.set(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
  })
  u.uStopCount!.value = Math.min(5, map.colors.length)
  u.uGradientAmount!.value = map.amount
}

/** Whether a sprite needs the compositor's own material for its colors. */
export function needsFxMaterial(component: LayeredSprite): boolean {
  return (!!component.mix && component.mix !== 'normal') || !!component.overlay || !!component.gradientMap
}

/** Light mask materials, shared per texture, normal source and glow. */
export class MaskMaterials {
  private readonly cache = new Map<string, ShaderMaterial>()
  /** Objects 2D light does not change (meshes lit by the scene's 3D lights, effects). */
  readonly unlit = new MeshBasicMaterial({ color: new Color().setRGB(0.5, 0.5, 0), toneMapped: false, fog: false })

  /** `stand`: the mask carries how high above its feet each pixel is (top-down shadows, shadows2d.ts). */
  get(texture: Texture, normal: Texture | null, emissive: boolean, pixelSnap: boolean, stand = false): ShaderMaterial {
    const key = `${texture.uuid}|${normal?.uuid ?? ''}|${emissive ? 1 : 0}|${pixelSnap ? 1 : 0}|${stand ? 1 : 0}`
    let material = this.cache.get(key)
    if (!material) {
      material = spriteShader(
        MASK_FRAGMENT,
        { map: { value: texture }, normalMap: { value: normal }, uHasNormal: { value: normal ? 1 : 0 }, uEmissive: { value: emissive ? 1 : 0 } },
        pixelSnap,
      )
      if (stand) material.defines.STAND_HEIGHT = ''
      // Sorted with the sprites (three sorts only see-through materials back to front): what is in front
      // replaces the mask of what it covers, so a pillar before a torch is lit like a pillar.
      material.transparent = true
      material.blending = CustomBlending
      material.blendSrc = OneFactor
      material.blendDst = ZeroFactor
      material.blendSrcAlpha = OneFactor
      material.blendDstAlpha = ZeroFactor
      material.name = 'SpriteLightMask'
      this.cache.set(key, material)
      texture.addEventListener('dispose', () => {
        this.cache.get(key)?.dispose()
        this.cache.delete(key)
      })
    }
    return material
  }

  dispose(): void {
    for (const m of this.cache.values()) m.dispose()
    this.cache.clear()
    this.unlit.dispose()
  }
}

function glowMaterial(texture: Texture, halo: number): ShaderMaterial {
  const material = spriteShader(GLOW_FRAGMENT, { map: { value: texture }, uHalo: { value: halo } }, false)
  // Color adds up; alpha keeps the art's coverage (MAX) so the halo is left out over the art itself.
  material.blending = CustomBlending
  material.blendEquation = AddEquation
  material.blendSrc = OneFactor
  material.blendDst = OneFactor
  material.blendEquationAlpha = MaxEquation
  material.blendSrcAlpha = OneFactor
  material.blendDstAlpha = OneFactor
  material.name = 'SpriteGlow'
  return material
}

/** What stands in front of a glowing sprite: takes its glow (and its coverage) away where it covers it. */
function coverMaterial(texture: Texture): ShaderMaterial {
  const material = spriteShader(GLOW_FRAGMENT, { map: { value: texture }, uHalo: { value: 0 } }, false)
  material.blending = CustomBlending
  material.blendEquation = AddEquation
  material.blendSrc = ZeroFactor
  material.blendDst = OneMinusSrcAlphaFactor
  material.blendSrcAlpha = ZeroFactor
  material.blendDstAlpha = OneMinusSrcAlphaFactor
  material.name = 'SpriteGlowCover'
  return material
}

/**
 * Halo materials of glowing sprites, shared per texture and strength; a sprite whose colors cycle
 * gets its own (its cycles' uniforms and clock), so its halo shows the colors it shows now.
 */
export class GlowMaterials {
  private readonly cache = new Map<string, ShaderMaterial>()
  private readonly cycling = new Map<SpriteView, ShaderMaterial>()

  get(texture: Texture, halo: number, view?: SpriteView): ShaderMaterial {
    const h = Math.round(halo * 20) / 20
    if (view?.cycling) {
      let own = this.cycling.get(view)
      if (!own) this.cycling.set(view, (own = glowMaterial(texture, h)))
      own.uniforms.map!.value = texture
      own.uniforms.uHalo!.value = h
      bindColorCycles(own, view.colorCycles)
      return own
    }
    this.drop(view)
    const key = `${texture.uuid}|${h}`
    let material = this.cache.get(key)
    if (!material) {
      material = glowMaterial(texture, h)
      this.cache.set(key, material)
      texture.addEventListener('dispose', () => {
        this.cache.get(key)?.dispose()
        this.cache.delete(key)
      })
    }
    return material
  }

  /** For a sprite in front of a glowing one: the lamp behind it must not shine its shape through it. */
  cover(texture: Texture): ShaderMaterial {
    const key = `${texture.uuid}|cover`
    let material = this.cache.get(key)
    if (!material) {
      material = coverMaterial(texture)
      this.cache.set(key, material)
      texture.addEventListener('dispose', () => {
        this.cache.get(key)?.dispose()
        this.cache.delete(key)
      })
    }
    return material
  }

  /** A sprite's own halo material goes (it stopped cycling, or it is gone). */
  drop(view: SpriteView | undefined): void {
    const own = view && this.cycling.get(view)
    if (!own) return
    own.dispose()
    this.cycling.delete(view)
  }

  /** Own halo materials of sprites no longer in a scene. */
  sweep(): void {
    for (const view of this.cycling.keys()) if (!view.object.parent) this.drop(view)
  }

  dispose(): void {
    for (const m of this.cache.values()) m.dispose()
    this.cache.clear()
    for (const m of this.cycling.values()) m.dispose()
    this.cycling.clear()
  }
}

// --- extras: shadow, outline, stacked images ------------------------------------------

interface QuadExtra {
  mesh: Mesh
  material: ShaderMaterial
}

interface StackExtra {
  holder: Group
  view: SpriteView
  spec: string
}

interface Extras {
  shadow: QuadExtra | null
  outline: QuadExtra | null
  stack: StackExtra[]
}

/** The sprite's shadow sits where its offset says (light-following shadows are cast-shadows.ts's). */
function fixedShadow(component: LayeredSprite): boolean {
  return !!component.shadow && component.shadow.mode !== 'lights'
}

/** Margin (texels) a shadow or outline needs past the art. */
function margin(component: LayeredSprite): { shadow: number; outline: number } {
  return { shadow: fixedShadow(component) ? Math.ceil(component.shadow!.blur) + 1 : 0, outline: component.outline ? component.outline.width : 0 }
}

/** Keeps the extra quads of sprites in step with them (see the file comment). */
export class SpriteExtras {
  private readonly extras = new Map<SpriteView, Extras>()

  /** Sprites seen this frame (extras of the rest are removed in `sweep`). */
  private seen = new Set<SpriteView>()

  /**
   * Updates (creating or removing) the extras of one sprite. `dt` advances
   * stacked images' own animations. Returns the stacked views (the
   * compositor treats them like sprites).
   */
  sync(view: SpriteView, dt: number): void {
    this.seen.add(view)
    const component = view.component as LayeredSprite
    const parent = view.object.parent
    let extras = this.extras.get(view)
    const wants = !!(fixedShadow(component) || component.outline || component.stack?.length)
    if (!wants || !parent) {
      if (extras) this.remove(view, extras)
      return
    }
    if (!extras) {
      extras = { shadow: null, outline: null, stack: [] }
      this.extras.set(view, extras)
    }
    const sheet = view.sheet
    const visible = view.object.visible && !!sheet
    const pixelSnap = sheet?.sheet.filter === 'pixel'
    const ppu = sheet?.sheet.pixelsPerUnit ?? 100
    const frame = sheet && view.frameIndex >= 0 ? sheet.uvs[view.frameIndex] : undefined
    const texture = sheet?.texture

    // Shadow and outline: quads sharing the sprite's geometry.
    const m = margin(component)
    extras.shadow = this.quad(extras.shadow, fixedShadow(component), view, parent, SHADOW_FRAGMENT, 'shadow', pixelSnap)
    extras.outline = this.quad(extras.outline, !!component.outline, view, parent, OUTLINE_FRAGMENT, 'outline', pixelSnap)
    for (const [extra, kind] of [
      [extras.shadow, 'shadow'],
      [extras.outline, 'outline'],
    ] as const) {
      if (!extra) continue
      const mesh = extra.mesh
      mesh.visible = visible
      if (!visible || !texture || !frame || !sheet) continue
      const u = extra.material.uniforms
      if (u.map!.value !== texture) u.map!.value = texture
      ;(u.uRect!.value as Vector4).set(frame.u0, frame.v0, frame.u1, frame.v1)
      const texW = Math.max(1, sheet.imageWidth)
      const texH = Math.max(1, sheet.imageHeight)
      ;(u.uTexel!.value as Vector2).set(1 / texW, 1 / texH)
      const frameW = Math.max(1, Math.abs(frame.u1 - frame.u0) * texW)
      const frameH = Math.max(1, Math.abs(frame.v1 - frame.v0) * texH)
      const px = kind === 'shadow' ? m.shadow : m.outline
      ;(u.uExpand!.value as Vector2).set(px / frameW, px / frameH)
      mesh.position.copy(view.object.position)
      mesh.scale.copy(view.object.scale)
      mesh.rotation.copy(view.object.rotation)
      mesh.renderOrder = view.object.renderOrder - (kind === 'shadow' ? 0.02 : 0.01)
      if (kind === 'shadow') {
        const s = component.shadow!
        const [r, g, b] = hexToLinear(s.color)
        ;(u.uShadow!.value as Vector4).set(r, g, b, s.opacity)
        u.uBlur!.value = s.blur
        mesh.position.x += s.offset[0] / ppu
        mesh.position.y += s.offset[1] / ppu
      } else {
        const o = component.outline!
        const [r, g, b] = hexToLinear(o.color)
        ;(u.uOutline!.value as Vector4).set(r, g, b, o.opacity)
        u.uWidth!.value = o.width
      }
    }

    // Stacked images: sprites of their own, beside this one.
    const stack = component.stack ?? []
    while (extras.stack.length > stack.length) this.removeStack(extras.stack.pop()!)
    stack.forEach((item, index) => {
      let extra = extras!.stack[index]
      const spec = JSON.stringify(item)
      if (!extra) {
        const holder = new Group()
        holder.name = 'Stacked image'
        holder.userData.layers2dFx = 'stack'
        const stacked = new SpriteView(view.assets)
        stacked.object.userData.layers2dFx = 'stack'
        stacked.object.userData.spriteView = stacked
        stacked.object.userData.fxOwner = view
        holder.add(stacked.object)
        extra = { holder, view: stacked, spec: '' }
        extras!.stack[index] = extra
      }
      if (extra.holder.parent !== parent) parent.add(extra.holder)
      if (extra.spec !== spec) {
        extra.spec = spec
        extra.view.apply(stackComponent(item, component))
      }
      const stacked = extra.view
      extra.holder.position.set(item.offset[0], item.offset[1], 0)
      extra.holder.scale.set(item.scale[0], item.scale[1], 1)
      extra.holder.visible = view.object.visible
      stacked.component.flipX = component.flipX
      stacked.component.flipY = component.flipY
      // Stacked images sway with the sprite.
      if (component.sway) stacked.component.sway = component.sway
      else delete stacked.component.sway
      stacked.setSway(view.swayShift.x, view.swayShift.y)
      if (item.animation) stacked.update(dt)
      else {
        const own = stacked.sheet
        const follow = own && sheet && own.frames.length === sheet.frames.length && own.frames.length > 1 ? view.frameIndex : 0
        if (stacked.frameIndex !== follow) stacked.setFrame(follow)
        else stacked.refresh()
      }
      stacked.object.renderOrder = view.object.renderOrder + (item.behind ? -0.03 - index * 0.001 : 0.01 + index * 0.001)
    })
  }

  private quad(extra: QuadExtra | null, wanted: boolean, view: SpriteView, parent: Object3D, fragment: string, kind: string, pixelSnap: boolean): QuadExtra | null {
    if (!wanted) {
      if (extra) {
        extra.mesh.removeFromParent()
        extra.material.dispose()
      }
      return null
    }
    const snapDefine = !!extra && 'PIXEL_SNAP' in extra.material.defines
    if (extra && snapDefine !== pixelSnap) {
      extra.mesh.removeFromParent()
      extra.material.dispose()
      extra = null
    }
    if (!extra) {
      const material = spriteShader(
        fragment,
        {
          map: { value: null },
          uTexel: { value: new Vector2(1, 1) },
          uBlur: { value: 0 },
          uShadow: { value: new Vector4(0, 0, 0, 0.5) },
          uWidth: { value: 1 },
          uOutline: { value: new Vector4(0, 0, 0, 1) },
        },
        pixelSnap,
      )
      setMixBlending(material, 'normal')
      material.name = kind === 'shadow' ? 'SpriteShadow' : 'SpriteOutline'
      const mesh = new Mesh(view.object.geometry, material)
      mesh.name = kind === 'shadow' ? 'Shadow' : 'Outline'
      mesh.userData.layers2dFx = kind
      mesh.userData.fxOwner = view
      mesh.raycast = () => {}
      extra = { mesh, material }
    }
    if (extra.mesh.geometry !== view.object.geometry) extra.mesh.geometry = view.object.geometry
    if (extra.mesh.parent !== parent) parent.add(extra.mesh)
    return extra
  }

  /** Stacked sprite views (drawn and masked like sprites). */
  *stackViews(view: SpriteView): Generator<SpriteView> {
    const extras = this.extras.get(view)
    if (extras) for (const s of extras.stack) yield s.view
  }

  /** Call once per frame after every `sync`: drops extras of sprites that are gone. */
  sweep(): void {
    for (const [view, extras] of this.extras) {
      if (!this.seen.has(view) && !view.object.parent) this.remove(view, extras)
    }
    this.seen = new Set()
  }

  private removeStack(extra: StackExtra): void {
    extra.holder.removeFromParent()
    extra.view.dispose()
  }

  private remove(view: SpriteView, extras: Extras): void {
    for (const q of [extras.shadow, extras.outline]) {
      if (!q) continue
      q.mesh.removeFromParent()
      q.material.dispose()
    }
    for (const s of extras.stack) this.removeStack(s)
    this.extras.delete(view)
  }

  dispose(): void {
    for (const [view, extras] of [...this.extras]) this.remove(view, extras)
  }
}

function stackComponent(item: StackImage, base: LayeredSprite): SpriteComponent {
  return {
    image: item.image,
    frame: 0,
    animation: item.animation,
    autoplay: true,
    speed: base.speed,
    color: item.color,
    opacity: item.opacity,
    flipX: base.flipX,
    flipY: base.flipY,
    order: base.order,
    lit: false,
    billboard: 'none',
    ...(item.mix !== 'normal' ? { mix: item.mix } : {}),
    ...(item.glow ? { light: 'none' as const, glow: { light: 0, radius: 0, color: 'auto' as const, halo: 1 } } : {}),
  }
}

export type { SpriteAssets }
