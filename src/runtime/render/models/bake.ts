/**
 * Off-screen rendering of a model in any pose, from any view, into raw
 * buffers: the GPU side of turning 3D animations into pixel art (see
 * `resolve.ts` for the CPU side, and the README of this folder).
 *
 *   const baker = new ModelBaker()
 *   const buffers = baker.render(template, {
 *     clip: 'Walk', time: 0.25,
 *     view: { facing: 45, pitch: 30, pixelsPerUnit: 32 },
 *     width: 64, height: 64, samples: 4,
 *   })
 *   // buffers.ids / normalDepth / lightRest / albedo / lit at 256 x 256 (64 x 4)
 *   const frame = resolveModelBuffers(buffers)   // 64 x 64, mode per cell
 *
 * Every pass is rendered at `samples`× the output size with no anti-aliasing
 * (MSAA would blend ids) and read back immediately; the pixel decisions
 * (coverage, mode downsample, bands, outlines) belong on the CPU, where they
 * are deterministic and testable. Same request, same pixels: nothing depends
 * on time, randomness or previous calls (shadows are off).
 *
 * Passes (rows top to bottom, x right; `width` x `height` are SAMPLE pixels):
 *   ids          Uint8 RGBA: R material id (1-based, see `materials`; 0 empty),
 *                G part id (1-based, see `parts`: bones, or meshes), B flags
 *                (per part, from the request), A 255 where covered
 *   normalDepth  Float32 RGBA: view-space normal (x right, y up, z toward the
 *                camera) and linear depth in meters from the camera plane
 *                (0 where empty)
 *   lightRest    Float32 RGBA: R continuous light L in 0..1 (light fixed in
 *                camera space, not banded), GBA the surface point's REST-pose
 *                position in model space (matches surfaces across frames)
 *   albedo       Uint8 RGBA sRGB: unlit base color (factor x texture x vertex
 *                color), alpha 255 where covered
 *   lit          Uint8 RGBA sRGB: the engine's own look (PBR, tone mapped),
 *                for previews and thumbnails
 */
import {
  AmbientLight,
  AnimationMixer,
  Color,
  DirectionalLight,
  FloatType,
  Group,
  LoopOnce,
  Matrix4,
  MeshBasicMaterial,
  NearestFilter,
  NeutralToneMapping,
  NoToneMapping,
  OrthographicCamera,
  PerspectiveCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
  Float32BufferAttribute,
  PropertyBinding,
  type BufferGeometry,
  type Material,
  type Mesh,
  type Object3D,
  type SkinnedMesh,
  type Texture,
} from 'three'
import type { ModelAnchor } from '@shared/scene'
import { createEnvironment, ENVIRONMENT_INTENSITY } from '../look'
import { bakeCamera, type BakeCameraSetup, type BakeView } from './bake-camera'
import { modelFit, type ModelFit } from './fit'
import { sanitizeName } from './gltf-info'
import { CloakChain } from './cloak'
import { HeldBlade } from './grip'
import type { ModelTemplate } from './template'

export type BakePass = 'ids' | 'normalDepth' | 'lightRest' | 'albedo' | 'lit'
export const ALL_BAKE_PASSES: readonly BakePass[] = ['ids', 'normalDepth', 'lightRest', 'albedo', 'lit']

export interface BakeLighting {
  /** Direction TOWARD the light in camera space (x right, y up, z toward the camera). Default top-left-front. */
  direction?: [number, number, number]
  /** `lightRest` pass: L = saturate(shade * strength + ambient). Defaults 1 and 0.15. */
  strength?: number
  ambient?: number
  /** Softer shading: 0.5 * dot + 0.5 instead of dot. Default false. */
  halfLambert?: boolean
  /** `lit` pass: sun intensity (2.2), ambient light intensity (0.6), the engine's studio reflections (true). */
  sun?: number
  ambientLight?: number
  environment?: boolean
}

export interface BakeParts {
  /** Part ids per bone (skinned vertices take their strongest bone) or per mesh. Default 'bone' when the model has a skeleton. */
  by?: 'bone' | 'mesh'
  /** Group bones (or meshes) under one part name: { arm: ['UpperArm.L', 'LowerArm.L'] }. Unlisted bones inherit their nearest listed ancestor's group. */
  groups?: Record<string, readonly string[]>
  /** Flag bits per part name (written to the B channel of `ids`). */
  flags?: Record<string, number>
}

export interface BakeRequest {
  /** Clip to pose; null or '' shows the rest pose. */
  clip?: string | null
  /** Seconds into the clip (clamped to its duration). */
  time?: number
  /** Remove horizontal root motion (as the game does by default). Default true. */
  inPlace?: boolean
  /**
   * Poses the copy yourself instead of `clip` / `time` (a blended pose from an
   * animation stack): called with the copy's root in its rest pose. Bakes that
   * don't set it are unchanged.
   */
  pose?: (instance: Object3D) => void
  view: BakeView
  /** Output size in pixels (buffers are `samples`× larger). */
  width: number
  height: number
  /** Supersampling factor per axis, 1..8. Default 4 (16 samples per output pixel). */
  samples?: number
  /** Passes to render. Default all. */
  passes?: readonly BakePass[]
  /** The component's placement options (as entities show the model). Default: as authored. */
  placement?: { height?: number; anchor?: ModelAnchor }
  lighting?: BakeLighting
  parts?: BakeParts
  /** Bones or nodes to project to output pixels (attachment points). */
  points?: readonly string[]
}

export interface BakePoint {
  /** Output pixels from the top-left (fractional). */
  x: number
  y: number
  /** Meters from the camera plane. */
  depth: number
}

export interface ModelBuffers {
  /** Sample resolution (output size x samples). */
  width: number
  height: number
  samples: number
  outputWidth: number
  outputHeight: number
  ids: Uint8Array | null
  normalDepth: Float32Array | null
  lightRest: Float32Array | null
  albedo: Uint8Array | null
  lit: Uint8Array | null
  /** Material names by id - 1. */
  materials: string[]
  /** Part names by id - 1. */
  parts: string[]
  /** Requested attachment points (missing names are left out). */
  points: Record<string, BakePoint>
  /**
   * Where the skeleton root would be (as authored, before in-place
   * removal) relative to the clip's first frame, in placed model space
   * (meters, front = +Z), and that offset in output pixels for this view.
   */
  rootMotion: [number, number, number]
  rootMotionPixels: [number, number]
  /** Camera used (frustum in meters, pivot at the target). */
  camera: BakeCameraSetup
  /** Milliseconds spent (render + read back). */
  ms: number
}

/** Toward the light, camera space: from the top left and well in front, so faces toward the camera stay readable at any pitch. */
const DEFAULT_LIGHT: [number, number, number] = [-0.4, 0.45, 0.8]

// --- pass shader ------------------------------------------------------------------------

const passVertex = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
attribute float bakePart;
uniform mat4 uRestMatrix;
flat varying float vPart;
varying vec3 vRest;
varying vec3 vViewNormal;
varying float vDepth;
void main() {
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  vRest = ( uRestMatrix * vec4( transformed, 1.0 ) ).xyz;
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vViewNormal = transformedNormal;
  vDepth = - mvPosition.z;
  vPart = bakePart;
}
`

const passFragment = /* glsl */ `
uniform int uPass;
uniform float uMaterial;
uniform float uFlags;
uniform vec3 uLightDir;
uniform float uStrength;
uniform float uAmbient;
uniform float uHalfLambert;
flat varying float vPart;
varying vec3 vRest;
varying vec3 vViewNormal;
varying float vDepth;
void main() {
  vec3 n = normalize( vViewNormal );
  if ( ! gl_FrontFacing ) n = - n;
  if ( uPass == 0 ) {
    gl_FragColor = vec4( uMaterial / 255.0, vPart / 255.0, uFlags / 255.0, 1.0 );
  } else if ( uPass == 1 ) {
    gl_FragColor = vec4( n, vDepth );
  } else {
    float d = dot( n, uLightDir );
    float shade = uHalfLambert > 0.5 ? 0.5 * d + 0.5 : max( d, 0.0 );
    gl_FragColor = vec4( clamp( shade * uStrength + uAmbient, 0.0, 1.0 ), vRest );
  }
}
`

interface MeshEntry {
  mesh: Mesh
  original: Material | Material[]
  /** Model-space rest matrix of the mesh (for the rest-position channel). */
  rest: Matrix4
  pass: ShaderMaterial[]
  albedo: Material | Material[]
  materialIds: number[]
}

interface Prepared {
  template: ModelTemplate
  root: Group
  pivot: Group
  instance: Object3D
  mixer: AnimationMixer
  meshes: MeshEntry[]
  materials: string[]
  partsKey: string
  parts: string[]
  /** Rest transforms of every node, kept once a `pose` hook moved them (restored before the next bake). */
  rest?: { object: Object3D; values: number[] }[]
  /** A cloak hanging toward the ground in every pose (models with `cloak_01`... bones). */
  cloak?: CloakChain | null
  /** The built-in hero's sword kept pointing down in clips for empty hands. */
  grip?: HeldBlade | null
}

const _v = new Vector3()
const _m = new Matrix4()
const _color = new Color()

export interface ModelBakerOptions {
  /** Draw with this renderer instead of creating one (it must not be antialiased; its state is restored). */
  renderer?: WebGLRenderer
}

/**
 * Renders models off-screen. One baker owns one WebGL context (or borrows
 * one); reuse it for many frames. Not thread-safe; render calls are
 * synchronous.
 */
export class ModelBaker {
  readonly renderer: WebGLRenderer
  private readonly ownsRenderer: boolean
  private readonly scene = new Scene()
  private readonly ambient = new AmbientLight(0xffffff, 0.6)
  private readonly sun = new DirectionalLight(0xffffff, 2.2)
  private readonly ortho = new OrthographicCamera()
  private readonly perspective = new PerspectiveCamera()
  private readonly prepared = new WeakMap<ModelTemplate, Prepared>()
  private floatTarget: WebGLRenderTarget | null = null
  private environment: { texture: Texture; dispose(): void } | null = null
  private disposed = false

  constructor(options: ModelBakerOptions = {}) {
    if (options.renderer) {
      this.renderer = options.renderer
      this.ownsRenderer = false
    } else {
      const canvas: HTMLCanvasElement | OffscreenCanvas =
        typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(64, 64) : document.createElement('canvas')
      this.renderer = new WebGLRenderer({
        canvas: canvas as HTMLCanvasElement,
        antialias: false,
        alpha: true,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      })
      this.renderer.setPixelRatio(1)
      this.ownsRenderer = true
    }
    this.scene.add(this.ambient, this.sun, this.sun.target)
  }

  /** Renders one pose and view. Throws only for invalid requests (no WebGL, sizes). */
  render(template: ModelTemplate, request: BakeRequest): ModelBuffers {
    if (this.disposed) throw new Error('This model renderer was disposed.')
    const started = performance.now()
    const samples = Math.min(8, Math.max(1, Math.round(request.samples ?? 4)))
    const outW = Math.max(1, Math.round(request.width))
    const outH = Math.max(1, Math.round(request.height))
    const width = outW * samples
    const height = outH * samples
    const passes = new Set(request.passes ?? ALL_BAKE_PASSES)
    const p = this.prepare(template, request)

    // Pose.
    const time = this.pose(p, request)
    const fit = this.place(p, request)

    // Camera.
    const setup = bakeCamera(request.view, outW, outH, radiusOf(template) * fit.scale * Math.max(1, request.view.yScale ?? 1))
    const camera = this.camera(setup, request.view, outW, outH)
    p.root.rotation.set(0, setup.modelYaw, 0)
    p.root.scale.set(1, setup.yScale, 1)
    this.scene.updateMatrixWorld(true)
    camera.updateMatrixWorld(true)

    // Light direction: camera space -> world (the camera never turns around the model).
    const light = request.lighting ?? {}
    const dir = new Vector3(...(light.direction ?? DEFAULT_LIGHT)).normalize()
    const worldDir = dir.clone().transformDirection(camera.matrixWorld)

    const renderer = this.renderer
    const prev = {
      target: renderer.getRenderTarget(),
      toneMapping: renderer.toneMapping,
      outputColorSpace: renderer.outputColorSpace,
      clearAlpha: renderer.getClearAlpha(),
      clearColor: renderer.getClearColor(new Color()),
      autoClear: renderer.autoClear,
      shadows: renderer.shadowMap.enabled,
    }
    renderer.shadowMap.enabled = false
    renderer.autoClear = true
    if (this.ownsRenderer) renderer.setSize(width, height, false)
    else if (renderer.domElement.width < width || renderer.domElement.height < height) renderer.setSize(Math.max(width, renderer.domElement.width), Math.max(height, renderer.domElement.height), false)
    renderer.setClearColor(0x000000, 0)

    const out: ModelBuffers = {
      width,
      height,
      samples,
      outputWidth: outW,
      outputHeight: outH,
      ids: null,
      normalDepth: null,
      lightRest: null,
      albedo: null,
      lit: null,
      materials: p.materials,
      parts: p.parts,
      points: {},
      rootMotion: [0, 0, 0],
      rootMotionPixels: [0, 0],
      camera: setup,
      ms: 0,
    }

    try {
      // Canvas passes: exact bytes (ids) or the renderer's own color transform (albedo, lit).
      if (passes.has('ids')) {
        this.useMaterials(p, 'pass', 0, worldDir, light)
        renderer.toneMapping = NoToneMapping
        out.ids = this.drawToCanvas(camera, width, height)
        applyPartFlags(out.ids, p.parts, request.parts?.flags)
      }
      if (passes.has('albedo')) {
        this.useMaterials(p, 'albedo')
        renderer.toneMapping = NoToneMapping
        renderer.outputColorSpace = SRGBColorSpace
        out.albedo = this.drawToCanvas(camera, width, height)
      }
      if (passes.has('lit')) {
        this.useMaterials(p, 'original')
        renderer.toneMapping = NeutralToneMapping
        renderer.toneMappingExposure = 1
        renderer.outputColorSpace = SRGBColorSpace
        this.sun.intensity = light.sun ?? 2.2
        this.ambient.intensity = light.ambientLight ?? 0.6
        this.sun.position.copy(worldDir).multiplyScalar(10)
        this.sun.target.position.set(0, 0, 0)
        this.sun.updateMatrixWorld()
        this.sun.target.updateMatrixWorld()
        if (light.environment ?? true) {
          this.environment ??= this.makeEnvironment()
          this.scene.environment = this.environment.texture
          this.scene.environmentIntensity = ENVIRONMENT_INTENSITY
        } else this.scene.environment = null
        out.lit = this.drawToCanvas(camera, width, height)
        this.scene.environment = null
      }
      // Float passes.
      if (passes.has('normalDepth')) {
        this.useMaterials(p, 'pass', 1, worldDir, light)
        renderer.toneMapping = NoToneMapping
        out.normalDepth = this.drawToFloat(camera, width, height)
      }
      if (passes.has('lightRest')) {
        this.useMaterials(p, 'pass', 2, dir, light)
        renderer.toneMapping = NoToneMapping
        out.lightRest = this.drawToFloat(camera, width, height)
      }
    } finally {
      this.useMaterials(p, 'original')
      renderer.setRenderTarget(prev.target)
      renderer.toneMapping = prev.toneMapping
      renderer.outputColorSpace = prev.outputColorSpace
      renderer.setClearColor(prev.clearColor, prev.clearAlpha)
      renderer.autoClear = prev.autoClear
      renderer.shadowMap.enabled = prev.shadows
    }

    // Attachment points and root motion.
    for (const name of request.points ?? []) {
      const object = p.instance.getObjectByName(name) ?? p.instance.getObjectByName(sanitizeName(name))
      if (!object) continue
      object.getWorldPosition(_v)
      out.points[name] = projectPoint(camera, _v, outW, outH)
    }
    const motion = rootMotion(template, request.clip ?? '', time, fit)
    out.rootMotion = motion
    const origin = projectPoint(camera, _v.set(0, 0, 0), outW, outH)
    // Root motion is in unturned model space; turn it like the model, then project.
    const turned = _v.set(motion[0], motion[1] * setup.yScale, motion[2]).applyAxisAngle(new Vector3(0, 1, 0), setup.modelYaw)
    const moved = projectPoint(camera, turned, outW, outH)
    out.rootMotionPixels = [moved.x - origin.x, moved.y - origin.y]
    out.ms = performance.now() - started
    return out
  }

  // --- setup ------------------------------------------------------------------------------

  private prepare(template: ModelTemplate, request: BakeRequest): Prepared {
    let p = this.prepared.get(template)
    if (!p) {
      const instance = template.instantiate()
      const pivot = new Group()
      const root = new Group()
      pivot.add(instance)
      root.add(pivot)
      const mixer = new AnimationMixer(instance)
      instance.updateMatrixWorld(true)
      const materialIndex = new Map<Material, number>()
      const materials: string[] = []
      const meshes: MeshEntry[] = []
      instance.traverse((object) => {
        const mesh = object as Mesh
        if (!mesh.isMesh) return
        mesh.frustumCulled = false
        const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
        const ids = list.map((material) => {
          let id = materialIndex.get(material)
          if (id === undefined) {
            materials.push(material.name || `material ${materials.length + 1}`)
            id = materials.length
            materialIndex.set(material, id)
          }
          return id
        })
        const rest = (mesh as SkinnedMesh).isSkinnedMesh ? (mesh as SkinnedMesh).bindMatrix.clone() : mesh.matrixWorld.clone()
        const pass = list.map(passMaterial)
        const albedo = Array.isArray(mesh.material) ? mesh.material.map(albedoMaterial) : albedoMaterial(mesh.material)
        meshes.push({ mesh, original: mesh.material, rest, pass, albedo, materialIds: ids })
      })
      p = { template, root, pivot, instance, mixer, meshes, materials: materials.slice(0, 255), partsKey: '', parts: [] }
      this.prepared.set(template, p)
    }
    this.scene.add(p.root)
    // Only one model in the scene at a time.
    for (const child of [...this.scene.children]) if (child !== p.root && child.userData.bakeRoot) this.scene.remove(child)
    p.root.userData.bakeRoot = true
    this.assignParts(p, request.parts)
    return p
  }

  /** Writes the `bakePart` attribute of every mesh for a part grouping (cached per grouping). */
  private assignParts(p: Prepared, parts: BakeParts | undefined): void {
    const by = parts?.by ?? (p.template.skinned ? 'bone' : 'mesh')
    const key = JSON.stringify([by, parts?.groups ?? null])
    if (key === p.partsKey) return
    p.partsKey = key
    const groupOf = new Map<string, string>()
    for (const [group, names] of Object.entries(parts?.groups ?? {})) for (const name of names) groupOf.set(sanitizeName(name), group)
    const names: string[] = []
    const ids = new Map<string, number>()
    const idOf = (name: string) => {
      let id = ids.get(name)
      if (id === undefined) {
        names.push(name)
        id = Math.min(255, names.length)
        ids.set(name, id)
      }
      return id
    }
    /** Part name of an object: its group, else the nearest grouped ancestor's, else itself. */
    const partName = (object: Object3D): string => {
      for (let o: Object3D | null = object; o && o !== p.instance.parent; o = o.parent) {
        const g = groupOf.get(o.name)
        if (g) return g
      }
      return object.name || 'part'
    }
    for (const entry of p.meshes) {
      const geometry = entry.mesh.geometry as BufferGeometry
      const position = geometry.getAttribute('position')
      const values = new Float32Array(position.count)
      const skinned = (entry.mesh as SkinnedMesh).isSkinnedMesh
      if (by === 'bone' && skinned) {
        const skin = entry.mesh as SkinnedMesh
        const index = geometry.getAttribute('skinIndex')
        const weight = geometry.getAttribute('skinWeight')
        const boneIds = skin.skeleton.bones.map((bone) => idOf(partName(bone)))
        for (let i = 0; i < position.count; i++) {
          let best = 0
          let bestWeight = -1
          for (let k = 0; k < 4; k++) {
            const w = weight ? weight.getComponent(i, k) : k === 0 ? 1 : 0
            if (w > bestWeight) {
              bestWeight = w
              best = index ? index.getComponent(i, k) : 0
            }
          }
          values[i] = boneIds[best] ?? 0
        }
      } else {
        // Meshes inside the skeleton (a sword under a hand) belong to their bone's part.
        let owner: Object3D = entry.mesh
        if (by === 'bone') for (let o: Object3D | null = entry.mesh.parent; o; o = o.parent) if ((o as { isBone?: boolean }).isBone) { owner = o; break }
        values.fill(idOf(partName(owner)))
      }
      // Geometries are shared by every copy of the model; the attribute only matters to bake materials.
      geometry.setAttribute('bakePart', new Float32BufferAttribute(values, 1))
    }
    p.parts = names.slice(0, 255)
  }

  /** Poses the copy at the requested clip and time. Returns the time used. */
  private pose(p: Prepared, request: BakeRequest): number {
    const mixer = p.mixer
    mixer.stopAllAction()
    mixer.update(0)
    if (p.rest) for (const { object, values } of p.rest) object.position.fromArray(values, 0), object.quaternion.fromArray(values, 3), object.scale.fromArray(values, 7)
    if (request.pose) {
      if (!p.rest) {
        const rest: { object: Object3D; values: number[] }[] = []
        p.instance.traverse((object) => rest.push({ object, values: [...object.position.toArray(), ...object.quaternion.toArray(), ...object.scale.toArray()] }))
        p.rest = rest
      }
      request.pose(p.instance)
      return 0
    }
    const name = request.clip ?? ''
    if (p.cloak === undefined) p.cloak = CloakChain.attach(p.instance)
    if (p.grip === undefined) p.grip = p.template.bladeBone ? HeldBlade.attach(p.instance, p.template.bladeBone) : null
    if (!name) {
      p.cloak?.settle()
      return 0
    }
    const clip = p.template.clip(name, request.inPlace ?? true)
    if (!clip) throw new Error(`The model has no animation "${name}" (it has: ${p.template.clipInfo.slice(0, 40).map((c) => c.name).join(', ') || 'none'}${p.template.clipInfo.length > 40 ? ', ...' : ''}).`)
    const action = mixer.clipAction(clip)
    action.reset()
    action.setLoop(LoopOnce, 1)
    action.clampWhenFinished = true
    action.play()
    const time = Math.min(clip.duration, Math.max(0, request.time ?? 0))
    action.time = time
    mixer.update(0)
    p.grip?.settle(HeldBlade.holds(name))
    p.cloak?.settle()
    return time
  }

  private place(p: Prepared, request: BakeRequest): ModelFit {
    const fit = modelFit(p.template.bounds, request.placement?.height ?? 0, request.placement?.anchor ?? 'file', 0)
    p.pivot.position.set(...fit.position)
    p.pivot.rotation.set(0, 0, 0)
    p.pivot.scale.setScalar(fit.scale)
    return fit
  }

  private camera(setup: BakeCameraSetup, view: BakeView, outW: number, outH: number): OrthographicCamera | PerspectiveCamera {
    const target = new Vector3(...(view.target ?? [0, 0, 0]))
    if (setup.projection === 'orthographic') {
      const c = this.ortho
      c.left = setup.left
      c.right = setup.right
      c.top = setup.top
      c.bottom = setup.bottom
      c.near = setup.near
      c.far = setup.far
      c.zoom = 1
      c.position.copy(target).add(new Vector3(...setup.offset))
      c.up.set(...setup.up)
      c.lookAt(target)
      c.updateProjectionMatrix()
      return c
    }
    const c = this.perspective
    c.fov = setup.fov
    c.aspect = outW / outH
    c.near = setup.near
    c.far = setup.far
    c.position.copy(target).add(new Vector3(...setup.offset))
    c.up.set(...setup.up)
    c.lookAt(target)
    const [px, py] = view.pivot ?? [outW / 2, outH / 2]
    c.setViewOffset(outW, outH, outW / 2 - px, outH / 2 - py, outW, outH)
    c.updateProjectionMatrix()
    return c
  }

  private useMaterials(p: Prepared, kind: 'original' | 'albedo' | 'pass', pass = 0, lightDir?: Vector3, light?: BakeLighting): void {
    for (const entry of p.meshes) {
      if (kind === 'original') entry.mesh.material = entry.original
      else if (kind === 'albedo') entry.mesh.material = entry.albedo
      else {
        entry.pass.forEach((material, i) => {
          const u = material.uniforms
          u.uPass!.value = pass
          u.uMaterial!.value = entry.materialIds[i] ?? 0
          u.uFlags!.value = 0
          u.uRestMatrix!.value.copy(entry.rest)
          if (lightDir) u.uLightDir!.value.copy(lightDir)
          u.uStrength!.value = light?.strength ?? 1
          u.uAmbient!.value = light?.ambient ?? 0.15
          u.uHalfLambert!.value = light?.halfLambert ? 1 : 0
        })
        entry.mesh.material = Array.isArray(entry.original) ? entry.pass : entry.pass[0]!
      }
    }
  }

  /** Renders into the canvas and reads it back (rows top to bottom). */
  private drawToCanvas(camera: OrthographicCamera | PerspectiveCamera, width: number, height: number): Uint8Array {
    const renderer = this.renderer
    renderer.setRenderTarget(null)
    renderer.setViewport(0, 0, width, height)
    renderer.clear(true, true, true)
    renderer.render(this.scene, camera)
    const gl = renderer.getContext()
    const pixels = new Uint8Array(width * height * 4)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    if (!this.ownsRenderer) renderer.setViewport(0, 0, renderer.domElement.width, renderer.domElement.height)
    return flipRows(pixels, width, height, 4)
  }

  private drawToFloat(camera: OrthographicCamera | PerspectiveCamera, width: number, height: number): Float32Array {
    const renderer = this.renderer
    let target = this.floatTarget
    if (!target) {
      target = new WebGLRenderTarget(width, height, {
        type: FloatType,
        format: RGBAFormat,
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        generateMipmaps: false,
        depthBuffer: true,
        samples: 0,
      })
      this.floatTarget = target
    } else if (target.width !== width || target.height !== height) target.setSize(width, height)
    renderer.setRenderTarget(target)
    renderer.clear(true, true, true)
    renderer.render(this.scene, camera)
    const pixels = new Float32Array(width * height * 4)
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
    renderer.setRenderTarget(null)
    return flipRows(pixels, width, height, 4)
  }

  private makeEnvironment(): { texture: Texture; dispose(): void } {
    const target = createEnvironment(this.renderer)
    return { texture: target.texture, dispose: () => target.dispose() }
  }

  /** Forgets a model (call when its template is disposed or reloaded). */
  forget(template: ModelTemplate): void {
    const p = this.prepared.get(template)
    if (!p) return
    this.prepared.delete(template)
    p.root.removeFromParent()
    p.mixer.stopAllAction()
    p.mixer.uncacheRoot(p.instance)
    for (const entry of p.meshes) {
      entry.mesh.material = entry.original
      for (const m of entry.pass) m.dispose()
      for (const m of Array.isArray(entry.albedo) ? entry.albedo : [entry.albedo]) m.dispose()
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.floatTarget?.dispose()
    this.environment?.dispose()
    if (this.ownsRenderer) {
      this.renderer.dispose()
      this.renderer.forceContextLoss()
    }
  }
}

// --- helpers ------------------------------------------------------------------------------

function radiusOf(template: ModelTemplate): number {
  const b = template.bounds
  if (b.isEmpty()) return 1
  return Math.max(Math.abs(b.min.x), Math.abs(b.max.x), Math.abs(b.min.y), Math.abs(b.max.y), Math.abs(b.min.z), Math.abs(b.max.z)) * Math.SQRT2 + 0.01
}

function passMaterial(source: Material): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: passVertex,
    fragmentShader: passFragment,
    uniforms: {
      uPass: { value: 0 },
      uMaterial: { value: 0 },
      uFlags: { value: 0 },
      uRestMatrix: { value: new Matrix4() },
      uLightDir: { value: new Vector3(...DEFAULT_LIGHT).normalize() },
      uStrength: { value: 1 },
      uAmbient: { value: 0.15 },
      uHalfLambert: { value: 0 },
    },
    side: source.side,
    toneMapped: false,
    transparent: false,
  })
}

/** Unlit base color of a material: color x map x vertex colors, same alpha test and sides. */
function albedoMaterial(source: Material): Material {
  const s = source as Material & { color?: Color; map?: Texture | null; vertexColors?: boolean }
  const material = new MeshBasicMaterial({
    color: s.color ? _color.copy(s.color) : 0xffffff,
    map: s.map ?? null,
    vertexColors: !!s.vertexColors,
    alphaTest: Math.max(source.alphaTest, source.transparent ? 0.5 : 0),
    side: source.side,
    toneMapped: false,
  })
  material.name = source.name
  return material
}

/** Writes each part's flag bits into the B channel of an ids buffer. */
function applyPartFlags(ids: Uint8Array, parts: readonly string[], flags: Record<string, number> | undefined): void {
  if (!flags) return
  const byId = new Uint8Array(256)
  let any = false
  parts.forEach((name, i) => {
    const bits = flags[name]
    if (bits) {
      byId[i + 1] = bits & 255
      any = true
    }
  })
  if (!any) return
  for (let i = 0; i < ids.length; i += 4) if (ids[i + 3]) ids[i + 2] = byId[ids[i + 1]!]!
}

function flipRows<T extends Uint8Array | Float32Array>(data: T, width: number, height: number, channels: number): T {
  const row = width * channels
  const tmp = data.slice(0, row) as T
  for (let y = 0; y < height >> 1; y++) {
    const a = y * row
    const b = (height - 1 - y) * row
    tmp.set(data.subarray(a, a + row))
    data.copyWithin(a, b, b + row)
    data.set(tmp, b)
  }
  return data
}

function projectPoint(camera: OrthographicCamera | PerspectiveCamera, world: Vector3, outW: number, outH: number): BakePoint {
  const view = _m.copy(camera.matrixWorldInverse)
  const v = world.clone().applyMatrix4(view)
  const depth = -v.z
  v.applyMatrix4(camera.projectionMatrix)
  return { x: (v.x * 0.5 + 0.5) * outW, y: (-v.y * 0.5 + 0.5) * outH, depth }
}

/** Root bone offset at `time` from the clip's first frame (as authored), in placed model space. */
function rootMotion(template: ModelTemplate, clipName: string, time: number, fit: ModelFit): [number, number, number] {
  if (!clipName) return [0, 0, 0]
  // Library clips too (retargeted onto this skeleton), as authored (not in place).
  const clip = template.clip(clipName, false)
  if (!clip) return [0, 0, 0]
  for (const track of clip.tracks) {
    const parsed = PropertyBinding.parseTrackName(track.name)
    if (parsed.propertyName !== 'position' || !template.roots.includes(parsed.nodeName)) continue
    const start = sampleTrack(track.times, track.values, 3, 0)
    const now = sampleTrack(track.times, track.values, 3, time)
    // Parents of the root (the scene's top nodes) could scale it; glTF exports rarely do.
    const s = fit.scale
    return [round((now[0]! - start[0]!) * s), round((now[1]! - start[1]!) * s), round((now[2]! - start[2]!) * s)]
  }
  return [0, 0, 0]
}

const round = (v: number) => Math.round(v * 1e6) / 1e6

/** Linear sample of a keyframe track's values at `time` (clamped to its keys). */
function sampleTrack(times: ArrayLike<number>, values: ArrayLike<number>, size: number, time: number): number[] {
  const n = times.length
  if (n === 0) return new Array(size).fill(0)
  let i = 0
  while (i < n - 1 && times[i + 1]! <= time) i++
  const j = Math.min(n - 1, i + 1)
  const t0 = times[i]!
  const t1 = times[j]!
  const f = j === i || t1 <= t0 ? 0 : Math.min(1, Math.max(0, (time - t0) / (t1 - t0)))
  return Array.from({ length: size }, (_, k) => values[i * size + k]! * (1 - f) + values[j * size + k]! * f)
}
