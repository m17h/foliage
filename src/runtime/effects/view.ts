/**
 * EffectView: what one playing effect draws, shared by the game, the editor
 * viewport and contact sheets. It owns an EffectSim, one instanced mesh per
 * emitter (plus ribbons for trails) and the effect's light, and copies the
 * particles into GPU buffers right before drawing (`prepare`), sorted back to
 * front for covering particles.
 *
 * World-space emitters draw in world coordinates (particles stay where they
 * were born when the object moves); local ones move with the object.
 */
import {
  BufferAttribute,
  BufferGeometry,
  DynamicDrawUsage,
  Group,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Matrix4,
  Mesh,
  PointLight,
  Sphere,
  Vector3,
  type Camera,
  type Object3D,
  type ShaderMaterial,
} from 'three'
import type { EffectDoc } from '@shared/effects/format'
import { hexToLinear, lut, LUT_SIZE } from '@shared/effects/curves'
import { createParticleMaterial, createRibbonMaterial, INSTANCE_FLOATS } from './material'
import { EffectProps } from './props'
import { EffectSim, PARTICLE_STRIDE, type EmitterSim, type GroundFn, type SimOptions } from './sim'

export interface EffectViewOptions extends SimOptions {
  /** Pixel art: art pixels per meter (0: smooth particles). */
  pixelsPerUnit?: number
  /** Show the effect's light. */
  light?: boolean
  /** The host lights the scene from a shared pool (EffectsHost): the view's light is not added to the scene. */
  pooledLight?: boolean
  /** Draws particles this much bigger (small pictures of wide effects: picker thumbnails). */
  particleScale?: number
  /** Show the effect's scenery (3D only). */
  props?: boolean
}

/** What the view reads from its surroundings each step. */
export interface EffectEnvironment {
  windX: number
  windZ: number
  ground: GroundFn | null
}

const QUAD = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0])
const QUAD_INDEX = [0, 1, 2, 0, 2, 3]
let quadGeometry: BufferGeometry | null = null
function sharedQuad(): BufferGeometry {
  if (!quadGeometry) {
    quadGeometry = new BufferGeometry()
    quadGeometry.setAttribute('position', new BufferAttribute(QUAD, 3))
    quadGeometry.setIndex(QUAD_INDEX)
  }
  return quadGeometry
}

const IDENTITY = new Matrix4()
const _camera = new Vector3()
const _forward = new Vector3()
const _min = new Vector3()
const _max = new Vector3()
const _a = new Vector3()
const _b = new Vector3()
const _side = new Vector3()

interface EmitterDraw {
  sim: EmitterSim
  mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>
  buffer: InstancedInterleavedBuffer
  array: Float32Array
  /** Back-to-front order for covering particles. */
  order: Uint32Array | null
  keys: Float32Array | null
  ribbon: { mesh: Mesh<BufferGeometry, ShaderMaterial>; positions: Float32Array; colors: Float32Array; position: BufferAttribute; color: BufferAttribute } | null
  brightness: number
}

/** Noise for light flicker: smooth, irregular. */
function flickerNoise(t: number, seed: number): number {
  return (Math.sin(t * 11.3 + seed) * 0.5 + Math.sin(t * 23.7 + seed * 1.7) * 0.3 + Math.sin(t * 5.1 + seed * 0.3) * 0.2) * 0.5 + 0.5
}

export class EffectView {
  /** Add this under the effect's entity. */
  readonly object = new Group()
  readonly sim: EffectSim
  readonly doc: EffectDoc
  private readonly draws: EmitterDraw[] = []
  /** Its light: in the scene (contact sheets), or only its values when the host pools lights. */
  readonly light: PointLight | null = null
  private readonly lightBase: number
  private readonly lightColor: [number, number, number]
  private readonly seed: number
  /** World-space bounds of what was drawn last (null when nothing is alive). */
  readonly bounds = new Sphere()
  hasBounds = false
  private pixel: number
  /** Time multiplier (the component's speed). */
  timeScale = 1
  private disposed = false

  constructor(doc: EffectDoc, options: EffectViewOptions = {}) {
    this.doc = doc
    this.seed = options.seed ?? 1
    this.pixel = options.pixelsPerUnit ?? 0
    this.particleScale = options.particleScale ?? 1
    this.sim = new EffectSim(doc, { ...options, colorSteps: this.pixel > 0 ? doc.pixel.colors : options.colorSteps })
    this.object.name = `Effect: ${doc.name}`
    this.object.userData.effect = this
    for (const sim of this.sim.emitters) {
      const def = sim.def
      const array = new Float32Array(sim.capacity * INSTANCE_FLOATS)
      const buffer = new InstancedInterleavedBuffer(array, INSTANCE_FLOATS)
      buffer.setUsage(DynamicDrawUsage)
      const geometry = new InstancedBufferGeometry()
      const quad = sharedQuad()
      geometry.setAttribute('position', quad.getAttribute('position'))
      geometry.setIndex(quad.getIndex())
      geometry.setAttribute('iPos', new InterleavedBufferAttribute(buffer, 4, 0))
      geometry.setAttribute('iColor', new InterleavedBufferAttribute(buffer, 4, 4))
      geometry.setAttribute('iVel', new InterleavedBufferAttribute(buffer, 4, 8))
      geometry.setAttribute('iMisc', new InterleavedBufferAttribute(buffer, 4, 12))
      geometry.instanceCount = 0
      geometry.boundingSphere = new Sphere(new Vector3(), 1)
      const material = createParticleMaterial({
        shape: def.render.shape,
        blend: def.render.blend,
        align: def.render.align,
        stretch: def.render.stretch,
        aspect: def.aspect,
        lit: def.render.lit,
        soft: this.pixel > 0 ? 0 : def.render.soft,
        frames: def.render.frames,
        flicker: def.flicker,
        pixelsPerUnit: this.pixel,
        local: sim.local,
      })
      const mesh = new Mesh(geometry, material)
      mesh.name = def.name
      mesh.frustumCulled = true
      mesh.renderOrder = def.render.order
      mesh.raycast = () => {}
      mesh.userData.effectPart = true
      // Big soft particles cost the most fill: the effects pass may draw them at half resolution.
      mesh.userData.effectHeavy = ['smoke', 'soft', 'glow', 'flame'].includes(def.render.shape) && sim.startSize[1] >= 0.35
      if (!sim.local) {
        // World-space particles: draw with an identity model matrix.
        mesh.matrixAutoUpdate = false
        mesh.matrixWorldAutoUpdate = false
        mesh.matrixWorld.copy(IDENTITY)
      }
      this.object.add(mesh)
      let ribbon: EmitterDraw['ribbon'] = null
      if (sim.trail) {
        const points = sim.trailPoints
        const verts = sim.capacity * points * 2
        const positions = new Float32Array(verts * 3)
        const colors = new Float32Array(verts * 4)
        const index: number[] = []
        for (let p = 0; p < sim.capacity; p++) {
          for (let k = 0; k < points - 1; k++) {
            const a = (p * points + k) * 2
            index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
          }
        }
        const rg = new BufferGeometry()
        const position = new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage)
        const color = new BufferAttribute(colors, 4).setUsage(DynamicDrawUsage)
        rg.setAttribute('position', position)
        rg.setAttribute('color4', color)
        rg.setIndex(index)
        rg.setDrawRange(0, 0)
        rg.boundingSphere = new Sphere(new Vector3(), 1)
        const rmesh = new Mesh(rg, createRibbonMaterial(def.render.blend))
        rmesh.name = `${def.name} trail`
        rmesh.raycast = () => {}
        rmesh.userData.effectPart = true
        rmesh.renderOrder = def.render.order
        if (!sim.local) {
          rmesh.matrixAutoUpdate = false
          rmesh.matrixWorldAutoUpdate = false
          rmesh.matrixWorld.copy(IDENTITY)
        }
        this.object.add(rmesh)
        ribbon = { mesh: rmesh, positions, colors, position, color }
      }
      this.draws.push({
        sim,
        mesh,
        buffer,
        array,
        order: def.render.blend === 'normal' ? new Uint32Array(sim.capacity) : null,
        keys: def.render.blend === 'normal' ? new Float32Array(sim.capacity) : null,
        ribbon,
        // Pixel art has no bloom to glow through: keep colors near their drawn values.
        brightness: this.pixel > 0 ? Math.min(1.15, Math.max(0.85, def.brightness)) : def.brightness,
      })
    }
    const light = doc.light
    this.lightColor = light ? hexToLinear(light.color) : [1, 1, 1]
    this.lightBase = light ? light.intensity * (options.size ?? 1) : 0
    if (light && options.light !== false) {
      const point = new PointLight(light.color, light.intensity, light.range * (options.size ?? 1), 2)
      point.position.set(light.offset[0], light.offset[1], light.offset[2]).multiplyScalar(options.size ?? 1)
      point.castShadow = false
      point.name = 'Effect light'
      this.light = point
      if (!options.pooledLight) this.object.add(point)
    }
    if (this.pixel > 0) for (const draw of this.draws) draw.mesh.material.uniforms.uPixel!.value.set(1, this.pixel, 1)
    if (doc.props.length && options.props !== false && this.pixel === 0) {
      this.props = new EffectProps(doc.props, options.size ?? 1, options.seed ?? 3)
      this.object.add(this.props.group)
    }
  }

  /** Logs, stones... (3D). */
  props: EffectProps | null = null

  /** Particles drawn bigger than simulated (thumbnails). */
  particleScale = 1

  /** Particle sizes in pixel art are scaled by the effect's pixel variant. */
  private get pixelSize(): number {
    return this.pixel > 0 ? this.doc.pixel.size : 1
  }

  /** The object's world matrix as the simulation sees it. */
  private frame(environment: EffectEnvironment) {
    const parent = this.object.parent ?? this.object
    return { matrix: parent.matrixWorld.elements, windX: environment.windX, windZ: environment.windZ, ground: environment.ground }
  }

  /** Advances the simulation (game time). World matrices must be current. */
  step(dt: number, environment: EffectEnvironment): void {
    if (this.disposed) return
    this.sim.step(dt * this.timeScale, this.frame(environment))
  }

  /** Runs `seconds` at once (prewarm, previews, editor stills). */
  warm(seconds: number, environment: EffectEnvironment): void {
    this.sim.warm(seconds, this.frame(environment))
  }

  burst(count: number, environment: EffectEnvironment): void {
    this.sim.burst(count, this.frame(environment))
  }

  /** Copies particles into the GPU buffers for `camera`. Call right before drawing. */
  prepare(camera: Camera): void {
    if (this.disposed) return
    camera.getWorldPosition(_camera)
    camera.getWorldDirection(_forward)
    let any = false
    _min.set(Infinity, Infinity, Infinity)
    _max.set(-Infinity, -Infinity, -Infinity)
    const parentMatrix = (this.object.parent ?? this.object).matrixWorld
    const sizeScale = this.pixelSize * this.particleScale
    for (const draw of this.draws) {
      const sim = draw.sim
      const n = sim.count
      const geometry = draw.mesh.geometry
      geometry.instanceCount = n
      draw.mesh.visible = n > 0
      if (draw.ribbon) draw.ribbon.mesh.visible = n > 0
      if (n === 0) continue
      const d = sim.data
      const out = draw.array
      // Order: back to front for covering particles (insertion sort, nearly sorted frame to frame).
      let order: Uint32Array | null = null
      if (draw.order && draw.keys && n > 1) {
        order = draw.order
        const keys = draw.keys
        for (let i = 0; i < n; i++) {
          order[i] = i
          const o = i * PARTICLE_STRIDE
          let x = d[o]!, y = d[o + 1]!, z = d[o + 2]!
          if (sim.local) {
            _a.set(x, y, z).applyMatrix4(parentMatrix)
            x = _a.x
            y = _a.y
            z = _a.z
          }
          keys[i] = (x - _camera.x) * _forward.x + (y - _camera.y) * _forward.y + (z - _camera.z) * _forward.z
        }
        if (n <= 4000) {
          for (let i = 1; i < n; i++) {
            const v = order[i]!
            const k = keys[v]!
            let j = i - 1
            while (j >= 0 && keys[order[j]!]! < k) {
              order[j + 1] = order[j]!
              j--
            }
            order[j + 1] = v
          }
        }
      }
      const sizeLut = sim.sizeLut
      const opacityLut = sim.opacityLut
      const colorLut = sim.colorLut
      const mix = sim.mixColor
      const palette = sim.palette
      const paletteCount = palette ? palette.length / 3 : 0
      const bright = draw.brightness
      const ground = this.lastGround
      for (let k = 0; k < n; k++) {
        const i = order ? order[k]! : k
        const o = i * PARTICLE_STRIDE
        const life = d[o + 6]! / d[o + 7]!
        const x = d[o]!, y = d[o + 1]!, z = d[o + 2]!
        const w = k * INSTANCE_FLOATS
        out[w] = x
        out[w + 1] = y
        out[w + 2] = z
        out[w + 3] = d[o + 8]! * lut(sizeLut, life) * sizeScale
        // Color from the gradient (and the per-particle variation), times brightness.
        const ci = Math.min(LUT_SIZE - 1, Math.max(0, life * (LUT_SIZE - 1))) | 0
        let r = colorLut[ci * 3]!, g = colorLut[ci * 3 + 1]!, b = colorLut[ci * 3 + 2]!
        if (palette) {
          const pi = Math.min(paletteCount - 1, (d[o + 12]! * paletteCount) | 0) * 3
          r *= palette[pi]!
          g *= palette[pi + 1]!
          b *= palette[pi + 2]!
        } else if (mix) {
          const m = d[o + 12]!
          r += (mix[0] - r) * m
          g += (mix[1] - g) * m
          b += (mix[2] - b) * m
        }
        out[w + 4] = r * bright
        out[w + 5] = g * bright
        out[w + 6] = b * bright
        out[w + 7] = lut(opacityLut, life)
        out[w + 8] = d[o + 3]!
        out[w + 9] = d[o + 4]!
        out[w + 10] = d[o + 5]!
        out[w + 11] = d[o + 9]!
        out[w + 12] = life
        out[w + 13] = d[o + 11]!
        out[w + 14] = ground ? (ground(x, z) ?? -1e5) : -1e5
        out[w + 15] = 0
        if (x < _min.x) _min.x = x
        if (y < _min.y) _min.y = y
        if (z < _min.z) _min.z = z
        if (x > _max.x) _max.x = x
        if (y > _max.y) _max.y = y
        if (z > _max.z) _max.z = z
      }
      draw.buffer.addUpdateRange(0, n * INSTANCE_FLOATS)
      draw.buffer.needsUpdate = true
      // Bounds: local emitters' particles are in object space.
      const sphere = geometry.boundingSphere!
      _a.copy(_min)
      _b.copy(_max)
      const maxSize = this.maxSize(draw)
      sphere.center.addVectors(_a, _b).multiplyScalar(0.5)
      sphere.radius = _a.distanceTo(_b) / 2 + maxSize
      if (sim.local) _a.applyMatrix4(parentMatrix), _b.applyMatrix4(parentMatrix)
      if (!any) {
        this.bounds.center.addVectors(_a, _b).multiplyScalar(0.5)
        this.bounds.radius = _a.distanceTo(_b) / 2 + maxSize
        any = true
      } else {
        this.bounds.union(new Sphere(_a.clone().add(_b).multiplyScalar(0.5), _a.distanceTo(_b) / 2 + maxSize))
      }
      if (draw.ribbon) this.writeRibbon(draw, order)
      _min.set(Infinity, Infinity, Infinity)
      _max.set(-Infinity, -Infinity, -Infinity)
    }
    this.hasBounds = any
    // Covering particles of different effects draw far to near (world-space meshes all sit at the origin, so
    // three cannot sort them by position).
    if (any) {
      const distance = this.bounds.center.distanceTo(_camera)
      for (const draw of this.draws) {
        const order = draw.sim.def.render.order * 100_000 - Math.min(99_999, Math.round(distance * 100))
        draw.mesh.renderOrder = order
        if (draw.ribbon) draw.ribbon.mesh.renderOrder = order
      }
    }
    this.updateLight()
  }

  private maxSize(draw: EmitterDraw): number {
    let m = 0
    for (let i = 0; i < LUT_SIZE; i++) m = Math.max(m, draw.sim.sizeLut[i]!)
    const len = draw.sim.def.render.align === 'velocity' ? 1 + draw.sim.def.render.stretch * 20 : 1
    return draw.sim.startSize[1] * m * this.pixelSize * Math.max(1, draw.sim.def.aspect) * len
  }

  /** Ground used for soft edges (set by the host each step). */
  lastGround: GroundFn | null = null

  private writeRibbon(draw: EmitterDraw, order: Uint32Array | null): void {
    const ribbon = draw.ribbon!
    const sim = draw.sim
    const trail = sim.trail!
    const points = sim.trailPoints
    const def = sim.def.render.trail!
    const width = def.width * this.sim.sizeScale
    const d = sim.data
    const pos = ribbon.positions
    const col = ribbon.colors
    const lutColor = sim.trailColorLut ?? sim.colorLut
    const bright = draw.brightness
    const n = sim.count
    for (let k = 0; k < n; k++) {
      const i = order ? order[k]! : k
      const o = i * PARTICLE_STRIDE
      const life = d[o + 6]! / d[o + 7]!
      const alpha = lut(sim.opacityLut, life)
      const ci = Math.min(LUT_SIZE - 1, Math.max(0, life * (LUT_SIZE - 1))) | 0
      const r = lutColor[ci * 3]! * bright, g = lutColor[ci * 3 + 1]! * bright, b = lutColor[ci * 3 + 2]! * bright
      const base = i * points * 3
      for (let p = 0; p < points; p++) {
        const t = base + p * 3
        _a.set(trail[t]!, trail[t + 1]!, trail[t + 2]!)
        const next = p < points - 1 ? t + 3 : t - 3
        _b.set(trail[next]!, trail[next + 1]!, trail[next + 2]!)
        if (p === points - 1) _b.subVectors(_a, _b.sub(_a))
        // Ribbon faces the camera: widen across the segment and the view direction.
        _side.subVectors(_b, _a)
        _b.subVectors(_camera, _a)
        _side.cross(_b)
        const len = _side.length()
        if (len > 1e-6) _side.multiplyScalar(1 / len)
        const taper = 1 - p / (points - 1)
        const hw = width * 0.5 * taper
        const v = (k * points + p) * 2
        pos[v * 3] = _a.x + _side.x * hw
        pos[v * 3 + 1] = _a.y + _side.y * hw
        pos[v * 3 + 2] = _a.z + _side.z * hw
        pos[v * 3 + 3] = _a.x - _side.x * hw
        pos[v * 3 + 4] = _a.y - _side.y * hw
        pos[v * 3 + 5] = _a.z - _side.z * hw
        const fade = alpha * taper
        for (let s = 0; s < 2; s++) {
          const c = (v + s) * 4
          col[c] = r
          col[c + 1] = g
          col[c + 2] = b
          col[c + 3] = fade
        }
      }
    }
    const used = n * points * 2
    ribbon.position.clearUpdateRanges()
    ribbon.position.addUpdateRange(0, used * 3)
    ribbon.position.needsUpdate = true
    ribbon.color.clearUpdateRanges()
    ribbon.color.addUpdateRange(0, used * 4)
    ribbon.color.needsUpdate = true
    ribbon.mesh.geometry.setDrawRange(0, n * (points - 1) * 6)
    ribbon.mesh.geometry.boundingSphere!.copy(draw.mesh.geometry.boundingSphere!)
    ribbon.mesh.geometry.boundingSphere!.radius += def.length * 20
  }

  private updateLight(): void {
    const light = this.light
    const def = this.doc.light
    if (!light || !def) return
    const t = this.sim.time
    const flick = def.flicker > 0 ? 1 - def.flicker * (1 - flickerNoise(t, this.seed)) : 1
    const level = def.followBursts ? this.sim.flash : this.sim.playing || this.sim.alive > 0 ? Math.min(1, this.sim.time * 3 + (this.doc.prewarm ? 1 : 0)) : 0
    light.intensity = this.lightBase * flick * level
    light.visible = light.intensity > 0.001
    this.props?.setGlow(this.lightBase > 0 ? light.intensity / this.lightBase : 0)
  }

  /** Light from nearby point lights (its own fire included) that its lit particles take (linear RGB). */
  setNearLight(r: number, g: number, b: number): void {
    if (!(r - r === 0 && g - g === 0 && b - b === 0)) r = g = b = 0
    for (const draw of this.draws) draw.mesh.material.uniforms.uOwnLight!.value.set(r, g, b)
  }

  /** Where its particles are (for lighting): the middle of what it drew, else its object. */
  center(target: Vector3): Vector3 {
    if (this.hasBounds) return target.copy(this.bounds.center)
    return this.object.getWorldPosition(target)
  }

  /** Something is alive or still spawning. */
  get active(): boolean {
    return this.sim.playing || this.sim.alive > 0
  }

  /** Every mesh the view draws (for layers and highlights). */
  meshes(): Object3D[] {
    const out: Object3D[] = []
    for (const draw of this.draws) {
      out.push(draw.mesh)
      if (draw.ribbon) out.push(draw.ribbon.mesh)
    }
    return out
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.object.removeFromParent()
    for (const draw of this.draws) {
      draw.mesh.geometry.dispose()
      draw.mesh.material.dispose()
      draw.ribbon?.mesh.geometry.dispose()
      draw.ribbon?.mesh.material.dispose()
    }
    this.light?.dispose()
    this.props?.dispose()
  }
}
