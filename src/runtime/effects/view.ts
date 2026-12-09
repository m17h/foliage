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
import { rangeMid, type EffectDoc, type Emitter } from '@shared/effects/format'
import { hexToLinear, lut, LUT_SIZE } from '@shared/effects/curves'
import { paletteColors, PLAY_INDEX } from '@shared/effects/picture'
import { createParticleMaterial, createRibbonMaterial, INSTANCE_FLOATS, setParticlePalette, setParticlePicture, type ParticleMaterialOptions } from './material'
import { EffectProps } from './props'
import { pictureFps, type EffectPictures, type PaletteEntry, type PictureEntry } from './pictures'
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
  /** Where the project's own particle pictures and palettes come from (without it, parts draw their engine shapes). */
  pictures?: EffectPictures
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
  /** Pixel-art trails: a line of whole art pixels along each particle's path. */
  pixelRibbon: PixelRibbon | null
  brightness: number
  /** The project's own picture (null: an engine shape). */
  picture: PictureEntry | null
  /** Picture version the material shows (-1: none yet). */
  pictureVersion: number
  /** What the material was made from (to make it again without the picture when it fails). */
  materialOptions: ParticleMaterialOptions
}

interface PixelRibbon {
  mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>
  buffer: InstancedInterleavedBuffer
  array: Float32Array
  capacity: number
}

/** Noise for light flicker: smooth, irregular. */
function flickerNoise(t: number, seed: number): number {
  return (Math.sin(t * 11.3 + seed) * 0.5 + Math.sin(t * 23.7 + seed * 1.7) * 0.3 + Math.sin(t * 5.1 + seed * 0.3) * 0.2) * 0.5 + 0.5
}

/** Cells a pixel-art trail drew this frame (each art pixel once). */
const _cells = new Set<number>()

/** The particle size at which a picture shows at its own pixel size in pixel art: the middle of the part's size. */
export function pictureReferenceSize(def: Emitter): number {
  return Math.max(1e-6, rangeMid(def.size))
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
    this.pictures = options.pictures ?? null
    // Pixel art locks its colors to the effect's palette (a built-in or color list at once, a project file once loaded).
    const paletteSpec = doc.pixel.palette
    if (this.pixel > 0 && paletteSpec) {
      this.paletteOn = true
      this.palette = this.pictures ? this.pictures.palette(paletteSpec) : null
      this.paletteFixed = this.palette ? null : paletteColors(paletteSpec)
    }
    this.sim = new EffectSim(doc, { ...options, colorSteps: this.pixel > 0 ? doc.pixel.colors : options.colorSteps })
    this.object.name = `Effect: ${doc.name}`
    this.object.userData.effect = this
    for (const sim of this.sim.emitters) {
      const def = sim.def
      const array = new Float32Array(sim.capacity * INSTANCE_FLOATS)
      const buffer = new InstancedInterleavedBuffer(array, INSTANCE_FLOATS)
      buffer.setUsage(DynamicDrawUsage)
      const geometry = this.instancedGeometry(buffer)
      const brightness = this.pixel > 0 ? Math.min(1.15, Math.max(0.85, def.brightness)) : def.brightness
      const picture = def.render.picture && options.pictures ? options.pictures.picture(def.render.picture) : null
      const materialOptions: ParticleMaterialOptions = {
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
        picture: !!picture && picture.state !== 'error',
        palette: this.paletteOn,
        brightness,
        // Pixel art on a palette, or a picture in its own colors: drawn exactly (like sprites).
        exact: this.pixel > 0 && (this.paletteOn || (!!picture && !def.render.picture!.tint)),
      }
      const material = createParticleMaterial(materialOptions)
      const mesh = new Mesh(geometry, material)
      mesh.name = def.name
      mesh.frustumCulled = true
      mesh.renderOrder = def.render.order
      mesh.raycast = () => {}
      mesh.userData.effectPart = true
      // Big soft particles cost the most fill: the effects pass may draw them at half resolution.
      mesh.userData.effectHeavy = !def.render.picture && ['smoke', 'soft', 'glow', 'flame'].includes(def.render.shape) && sim.startSize[1] >= 0.35
      if (!sim.local) {
        // World-space particles: draw with an identity model matrix.
        mesh.matrixAutoUpdate = false
        mesh.matrixWorldAutoUpdate = false
        mesh.matrixWorld.copy(IDENTITY)
      }
      this.object.add(mesh)
      let ribbon: EmitterDraw['ribbon'] = null
      let pixelRibbon: PixelRibbon | null = null
      if (sim.trail && this.pixel > 0) pixelRibbon = this.makePixelRibbon(def, sim)
      else if (sim.trail) {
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
        pixelRibbon,
        // Pixel art has no bloom to glow through: keep colors near their drawn values.
        brightness,
        picture,
        pictureVersion: -1,
        materialOptions,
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
    this.syncPictures()
    if (doc.props.length && options.props !== false && this.pixel === 0) {
      this.props = new EffectProps(doc.props, options.size ?? 1, options.seed ?? 3)
      this.object.add(this.props.group)
    }
  }

  /** Logs, stones... (3D). */
  props: EffectProps | null = null

  private readonly pictures: EffectPictures | null = null
  private paletteOn = false
  private palette: PaletteEntry | null = null
  private paletteFixed: string[] | null = null
  private paletteVersion = -1
  /** Stepped motion (pixel.fps): the step last drawn. */
  private lastStep = -1
  private lastTime = -1

  /** Particles drawn bigger than simulated (thumbnails). */
  particleScale = 1

  private hidden: ReadonlySet<string> | null = null
  /** Parts not drawn (the effect workbench's hide and solo); they go on simulating, so chains still start. */
  setHiddenParts(names: ReadonlySet<string> | null): void {
    this.hidden = names && names.size ? names : null
    this.lastStep = -1
  }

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
    this.syncPictures()
    // Stepped motion (pixel.fps): particles keep where they were drawn until the next step, like hand-drawn frames.
    const fps = this.pixel > 0 ? this.doc.pixel.fps : undefined
    if (fps) {
      const time = this.sim.time
      const step = Math.floor(time * fps + 1e-9)
      if (step === this.lastStep && time >= this.lastTime && this.lastTime >= 0) {
        this.updateLight()
        return
      }
      this.lastStep = step
      this.lastTime = time
    }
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
      // A picture still loading shows nothing (never a wrong picture for a moment); hidden parts neither.
      const shown = n > 0 && !this.hidden?.has(sim.name)
      draw.mesh.visible = shown && (!draw.picture || draw.picture.state !== 'loading' || draw.picture.data !== null)
      if (draw.ribbon) draw.ribbon.mesh.visible = shown
      if (draw.pixelRibbon) draw.pixelRibbon.mesh.visible = shown
      if (!shown) continue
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
        out[w + 15] = d[o + 6]!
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
      if (draw.pixelRibbon) this.writePixelRibbon(draw)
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
        if (draw.pixelRibbon) draw.pixelRibbon.mesh.renderOrder = order - 1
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

  /** Pictures and the palette: take what has loaded or changed since the last frame. */
  private syncPictures(): void {
    for (const draw of this.draws) {
      const entry = draw.picture
      if (!entry || entry.version === draw.pictureVersion) continue
      draw.pictureVersion = entry.version
      if (entry.state === 'error') {
        // Missing or broken: the part draws its engine shape (made again without the picture).
        if (draw.materialOptions.picture) this.remakeMaterial(draw, { ...draw.materialOptions, picture: false, exact: this.pixel > 0 && this.paletteOn })
        continue
      }
      if (!draw.materialOptions.picture) this.remakeMaterial(draw, { ...draw.materialOptions, picture: true, exact: this.pixel > 0 && (this.paletteOn || !draw.sim.def.render.picture!.tint) })
      const data = entry.data
      const def = draw.sim.def
      const picture = def.render.picture!
      if (!data) continue
      setParticlePicture(draw.mesh.material, {
        texture: entry.texture(this.pixel > 0),
        columns: data.columns,
        rows: data.rows,
        frames: Math.min(data.frames, picture.frames ?? data.frames),
        frameWidth: data.frameWidth,
        frameHeight: data.frameHeight,
        play: PLAY_INDEX[picture.play],
        fps: pictureFps(picture, data),
        loop: picture.loop,
        repeats: def.render.frames,
        tint: picture.tint,
        referenceSize: pictureReferenceSize(def),
      })
    }
    if (this.paletteOn) {
      const version = this.palette ? this.palette.version : 0
      if (version !== this.paletteVersion) {
        this.paletteVersion = version
        const colors = this.palette ? this.palette.colors : this.paletteFixed
        for (const draw of this.draws) {
          setParticlePalette(draw.mesh.material, colors)
          if (draw.pixelRibbon) setParticlePalette(draw.pixelRibbon.mesh.material, colors)
        }
      }
    }
  }

  private remakeMaterial(draw: EmitterDraw, options: ParticleMaterialOptions): void {
    const before = draw.mesh.material
    const material = createParticleMaterial(options)
    material.uniforms.uPixel!.value.copy(before.uniforms.uPixel!.value)
    material.uniforms.uOwnLight!.value.copy(before.uniforms.uOwnLight!.value)
    draw.mesh.material = material
    draw.materialOptions = options
    before.dispose()
    this.paletteVersion = -1
  }

  /** The instanced pixels a pixel-art trail draws with (grows as trails get longer). */
  private makePixelRibbon(def: Emitter, sim: EmitterSim): PixelRibbon {
    const capacity = Math.max(64, Math.min(4096, sim.capacity * sim.trailPoints * 2))
    const array = new Float32Array(capacity * INSTANCE_FLOATS)
    const buffer = new InstancedInterleavedBuffer(array, INSTANCE_FLOATS)
    buffer.setUsage(DynamicDrawUsage)
    const geometry = this.instancedGeometry(buffer)
    const material = createParticleMaterial({
      shape: 'square',
      blend: def.render.blend,
      align: 'camera',
      stretch: 0,
      aspect: 1,
      lit: def.render.lit,
      soft: 0,
      frames: 1,
      flicker: 0,
      pixelsPerUnit: this.pixel,
      local: sim.local,
      palette: this.paletteOn,
      exact: this.paletteOn,
    })
    material.uniforms.uPixel!.value.set(1, this.pixel, 1)
    const mesh = new Mesh(geometry, material)
    mesh.name = `${def.name} trail`
    mesh.raycast = () => {}
    mesh.userData.effectPart = true
    mesh.renderOrder = def.render.order
    if (!sim.local) {
      mesh.matrixAutoUpdate = false
      mesh.matrixWorldAutoUpdate = false
      mesh.matrixWorld.copy(IDENTITY)
    }
    this.object.add(mesh)
    return { mesh, buffer, array, capacity }
  }

  private instancedGeometry(buffer: InstancedInterleavedBuffer): InstancedBufferGeometry {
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
    return geometry
  }

  /**
   * Pixel-art trails: each particle's path drawn as whole art pixels (a square
   * brush stepped one pixel at a time, narrowing by whole pixels toward the
   * tail; every pixel drawn once), so trails look drawn, never smeared.
   */
  private writePixelRibbon(draw: EmitterDraw): void {
    const ribbon = draw.pixelRibbon!
    const sim = draw.sim
    const trail = sim.trail!
    const points = sim.trailPoints
    const def = sim.def.render.trail!
    const ppu = this.pixel
    const width = def.width * this.sim.sizeScale * this.pixelSize
    const d = sim.data
    const lutColor = sim.trailColorLut ?? sim.colorLut
    const bright = draw.brightness
    const seen = _cells
    seen.clear()
    let count = 0
    let out = ribbon.array
    const emit = (cx: number, cy: number, z: number, r: number, g: number, b: number, a: number, life: number) => {
      const key = cx * 2097152 + cy
      if (seen.has(key)) return
      seen.add(key)
      if (count >= ribbon.capacity) {
        if (ribbon.capacity >= 65536) return
        this.growPixelRibbon(ribbon, ribbon.capacity * 2)
        out = ribbon.array
      }
      const w = count * INSTANCE_FLOATS
      out[w] = (cx + 0.5) / ppu
      out[w + 1] = (cy + 0.5) / ppu
      out[w + 2] = z
      out[w + 3] = 1 / ppu
      out[w + 4] = r
      out[w + 5] = g
      out[w + 6] = b
      out[w + 7] = a
      out[w + 8] = 0
      out[w + 9] = 0
      out[w + 10] = 0
      out[w + 11] = 0
      out[w + 12] = life
      out[w + 13] = 0.5
      out[w + 14] = -1e5
      out[w + 15] = 0
      count++
    }
    for (let i = 0; i < sim.count; i++) {
      const o = i * PARTICLE_STRIDE
      const life = d[o + 6]! / d[o + 7]!
      const alpha = lut(sim.opacityLut, life)
      const ci = Math.min(LUT_SIZE - 1, Math.max(0, life * (LUT_SIZE - 1))) | 0
      const r = lutColor[ci * 3]! * bright, g = lutColor[ci * 3 + 1]! * bright, b = lutColor[ci * 3 + 2]! * bright
      const base = i * points * 3
      for (let p = 0; p < points - 1; p++) {
        const t = base + p * 3
        const ax = trail[t]!, ay = trail[t + 1]!, az = trail[t + 2]!
        const bx = trail[t + 3]!, by = trail[t + 4]!
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * ppu))
        for (let s = 0; s < steps; s++) {
          const f = s / steps
          const taper = 1 - (p + f) / (points - 1)
          const x = ax + (bx - ax) * f
          const y = ay + (by - ay) * f
          const brush = Math.max(1, Math.round(width * taper * ppu))
          const cx0 = Math.floor(x * ppu) - ((brush - 1) >> 1)
          const cy0 = Math.floor(y * ppu) - ((brush - 1) >> 1)
          // Solid most of the way; only the tail breaks up (a pixel line with holes all along reads as noise).
          const fade = alpha * Math.min(1, taper * 2.5)
          for (let by2 = 0; by2 < brush; by2++) for (let bx2 = 0; bx2 < brush; bx2++) emit(cx0 + bx2, cy0 + by2, az, r, g, b, fade, life)
        }
      }
    }
    ribbon.mesh.geometry.instanceCount = count
    ribbon.buffer.clearUpdateRanges()
    ribbon.buffer.addUpdateRange(0, count * INSTANCE_FLOATS)
    ribbon.buffer.needsUpdate = true
    ribbon.mesh.geometry.boundingSphere!.copy(draw.mesh.geometry.boundingSphere!)
    ribbon.mesh.geometry.boundingSphere!.radius += def.length * 20
  }

  private growPixelRibbon(ribbon: PixelRibbon, capacity: number): void {
    const array = new Float32Array(capacity * INSTANCE_FLOATS)
    array.set(ribbon.array)
    const buffer = new InstancedInterleavedBuffer(array, INSTANCE_FLOATS)
    buffer.setUsage(DynamicDrawUsage)
    const old = ribbon.mesh.geometry
    ribbon.mesh.geometry = this.instancedGeometry(buffer)
    old.dispose()
    ribbon.array = array
    ribbon.buffer = buffer
    ribbon.capacity = capacity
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
      if (draw.pixelRibbon) out.push(draw.pixelRibbon.mesh)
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
      draw.pixelRibbon?.mesh.geometry.dispose()
      draw.pixelRibbon?.mesh.material.dispose()
    }
    this.light?.dispose()
    this.props?.dispose()
  }
}
