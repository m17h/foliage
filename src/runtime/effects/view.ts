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
import { curveTable, gradientStops, gradientTable, hexToLinear, lut, LUT_SIZE, recolorGradient } from '@shared/effects/curves'
import { paletteColors, PLAY_INDEX } from '@shared/effects/picture'
import { createParticleMaterial, createRibbonMaterial, createStripMaterial, INSTANCE_FLOATS, setParticlePalette, setParticlePicture, type ParticleMaterialOptions } from './material'
import { beamLayout, beamPoints, hash3, jagKey } from './beam'
import type { PlaneGround } from './plane'
import { EffectProps } from './props'
import { pictureFps, type EffectPictures, type PaletteEntry, type PictureEntry } from './pictures'
import { EffectSim, KIND_BEAM, KIND_PARTICLES, KIND_RIBBON, PARTICLE_STRIDE, RIBBON_STRIDE, type EmitterSim, type GroundFn, type SimOptions } from './sim'
import { createDistortMaterial, DISTORT_LAYER, registerDistortMesh, unregisterDistortMesh, type DistortInfo } from './distortion'
import { unpackCellColor } from './source'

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
  /** 2D side view: the solid ground (tiles, fixed objects). */
  plane?: PlaneGround | null
  /** 2D top-down: a fake height (particles land on the line they started on; depth spreads them over the ground). */
  height?: boolean
}

/** Where beams go: an object (followed as it moves) or a world point. */
export type BeamTarget = Object3D | Vector3

/** A strip of quads (beams and object trails drawn smooth), rebuilt each frame. */
interface Strip {
  mesh: Mesh<BufferGeometry, ShaderMaterial>
  positions: Float32Array
  colors: Float32Array
  edges: Float32Array
  index: Uint32Array
  verts: number
  indices: number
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
const _t = new Vector3()
const _toCam = new Vector3()
const _end = [0, 0, 0]
const _start = new Vector3()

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
  /** Beams and object trails drawn smooth. */
  strip: Strip | null
  /** Beams: width and colors along them. */
  widthLut: Float32Array | null
  lengthColorLut: Float32Array | null
  /** Bending parts: what the distortion pass reads (the mesh is drawn only there). */
  distort: DistortInfo | null
}

const _cell = new Float32Array(3)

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

/** How soft an object trail's edges are (as a beam's glow): a streak, not a cut-out band. */
const TRAIL_SOFT = 0.8
/** Smooth beams are drawn with at least this many pieces along them (width changes along a few long pieces would kink). */
const SMOOTH_PIECES = 24

/** Beams of one part drawn at once at most. */
const BEAMS_DRAWN = 16
let _beamPos = new Float32Array(64 * 3)
let _beamAlong = new Float32Array(64)
let _beamTaper = new Float32Array(64)
/** A line to draw: 8 floats a point (xyz, half width, rgba); trails' other edge (xyz a point). */
let _line = new Float32Array(64 * 8)
let _edgeLine = new Float32Array(64 * 3)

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
      // A picture made for pixel art only (`pixelOnly`) leaves smooth drawing to the part's engine shape.
      const pictured = def.render.picture && !(def.render.picture.pixelOnly && this.pixel === 0) ? def.render.picture : null
      const picture = pictured && options.pictures ? options.pictures.picture(pictured) : null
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
        ...(def.render.glsl ? { glsl: def.render.glsl } : {}),
        // Pixel art on a palette, or a picture in its own colors: drawn exactly (like sprites).
        exact: this.pixel > 0 && (this.paletteOn || (!!picture && !def.render.picture!.tint)),
      }
      // A part breaking the object's picture shows its pixels' own colors exactly in pixel art.
      if (def.shape.type === 'picture' && this.pixel > 0) materialOptions.exact = true
      const material = def.distort ? createDistortMaterial(def.distort) : createParticleMaterial(materialOptions)
      const mesh = new Mesh(geometry, material)
      mesh.name = def.name
      mesh.frustumCulled = true
      mesh.renderOrder = def.render.order
      mesh.raycast = () => {}
      mesh.userData.effectPart = true
      // Big soft particles cost the most fill: the effects pass may draw them at half resolution.
      mesh.userData.effectHeavy = !def.distort && !pictured && ['smoke', 'soft', 'glow', 'flame'].includes(def.render.shape) && sim.startSize[1] >= 0.35
      let distort: DistortInfo | null = null
      if (def.distort) {
        // Bending parts are drawn only by the distortion pass (their own layer, hidden from every other draw).
        distort = { active: false, settings: def.distort, pixelsPerUnit: this.pixel, center: new Vector3(), radius: 0 }
        mesh.userData.distort = distort
        mesh.layers.set(DISTORT_LAYER)
        mesh.visible = false
        registerDistortMesh(mesh)
      }
      if (!sim.local) {
        // World-space particles: draw with an identity model matrix.
        mesh.matrixAutoUpdate = false
        mesh.matrixWorldAutoUpdate = false
        mesh.matrixWorld.copy(IDENTITY)
      }
      this.object.add(mesh)
      let ribbon: EmitterDraw['ribbon'] = null
      let pixelRibbon: PixelRibbon | null = null
      let strip: Strip | null = null
      if (sim.kind !== KIND_PARTICLES) {
        // Beams and object trails: whole art pixels in pixel art, a soft strip otherwise; drawn in world space.
        mesh.visible = false
        if (this.pixel > 0) pixelRibbon = this.makePixelRibbon(def, sim, true)
        else strip = this.makeStrip(def, sim.kind === KIND_BEAM ? (def.beam?.glow ?? 0) : TRAIL_SOFT)
      } else if (sim.trail && this.pixel > 0) pixelRibbon = this.makePixelRibbon(def, sim)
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
        strip,
        widthLut: def.beam ? curveTable(def.beam.widthOverLength) : null,
        lengthColorLut: def.beam?.colorOverLength ? gradientTable(gradientStops(recolorGradient(def.beam.colorOverLength, this.sim.recolor)), this.sim.colorSteps) : null,
        distort,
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
    this.heightMode = !!environment.height
    return { matrix: parent.matrixWorld.elements, windX: environment.windX, windZ: environment.windZ, ground: environment.ground, plane: environment.plane ?? null, height: !!environment.height, target: this.targetPoint() }
  }

  /** Where its beams go (an object followed as it moves, or a world point); null: each beam's own `to`. */
  target: BeamTarget | null = null
  private readonly targetAt = [0, 0, 0]

  private targetPoint(): number[] | null {
    const target = this.target
    if (!target) return null
    if ((target as Object3D).isObject3D) {
      const object = target as Object3D
      if (!object.parent && object !== this.object) return null
      object.getWorldPosition(_t)
    } else _t.copy(target as Vector3)
    if (!(_t.x - _t.x === 0 && _t.y - _t.y === 0 && _t.z - _t.z === 0)) return null
    this.targetAt[0] = _t.x
    this.targetAt[1] = _t.y
    this.targetAt[2] = _t.z
    return this.targetAt
  }

  /** Top-down 2D with a fake height: the effect's depth (Z) is drawn as height on screen. */
  private heightMode = false
  private get depthShift(): number {
    return this.heightMode ? (this.doc.ground2d?.depth ?? 0.5) : 0
  }

  /** Art pixels per meter (0: smooth). */
  get pixelsPerUnit(): number {
    return this.pixel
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
    const shift = this.depthShift
    for (const draw of this.draws) {
      const sim = draw.sim
      if (sim.kind !== KIND_PARTICLES) {
        // Beams and object trails: drawn from the object to its target, or along the object's path.
        draw.mesh.geometry.instanceCount = 0
        draw.mesh.visible = false
        const drew = !this.hidden?.has(sim.name) && (sim.kind === KIND_BEAM ? this.writeBeams(draw, camera) : this.writeTrail(draw, camera))
        if (draw.strip) draw.strip.mesh.visible = drew
        if (draw.pixelRibbon) draw.pixelRibbon.mesh.visible = drew
        if (drew && _min.x <= _max.x) {
          const r = _min.distanceTo(_max) / 2
          if (!any) {
            this.bounds.center.addVectors(_min, _max).multiplyScalar(0.5)
            this.bounds.radius = r
            any = true
          } else this.bounds.union(new Sphere(_min.clone().add(_max).multiplyScalar(0.5), r))
        }
        _min.set(Infinity, Infinity, Infinity)
        _max.set(-Infinity, -Infinity, -Infinity)
        continue
      }
      const n = sim.count
      const geometry = draw.mesh.geometry
      geometry.instanceCount = n
      // A picture still loading shows nothing (never a wrong picture for a moment); hidden parts neither.
      const shown = n > 0 && !this.hidden?.has(sim.name)
      draw.mesh.visible = shown && (!draw.picture || draw.picture.state !== 'loading' || draw.picture.data !== null)
      if (draw.distort) {
        // Drawn by the distortion pass only.
        draw.mesh.visible = false
        draw.distort.active = shown
        const u = draw.mesh.material.uniforms
        u.uTime!.value = this.sim.time
        u.uStrength!.value = draw.distort.settings.strength * this.sim.sizeScale
      }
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
      // Top-down with a fake height: depth (Z, toward the camera is down the screen) shows as height.
      const zRef = sim.local ? 0 : parentMatrix.elements[14]!
      for (let k = 0; k < n; k++) {
        const i = order ? order[k]! : k
        const o = i * PARTICLE_STRIDE
        const life = d[o + 6]! / d[o + 7]!
        const x = d[o]!, z = d[o + 2]!
        const y = d[o + 1]! - (z - zRef) * shift
        const w = k * INSTANCE_FLOATS
        out[w] = x
        out[w + 1] = y
        out[w + 2] = z
        out[w + 3] = d[o + 8]! * lut(sizeLut, life) * sizeScale
        // Color from the gradient (and the per-particle variation), times brightness.
        const ci = Math.min(LUT_SIZE - 1, Math.max(0, life * (LUT_SIZE - 1))) | 0
        let r = colorLut[ci * 3]!, g = colorLut[ci * 3 + 1]!, b = colorLut[ci * 3 + 2]!
        // A piece of the object's picture: its own color (times the colors over life).
        if (d[o + 15]! >= 1 && unpackCellColor(d[o + 15]!, _cell)) {
          r *= _cell[0]!
          g *= _cell[1]!
          b *= _cell[2]!
        }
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
        out[w + 9] = d[o + 4]! - d[o + 5]! * shift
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
      if (draw.distort) {
        draw.distort.center.addVectors(_a, _b).multiplyScalar(0.5)
        draw.distort.radius = _a.distanceTo(_b) / 2 + maxSize / 2
      }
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
        if (draw.strip) draw.strip.mesh.renderOrder = order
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
    const shift = this.depthShift
    const zRef = sim.local ? 0 : (this.object.parent ?? this.object).matrixWorld.elements[14]!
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
        _a.set(trail[t]!, trail[t + 1]! - (trail[t + 2]! - zRef) * shift, trail[t + 2]!)
        const next = p < points - 1 ? t + 3 : t - 3
        _b.set(trail[next]!, trail[next + 1]! - (trail[next + 2]! - zRef) * shift, trail[next + 2]!)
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
        // A smaller effect (size under 1) never shrinks pixel art pictures below their own pixels (that would
        // drop pixels of the art); a bigger one grows them in whole steps, and size over life still shrinks them.
        referenceSize: pictureReferenceSize(def) * Math.min(1, this.sim.sizeScale),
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
  private makePixelRibbon(def: Emitter, sim: EmitterSim, world = false): PixelRibbon {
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
      local: sim.local && !world,
      palette: this.paletteOn,
      exact: this.paletteOn,
    })
    material.uniforms.uPixel!.value.set(1, this.pixel, 1)
    const mesh = new Mesh(geometry, material)
    mesh.name = `${def.name} trail`
    mesh.raycast = () => {}
    mesh.userData.effectPart = true
    mesh.renderOrder = def.render.order
    if (world) mesh.frustumCulled = false
    if (!sim.local || world) {
      mesh.matrixAutoUpdate = false
      mesh.matrixWorldAutoUpdate = false
      mesh.matrixWorld.copy(IDENTITY)
    }
    this.object.add(mesh)
    return { mesh, buffer, array, capacity }
  }

  /** A strip mesh for a beam or an object trail (smooth), in world space. */
  private makeStrip(def: Emitter, glow: number): Strip {
    const geometry = new BufferGeometry()
    const strip: Strip = {
      mesh: new Mesh(geometry, createStripMaterial(def.render.blend, glow)),
      positions: new Float32Array(0),
      colors: new Float32Array(0),
      edges: new Float32Array(0),
      index: new Uint32Array(0),
      verts: 0,
      indices: 0,
    }
    this.growStrip(strip, 256, 768)
    const mesh = strip.mesh
    mesh.name = `${def.name} ${def.beam ? 'beam' : 'trail'}`
    mesh.raycast = () => {}
    mesh.userData.effectPart = true
    mesh.renderOrder = def.render.order
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    mesh.matrixWorldAutoUpdate = false
    mesh.matrixWorld.copy(IDENTITY)
    this.object.add(mesh)
    return strip
  }

  private growStrip(strip: Strip, verts: number, indices: number): void {
    if (strip.positions.length >= verts * 3 && strip.index.length >= indices) return
    const v = Math.max(verts, (strip.positions.length / 3) * 2)
    const n = Math.max(indices, strip.index.length * 2)
    const positions = new Float32Array(v * 3)
    const colors = new Float32Array(v * 4)
    const edges = new Float32Array(v)
    const index = new Uint32Array(n)
    positions.set(strip.positions)
    colors.set(strip.colors)
    edges.set(strip.edges)
    index.set(strip.index)
    Object.assign(strip, { positions, colors, edges, index })
    const geometry = strip.mesh.geometry
    geometry.setAttribute('position', new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage))
    geometry.setAttribute('color4', new BufferAttribute(colors, 4).setUsage(DynamicDrawUsage))
    geometry.setAttribute('edge', new BufferAttribute(edges, 1).setUsage(DynamicDrawUsage))
    geometry.setIndex(new BufferAttribute(index, 1).setUsage(DynamicDrawUsage))
    geometry.boundingSphere = new Sphere(new Vector3(), 1e6)
  }

  /** Adds a vertex pair to a strip: (ax..) one side, (bx..) the other, both with one color. */
  private stripPair(strip: Strip, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, g: number, b: number, a: number, join: boolean, edgeA = -1, edgeB = 1): void {
    this.growStrip(strip, strip.verts + 2, strip.indices + 6)
    const v = strip.verts
    const pos = strip.positions
    const col = strip.colors
    pos[v * 3] = ax
    pos[v * 3 + 1] = ay
    pos[v * 3 + 2] = az
    pos[v * 3 + 3] = bx
    pos[v * 3 + 4] = by
    pos[v * 3 + 5] = bz
    for (let s = 0; s < 2; s++) {
      const c = (v + s) * 4
      col[c] = r
      col[c + 1] = g
      col[c + 2] = b
      col[c + 3] = a
    }
    strip.edges[v] = edgeA
    strip.edges[v + 1] = edgeB
    if (join && v >= 2) {
      const i = strip.indices
      const idx = strip.index
      idx[i] = v - 2
      idx[i + 1] = v - 1
      idx[i + 2] = v
      idx[i + 3] = v - 1
      idx[i + 4] = v + 1
      idx[i + 5] = v
      strip.indices += 6
    }
    strip.verts += 2
    for (const [x, y, z] of [[ax, ay, az], [bx, by, bz]] as const) {
      if (x < _min.x) _min.x = x
      if (y < _min.y) _min.y = y
      if (z < _min.z) _min.z = z
      if (x > _max.x) _max.x = x
      if (y > _max.y) _max.y = y
      if (z > _max.z) _max.z = z
    }
  }

  private finishStrip(strip: Strip): void {
    const geometry = strip.mesh.geometry
    for (const [name, size] of [['position', 3], ['color4', 4], ['edge', 1]] as const) {
      const attribute = geometry.getAttribute(name) as BufferAttribute
      attribute.clearUpdateRanges()
      attribute.addUpdateRange(0, strip.verts * size)
      attribute.needsUpdate = true
    }
    const index = geometry.getIndex()!
    index.clearUpdateRanges()
    index.addUpdateRange(0, strip.indices)
    index.needsUpdate = true
    geometry.setDrawRange(0, strip.indices)
  }

  /**
   * A camera-facing line of the strip through `count` points (pos xyz, half width, rgba each, 8 floats):
   * each point widened across its direction and the view.
   */
  private stripLine(strip: Strip, line: Float32Array, count: number, camera: Camera, ortho: boolean): void {
    for (let p = 0; p < count; p++) {
      const o = p * 8
      _a.set(line[o]!, line[o + 1]!, line[o + 2]!)
      const q = p < count - 1 ? o + 8 : o - 8
      _b.set(line[q]!, line[q + 1]!, line[q + 2]!)
      if (p === count - 1) _b.subVectors(_a, _b.sub(_a))
      _side.subVectors(_b, _a)
      if (ortho) _toCam.copy(_forward).negate()
      else _toCam.subVectors(_camera, _a)
      _side.cross(_toCam)
      const len = _side.length()
      if (len > 1e-9) _side.multiplyScalar(1 / len)
      else _side.set(0, 0, 0)
      const hw = line[o + 3]!
      this.stripPair(strip, _a.x + _side.x * hw, _a.y + _side.y * hw, _a.z + _side.z * hw, _a.x - _side.x * hw, _a.y - _side.y * hw, _a.z - _side.z * hw, line[o + 4]!, line[o + 5]!, line[o + 6]!, line[o + 7]!, p > 0)
    }
    void camera
  }

  // --- pixel cells (pixel-art beams and trails) --------------------------------------------------

  private cellRibbon: PixelRibbon | null = null
  private cellCount = 0

  private cellsBegin(ribbon: PixelRibbon): void {
    _cells.clear()
    this.cellRibbon = ribbon
    this.cellCount = 0
  }

  /** One art pixel (each drawn once a frame: the first color it gets stays). */
  private cell(cx: number, cy: number, z: number, r: number, g: number, b: number, a: number, life: number): void {
    const ribbon = this.cellRibbon!
    const key = cx * 2097152 + cy
    if (_cells.has(key) || !(a > 0.004)) return
    _cells.add(key)
    if (this.cellCount >= ribbon.capacity) {
      if (ribbon.capacity >= 65536) return
      this.growPixelRibbon(ribbon, ribbon.capacity * 2)
    }
    const ppu = this.pixel
    const out = ribbon.array
    const w = this.cellCount * INSTANCE_FLOATS
    const x = (cx + 0.5) / ppu
    const y = (cy + 0.5) / ppu
    out[w] = x
    out[w + 1] = y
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
    this.cellCount++
    if (x < _min.x) _min.x = x
    if (y < _min.y) _min.y = y
    if (z < _min.z) _min.z = z
    if (x > _max.x) _max.x = x
    if (y > _max.y) _max.y = y
    if (z > _max.z) _max.z = z
  }

  private cellsEnd(): boolean {
    const ribbon = this.cellRibbon!
    ribbon.mesh.geometry.instanceCount = this.cellCount
    ribbon.buffer.clearUpdateRanges()
    ribbon.buffer.addUpdateRange(0, this.cellCount * INSTANCE_FLOATS)
    ribbon.buffer.needsUpdate = true
    ribbon.mesh.geometry.boundingSphere!.set(new Vector3(), 1e6)
    this.cellRibbon = null
    return this.cellCount > 0
  }

  /**
   * A line of art pixels through `count` points (8 floats each: xyz, half width, rgba), stepped one pixel at a
   * time with a square brush of whole pixels (never under one); `grow` widens the brush by that many pixels on
   * each side and `dim` darkens it (a pixel-art glow: a darker rim around the core).
   */
  private cellLine(line: Float32Array, count: number, life: number, grow = 0, dim = 1): void {
    const ppu = this.pixel
    for (let p = 0; p < count - 1; p++) {
      const o = p * 8
      const q = o + 8
      const ax = line[o]!, ay = line[o + 1]!, z = line[o + 2]!
      const bx = line[q]!, by = line[q + 1]!
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * ppu))
      for (let s = 0; s <= (p === count - 2 ? steps : steps - 1); s++) {
        const f = s / steps
        const hw = line[o + 3]! + (line[q + 3]! - line[o + 3]!) * f
        if (!(hw > 0)) continue
        const a = line[o + 7]! + (line[q + 7]! - line[o + 7]!) * f
        const r = (line[o + 4]! + (line[q + 4]! - line[o + 4]!) * f) * dim
        const g = (line[o + 5]! + (line[q + 5]! - line[o + 5]!) * f) * dim
        const b = (line[o + 6]! + (line[q + 6]! - line[o + 6]!) * f) * dim
        const brush = Math.max(1, Math.round(hw * 2 * ppu)) + grow * 2
        const x = ax + (bx - ax) * f
        const y = ay + (by - ay) * f
        const cx0 = Math.floor(x * ppu) - ((brush - 1) >> 1)
        const cy0 = Math.floor(y * ppu) - ((brush - 1) >> 1)
        for (let j = 0; j < brush; j++) for (let i = 0; i < brush; i++) this.cell(cx0 + i, cy0 + j, z, r, g, b, a, life)
      }
    }
  }

  // --- beams ----------------------------------------------------------------------------------

  /** The beams of a beam part: from where each starts on the object to the target, jagged and forked. */
  private writeBeams(draw: EmitterDraw, camera: Camera): boolean {
    const sim = draw.sim
    const beam = sim.def.beam!
    const n = Math.min(sim.count, BEAMS_DRAWN)
    if (draw.strip) draw.strip.verts = draw.strip.indices = 0
    if (draw.pixelRibbon) this.cellsBegin(draw.pixelRibbon)
    if (n > 0) {
      const layout = beamLayout(beam)
      if (_beamPos.length < layout.total * 3) {
        _beamPos = new Float32Array(layout.total * 3)
        _beamAlong = new Float32Array(layout.total)
        _beamTaper = new Float32Array(layout.total)
      }
      if (_line.length < layout.total * 8) _line = new Float32Array(layout.total * 8)
      const index = this.sim.emitters.indexOf(sim)
      this.sim.beamEnd(index, _end)
      const parent = (this.object.parent ?? this.object).matrixWorld
      const d = sim.data
      const bright = draw.brightness
      const widthLut = draw.widthLut!
      const along = draw.lengthColorLut
      const ortho = (camera as { isOrthographicCamera?: boolean }).isOrthographicCamera === true
      const sizeScale = this.pixelSize * this.particleScale
      const glow = beam.glow
      for (let i = 0; i < n; i++) {
        const o = i * PARTICLE_STRIDE
        const lived = d[o + 6]!
        const life = lived / d[o + 7]!
        _start.set(d[o]!, d[o + 1]!, d[o + 2]!).applyMatrix4(parent)
        const seed = (d[o + 11]! * 2147483647) | 0
        const reach = beam.grow > 0 ? Math.min(1, lived / beam.grow) : 1
        const key = jagKey(lived, beam.rejag)
        beamPoints(beam, seed, key, [_start.x, _start.y, _start.z], _end, reach, this.sim.sizeScale, _beamPos, _beamAlong, _beamTaper)
        const ci = Math.min(LUT_SIZE - 1, Math.max(0, life * (LUT_SIZE - 1))) | 0
        const lr = sim.colorLut[ci * 3]!, lg = sim.colorLut[ci * 3 + 1]!, lb = sim.colorLut[ci * 3 + 2]!
        // Twinkle: some of its jagged shapes are dimmer (lightning stutters).
        const twinkle = sim.def.flicker > 0 ? 1 - sim.def.flicker * hash3(seed, key, 977) : 1
        const alpha = lut(sim.opacityLut, life) * twinkle
        // Width: the part's size over life; the glow widens the strip around the core.
        const width = d[o + 8]! * lut(sim.sizeLut, life) * sizeScale
        const lines: [number, number][] = [[0, layout.main]]
        for (let b = 0; b < layout.branches; b++) lines.push([layout.main + b * layout.branchPoints, layout.branchPoints])
        // Smooth: a few long pieces are cut finer, so width changing along them stays smooth.
        const pieces = draw.strip ? Math.max(1, Math.ceil(SMOOTH_PIECES / beam.segments)) : 1
        // Pixel art: the glow is a rim around the core in the cool end of its colors (hot core to cool edge).
        const rim = !draw.strip && glow > 0 ? Math.max(1, Math.round(width * this.pixel * glow * 0.25)) : 0
        const er = sim.colorLut[(LUT_SIZE - 1) * 3]!, eg = sim.colorLut[(LUT_SIZE - 1) * 3 + 1]!, eb = sim.colorLut[(LUT_SIZE - 1) * 3 + 2]!
        for (const pass of rim ? [0, 1] : [0]) {
          for (const [first, count] of lines) {
            let m = 0
            for (let p = 0; p < count; p++) {
              const steps = p < count - 1 ? pieces : 1
              for (let s = 0; s < steps; s++) {
                const f = s / steps
                const k = first + p
                const k2 = p < count - 1 ? k + 1 : k
                const t = _beamAlong[k]! + (_beamAlong[k2]! - _beamAlong[k]!) * f
                const taper = _beamTaper[k]! + (_beamTaper[k2]! - _beamTaper[k]!) * f
                const w = (width / 2) * lut(widthLut, t) * taper
                let r = pass ? er : lr, g = pass ? eg : lg, b = pass ? eb : lb
                if (along && !pass) {
                  const ai = Math.min(LUT_SIZE - 1, Math.max(0, t * (LUT_SIZE - 1))) | 0
                  r *= along[ai * 3]!
                  g *= along[ai * 3 + 1]!
                  b *= along[ai * 3 + 2]!
                }
                const q = m * 8
                if (_line.length < q + 8) {
                  const grown = new Float32Array((m + 1) * 16)
                  grown.set(_line)
                  _line = grown
                }
                _line[q] = _beamPos[k * 3]! + (_beamPos[k2 * 3]! - _beamPos[k * 3]!) * f
                _line[q + 1] = _beamPos[k * 3 + 1]! + (_beamPos[k2 * 3 + 1]! - _beamPos[k * 3 + 1]!) * f
                _line[q + 2] = _beamPos[k * 3 + 2]! + (_beamPos[k2 * 3 + 2]! - _beamPos[k * 3 + 2]!) * f
                _line[q + 3] = draw.strip ? w * (1 + glow) : w
                _line[q + 4] = r * bright
                _line[q + 5] = g * bright
                _line[q + 6] = b * bright
                _line[q + 7] = alpha
                m++
              }
            }
            if (draw.strip) this.stripLine(draw.strip, _line, m, camera, ortho)
            // The rim goes after the core, so the core keeps its pixels.
            else this.cellLine(_line, m, life, pass ? rim : 0)
          }
        }
      }
    }
    if (draw.strip) {
      this.finishStrip(draw.strip)
      return draw.strip.indices > 0
    }
    return draw.pixelRibbon ? this.cellsEnd() : false
  }

  // --- object trails ----------------------------------------------------------------------------

  /** An object trail: the path the object took, its colors, fade and width along it from the object to its end. */
  private writeTrail(draw: EmitterDraw, camera: Camera): boolean {
    const sim = draw.sim
    const def = sim.def.ribbon!
    const samples = sim.ribbon!
    const count = sim.ribbonCount
    if (draw.strip) draw.strip.verts = draw.strip.indices = 0
    if (draw.pixelRibbon) this.cellsBegin(draw.pixelRibbon)
    if (count >= 2) {
      const now = this.sim.time
      const S = RIBBON_STRIDE
      // The points kept, the last cut at the trail's exact length (so its end shrinks smoothly), smoothed in 3D.
      const kept: number[] = []
      for (let k = 0; k < count; k++) {
        const o = k * S
        const lived = now - samples[o + 6]!
        if (lived <= def.length || k === 0) {
          for (let j = 0; j < 6; j++) kept.push(samples[o + j]!)
          kept.push(Math.min(1, Math.max(0, lived / def.length)))
          continue
        }
        const p = (k - 1) * S
        const before = now - samples[p + 6]!
        const f = Math.max(0, Math.min(1, (def.length - before) / Math.max(1e-6, lived - before)))
        for (let j = 0; j < 6; j++) kept.push(samples[p + j]! + (samples[o + j]! - samples[p + j]!) * f)
        kept.push(1)
        break
      }
      const points = kept.length / 7
      const smooth = draw.strip ? 3 : 1
      const total = (points - 1) * smooth + 1
      if (_line.length < total * 8) _line = new Float32Array(total * 8)
      if (_edgeLine.length < total * 3) _edgeLine = new Float32Array(total * 3)
      const width = rangeMid(sim.def.size) * this.sim.sizeScale * this.pixelSize * this.particleScale
      const bright = draw.brightness
      let m = 0
      for (let k = 0; k < points - 1; k++) {
        for (let s = 0; s < smooth; s++) {
          const f = s / smooth
          this.trailPoint(kept, points, k, f, width, bright, sim, m)
          m++
        }
      }
      this.trailPoint(kept, points, points - 2, 1, width, bright, sim, m)
      m++
      if (draw.strip) {
        if (def.edge) {
          for (let p = 0; p < m; p++) {
            const q = p * 8
            // The blade's tip is the bright edge; it fades toward the hand (a crescent, as swings are drawn).
            this.stripPair(draw.strip, _line[q]!, _line[q + 1]!, _line[q + 2]!, _edgeLine[p * 3]!, _edgeLine[p * 3 + 1]!, _edgeLine[p * 3 + 2]!, _line[q + 4]!, _line[q + 5]!, _line[q + 6]!, _line[q + 7]!, p > 0, 1, 0)
          }
        } else {
          const ortho = (camera as { isOrthographicCamera?: boolean }).isOrthographicCamera === true
          this.stripLine(draw.strip, _line, m, camera, ortho)
        }
      } else if (def.edge) {
        this.solidTrail(m)
        // A band in pixel art: a line of pixels from the point to the edge, at every pixel step along the path.
        const ppu = this.pixel
        for (let p = 0; p < m - 1; p++) {
          const q = p * 8
          const steps = Math.max(1, Math.ceil(Math.max(Math.hypot(_line[q + 8]! - _line[q]!, _line[q + 9]! - _line[q + 1]!), Math.hypot(_edgeLine[p * 3 + 3]! - _edgeLine[p * 3]!, _edgeLine[p * 3 + 4]! - _edgeLine[p * 3 + 1]!)) * ppu))
          for (let s = 0; s <= steps; s++) {
            const f = s / steps
            const ax = _line[q]! + (_line[q + 8]! - _line[q]!) * f
            const ay = _line[q + 1]! + (_line[q + 9]! - _line[q + 1]!) * f
            const ex = _edgeLine[p * 3]! + (_edgeLine[p * 3 + 3]! - _edgeLine[p * 3]!) * f
            const ey = _edgeLine[p * 3 + 1]! + (_edgeLine[p * 3 + 4]! - _edgeLine[p * 3 + 1]!) * f
            const a = _line[q + 7]! + (_line[q + 15]! - _line[q + 7]!) * f
            const across = Math.max(1, Math.ceil(Math.hypot(ex - ax, ey - ay) * ppu))
            for (let j = 0; j <= across; j++) {
              const g = j / across
              this.cell(Math.floor((ax + (ex - ax) * g) * ppu), Math.floor((ay + (ey - ay) * g) * ppu), _line[q + 2]!, _line[q + 4]!, _line[q + 5]!, _line[q + 6]!, a, 0)
            }
          }
        }
      } else {
        this.solidTrail(m)
        this.cellLine(_line, m, 0)
      }
    }
    if (draw.strip) {
      this.finishStrip(draw.strip)
      return draw.strip.indices > 0
    }
    return draw.pixelRibbon ? this.cellsEnd() : false
  }

  /**
   * Pixel art has no see-through pixels, only dithered ones: a trail stays solid most of its length and
   * breaks up only where it is nearly faded (as pixel-art trails of particles do).
   */
  private solidTrail(count: number): void {
    for (let p = 0; p < count; p++) _line[p * 8 + 7] = Math.min(1, Math.max(0, (_line[p * 8 + 7]! - 0.04) * 2.5))
  }

  /** Point `m` of a trail's line: between kept points k and k + 1 at f (Catmull-Rom), with its color, fade and width along. */
  private trailPoint(kept: number[], points: number, k: number, f: number, width: number, bright: number, sim: EmitterSim, m: number): void {
    const at = (i: number, j: number) => kept[Math.max(0, Math.min(points - 1, i)) * 7 + j]!
    const cr = (j: number) => {
      const p0 = at(k - 1, j), p1 = at(k, j), p2 = at(k + 1, j), p3 = at(k + 2, j)
      const f2 = f * f, f3 = f2 * f
      return 0.5 * (2 * p1 + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f2 + (-p0 + 3 * p1 - 3 * p2 + p3) * f3)
    }
    const life = at(k, 6) + (at(k + 1, 6) - at(k, 6)) * f
    const q = m * 8
    if (_line.length < q + 8) {
      const grown = new Float32Array((m + 1) * 16)
      grown.set(_line)
      _line = grown
    }
    if (_edgeLine.length < m * 3 + 3) {
      const grown = new Float32Array((m + 1) * 6)
      grown.set(_edgeLine)
      _edgeLine = grown
    }
    _line[q] = cr(0)
    _line[q + 1] = cr(1)
    _line[q + 2] = cr(2)
    _edgeLine[m * 3] = cr(3)
    _edgeLine[m * 3 + 1] = cr(4)
    _edgeLine[m * 3 + 2] = cr(5)
    const ci = Math.min(LUT_SIZE - 1, Math.max(0, life * (LUT_SIZE - 1))) | 0
    _line[q + 3] = (width / 2) * lut(sim.sizeLut, life)
    _line[q + 4] = sim.colorLut[ci * 3]! * bright
    _line[q + 5] = sim.colorLut[ci * 3 + 1]! * bright
    _line[q + 6] = sim.colorLut[ci * 3 + 2]! * bright
    _line[q + 7] = lut(sim.opacityLut, life)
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
    const shift = this.depthShift
    const zRef = sim.local ? 0 : (this.object.parent ?? this.object).matrixWorld.elements[14]!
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
        const ax = trail[t]!, az = trail[t + 2]!, ay = trail[t + 1]! - (az - zRef) * shift
        const bx = trail[t + 3]!, by = trail[t + 4]! - (trail[t + 5]! - zRef) * shift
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
      // Bending parts are drawn by the distortion pass only.
      if (!draw.distort) out.push(draw.mesh)
      if (draw.ribbon) out.push(draw.ribbon.mesh)
      if (draw.pixelRibbon) out.push(draw.pixelRibbon.mesh)
      if (draw.strip) out.push(draw.strip.mesh)
    }
    return out
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.object.removeFromParent()
    for (const draw of this.draws) {
      if (draw.distort) {
        draw.distort.active = false
        unregisterDistortMesh(draw.mesh)
      }
      draw.mesh.geometry.dispose()
      draw.mesh.material.dispose()
      draw.ribbon?.mesh.geometry.dispose()
      draw.ribbon?.mesh.material.dispose()
      draw.pixelRibbon?.mesh.geometry.dispose()
      draw.pixelRibbon?.mesh.material.dispose()
      draw.strip?.mesh.geometry.dispose()
      draw.strip?.mesh.material.dispose()
    }
    this.light?.dispose()
    this.props?.dispose()
  }
}
