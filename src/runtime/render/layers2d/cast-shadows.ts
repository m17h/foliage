/**
 * Sprite shadows that follow light (`shadow.mode: "lights"`): each frame a
 * sprite with one gets a contact shadow from the fill light and one shadow
 * per strong light near its feet (up to three), placed by shadow-math.ts:
 * seen from above, its silhouette cast away from the light (longer the
 * farther it is); side view, a flat shadow sliding and stretching along the
 * ground. Each is as dark as that light's share of the light there, and a
 * light that walls hide from the feet (when the scene's shadows are on)
 * casts nothing.
 *
 * The shadow quads are real meshes beside the sprite under its object, like
 * the fixed shadow (sprite-fx.ts): they sort, hide and stay in the sprite's
 * layer with it. Their world matrices are set here (a linear map of the
 * sprite's own about its feet), so they are left out of matrix updates.
 */
import { Matrix4, Mesh, Vector2, Vector3, Vector4, type AmbientLight, type DirectionalLight, type Light, type Object3D, type PointLight, type ShaderMaterial, type SpotLight } from 'three'
import type { SpriteView } from '../sprites'
import { SHADOW_FRAGMENT } from './shaders'
import { setMixBlending, spriteShader, type LayeredSprite } from './sprite-fx'
import { flickerAt, hashString, hexToLinear } from './math'
import { textureGlowColor } from './normals'
import { castShadows, type CastShadow, type ShadowLight } from './shadow-math'
import type { TileLights } from '../../tilemap/view'

/** three's light units: pi shows a matte surface as drawn (files without `environment.light2d`). */
const THREE_UNITS = Math.PI
const MAX_QUADS = 4

const _v = new Vector3()
const _w = new Vector3()
const _m = new Matrix4()
const _a = new Matrix4()

interface Quads {
  meshes: Mesh[]
  materials: ShaderMaterial[]
}

export interface CastFrame {
  /** Light values are 2D units (the file has `environment.light2d`). */
  units2d: boolean
  /** The fill light (linear RGB, file units). */
  ambient: [number, number, number]
  ambientIntensity: number
  ground: 'side' | 'top'
  time: number
  /** Whether a light reaches a point (walls between them); omitted: always. */
  reaches?: (light: ShadowLight, x: number, y: number) => boolean
}

function visibleUp(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false
  return true
}

/** Light-following sprite shadows (see the file comment). */
export class CastShadows {
  private readonly quads = new Map<SpriteView, Quads>()
  private readonly lightObjects: Light[] = []
  private readonly tileSets: { object: Object3D; lights: TileLights }[] = []
  private readonly glowViews: SpriteView[] = []
  private readonly casters: SpriteView[] = []
  private readonly lights: ShadowLight[] = []
  private readonly shadows: CastShadow[] = []
  private readonly seen = new Set<SpriteView>()

  /** Called for every object of the scene before a frame (lights, glowing sprites, tile lights, sprites with such a shadow). */
  see(object: Object3D): void {
    if ((object as Light).isLight) {
      this.lightObjects.push(object as Light)
      return
    }
    const tiles = object.userData.tileLights as TileLights | undefined
    if (tiles) this.tileSets.push({ object, lights: tiles })
    const view = object.userData.spriteView as SpriteView | undefined
    if (!view || object.userData.layers2dFx) return
    const component = view.component as LayeredSprite
    if (component.glow && component.glow.light > 0) this.glowViews.push(view)
    if (component.shadow?.mode === 'lights') this.casters.push(view)
  }

  /** Some sprite casts a light-following shadow this frame (else `update` needs no frame: it only clears). */
  get casting(): boolean {
    return this.casters.length > 0
  }

  /** Anyone to shadow this frame (else `update` only clears). */
  get wanted(): boolean {
    return this.casters.length > 0 || this.quads.size > 0
  }

  /** Places this frame's shadows (after world matrices are up to date) and forgets what was seen. */
  update(frame: CastFrame | null): void {
    try {
      if (this.casters.length && frame) this.place(frame)
      for (const [view, quads] of this.quads) {
        if (this.seen.has(view)) continue
        this.remove(view, quads)
      }
    } finally {
      this.seen.clear()
      this.lightObjects.length = 0
      this.tileSets.length = 0
      this.glowViews.length = 0
      this.casters.length = 0
    }
  }

  /** Lights of the frame in world space (2D units), for shadows. */
  gatherLights(frame: CastFrame): ShadowLight[] {
    const k = frame.units2d ? 1 : 1 / THREE_UNITS
    const out = this.lights
    out.length = 0
    for (const light of this.lightObjects) {
      if ((light as AmbientLight).isAmbientLight || !(light.intensity > 0) || !visibleUp(light)) continue
      const extra = (light.userData.light2d ?? {}) as { softness?: number; flicker?: number; shadows?: boolean }
      const g = light.intensity * k * flickerAt(frame.time, extra.flicker ?? 0, hashString(String(light.userData.entityId ?? light.uuid)))
      _v.setFromMatrixPosition(light.matrixWorld)
      const entry: ShadowLight = {
        kind: 0,
        x: _v.x,
        y: _v.y,
        r: light.color.r * g,
        g: light.color.g * g,
        b: light.color.b * g,
        range: (light as PointLight).distance > 0 ? (light as PointLight).distance : 10,
        softness: extra.softness ?? 0.5,
        dirX: 0,
        dirY: -1,
        cosOuter: 0,
        cosInner: 0,
        dir3: [0, 0, 1],
        casts: extra.shadows !== false,
      }
      if ((light as DirectionalLight).isDirectionalLight) {
        const d = light as DirectionalLight
        _w.setFromMatrixPosition(d.target.matrixWorld)
        _v.sub(_w).normalize()
        if (_v.z < 0.05) _v.z = 0.05
        _v.normalize()
        entry.kind = 2
        entry.dir3 = [_v.x, _v.y, _v.z]
      } else if ((light as SpotLight).isSpotLight) {
        const s = light as SpotLight
        entry.kind = 1
        _w.set(0, -1, 0).transformDirection(light.matrixWorld)
        const len = Math.hypot(_w.x, _w.y) || 1
        entry.dirX = _w.x / len
        entry.dirY = _w.y / len
        const inner = s.angle * (1 - (0.15 + 0.6 * entry.softness))
        entry.cosOuter = Math.cos(s.angle)
        entry.cosInner = Math.cos(Math.max(0, inner))
      }
      out.push(entry)
    }
    for (const view of this.glowViews) {
      if (!view.sheet || !visibleUp(view.object)) continue
      const glow = (view.component as LayeredSprite).glow!
      const lin = glow.color === 'auto' ? textureGlowColor(view.sheet.texture).map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))) : hexToLinear(glow.color)
      const g = glow.light * view.component.opacity
      const e = view.object.matrixWorld.elements
      const sx = Math.hypot(e[0]!, e[1]!)
      const sy = Math.hypot(e[4]!, e[5]!)
      out.push({ kind: 0, x: e[12]!, y: e[13]!, r: lin[0]! * g, g: lin[1]! * g, b: lin[2]! * g, range: Math.max(sx, sy) / 2 + glow.radius, softness: 0.85, dirX: 0, dirY: -1, cosOuter: 0, cosInner: 0, dir3: [0, 0, 1], casts: true })
    }
    for (const { object, lights } of this.tileSets) {
      if (!(lights.strength > 0) || !visibleUp(object)) continue
      for (const point of lights.points) {
        _v.set(point.x, point.y, 0).applyMatrix4(object.matrixWorld)
        const lin = hexToLinear(point.color)
        const g = point.intensity * lights.strength * flickerAt(frame.time, point.flicker, (point.x * 7.1 + point.y * 3.7) % 100)
        out.push({ kind: 0, x: _v.x, y: _v.y, r: lin[0] * g, g: lin[1] * g, b: lin[2] * g, range: point.range, softness: 0.6, dirX: 0, dirY: -1, cosOuter: 0, cosInner: 0, dir3: [0, 0, 1], casts: true })
      }
    }
    return out
  }

  private place(frame: CastFrame): void {
    const lights = this.gatherLights(frame)
    const k = frame.units2d ? 1 : 1 / THREE_UNITS
    const [ar, ag, ab] = frame.ambient
    const ambient = (0.2126 * ar + 0.7152 * ag + 0.0722 * ab) * frame.ambientIntensity * k
    for (const view of this.casters) {
      const sheet = view.sheet
      const parent = view.object.parent
      const shadow = (view.component as LayeredSprite).shadow
      if (!sheet || !parent || !shadow || view.frameIndex < 0) continue
      this.seen.add(view)
      const quads = this.quadsOf(view)
      const object = view.object
      const visible = object.visible
      const feet = feetOf(view)
      const e = object.matrixWorld.elements
      // Feet in world: the quad's matrix applied to the bottom middle of the drawn pixels.
      _v.set(feet.x - 0.5, feet.y - 0.5, 0).applyMatrix4(object.matrixWorld)
      const artHeight = Math.hypot(e[4]!, e[5]!) * feet.height
      const reaches = frame.reaches
      const list = visible
        ? castShadows(
            { x: _v.x, y: _v.y, height: artHeight, ground: frame.ground, ambient, opacity: shadow.opacity * view.component.opacity, reaches: reaches ? (l) => !l.casts || reaches(l, _v.x, _v.y) : undefined },
            lights,
            this.shadows,
          )
        : []
      const fx = _v.x
      const fy = _v.y
      const frameUv = sheet.uvs[view.frameIndex]
      const texW = Math.max(1, sheet.imageWidth)
      const texH = Math.max(1, sheet.imageHeight)
      const [r, g, b] = hexToLinear(shadow.color)
      for (let i = 0; i < MAX_QUADS; i++) {
        const cast = list[i]
        let mesh = quads.meshes[i]
        if (!cast) {
          if (mesh) mesh.visible = false
          continue
        }
        if (!mesh) {
          mesh = this.makeQuad(view, quads, sheet.sheet.filter === 'pixel')
        }
        if (mesh.parent !== parent) parent.add(mesh)
        if (mesh.geometry !== object.geometry) mesh.geometry = object.geometry
        mesh.visible = true
        const u = (mesh.material as ShaderMaterial).uniforms
        if (u.map!.value !== sheet.texture) u.map!.value = sheet.texture
        if (frameUv) (u.uRect!.value as Vector4).set(frameUv.u0, frameUv.v0, frameUv.u1, frameUv.v1)
        ;(u.uTexel!.value as Vector2).set(1 / texW, 1 / texH)
        const frameW = frameUv ? Math.max(1, Math.abs(frameUv.u1 - frameUv.u0) * texW) : 1
        const frameH = frameUv ? Math.max(1, Math.abs(frameUv.v1 - frameUv.v0) * texH) : 1
        const margin = Math.ceil(shadow.blur) + 1
        ;(u.uExpand!.value as Vector2).set(margin / frameW, margin / frameH)
        ;(u.uShadow!.value as Vector4).set(r, g, b, Math.min(1, cast.alpha))
        u.uBlur!.value = shadow.blur
        // matrixWorld = T(feet) * A * T(-feet) * sprite's matrixWorld, A the shadow's linear map.
        _a.set(cast.ax, cast.ux, 0, 0, cast.ay, cast.uy, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
        _m.makeTranslation(-fx, -fy, 0).premultiply(_a)
        _a.makeTranslation(fx, fy, 0)
        _m.premultiply(_a)
        mesh.matrixWorld.multiplyMatrices(_m, object.matrixWorld)
        mesh.renderOrder = object.renderOrder - 0.02 - i * 0.001
      }
    }
  }

  private quadsOf(view: SpriteView): Quads {
    let quads = this.quads.get(view)
    if (!quads) {
      quads = { meshes: [], materials: [] }
      this.quads.set(view, quads)
    }
    return quads
  }

  private makeQuad(view: SpriteView, quads: Quads, pixelSnap: boolean): Mesh {
    const material = spriteShader(
      SHADOW_FRAGMENT,
      { map: { value: null }, uTexel: { value: new Vector2(1, 1) }, uBlur: { value: 0 }, uShadow: { value: new Vector4(0, 0, 0, 0.5) } },
      pixelSnap,
    )
    setMixBlending(material, 'normal')
    material.name = 'SpriteCastShadow'
    const mesh = new Mesh(view.object.geometry, material)
    mesh.name = 'Shadow'
    mesh.userData.layers2dFx = 'shadow'
    mesh.userData.fxOwner = view
    mesh.matrixAutoUpdate = false
    mesh.matrixWorldAutoUpdate = false
    mesh.frustumCulled = false
    mesh.raycast = () => {}
    quads.meshes.push(mesh)
    quads.materials.push(material)
    return mesh
  }

  private remove(view: SpriteView, quads: Quads): void {
    for (const mesh of quads.meshes) mesh.removeFromParent()
    for (const material of quads.materials) material.dispose()
    this.quads.delete(view)
  }

  dispose(): void {
    for (const [view, quads] of [...this.quads]) this.remove(view, quads)
  }
}

/** Where a sprite's art stands: the bottom middle of its drawn pixels (quad coordinates 0..1) and their height (part of the quad). */
const feetCache = new WeakMap<object, Map<string, { x: number; y: number; height: number }>>()

function feetOf(view: SpriteView): { x: number; y: number; height: number } {
  const sheet = view.sheet!
  const flipX = view.component.flipX
  const flipY = view.component.flipY
  const index = view.frameIndex
  let byFrame = feetCache.get(sheet)
  if (!byFrame) {
    byFrame = new Map()
    feetCache.set(sheet, byFrame)
  }
  const key = `${index}|${flipX ? 1 : 0}|${flipY ? 1 : 0}`
  const cached = byFrame.get(key)
  if (cached) return cached
  const frame = sheet.frames[index]
  const rect = sheet.opaque?.()?.[index] ?? null
  let result = { x: 0.5, y: 0, height: 1 }
  if (frame && rect) {
    const w = Math.max(1, frame.width)
    const h = Math.max(1, frame.height)
    const x = (rect.x0 + rect.x1) / 2 / w
    // Frame pixels run top to bottom; quad coordinates bottom to top.
    const bottom = 1 - rect.y1 / h
    const top = 1 - rect.y0 / h
    result = { x: flipX ? 1 - x : x, y: flipY ? 1 - top : bottom, height: Math.max(1 / h, top - bottom) }
  }
  byFrame.set(key, result)
  return result
}
