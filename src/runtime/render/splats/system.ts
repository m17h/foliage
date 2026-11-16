/**
 * The splat system: draws every splat object of a scene together, back to
 * front, identically in the editor and in Play.
 *
 * - `SplatCloudEntry`: one splat file (+ its edits), shared by every object
 *   that shows it: decoded (a worker in the editor), a coarse version of big
 *   files first, its GPU textures (splats; higher-order colour when the
 *   Quality level draws it).
 * - `SplatInstance`: one object's splat: the owner's world matrix with the
 *   component's coordinate fix, look settings, fades and effects, and an
 *   invisible proxy mesh under the owner so picking, marquee selection,
 *   bounds and framing work like for any mesh.
 * - `SplatView`: what one camera draws: the drawn list (the runs of splats
 *   the level of detail picked, grouped by file), its back-to-front order and
 *   the preprocessed splats (shaders.ts). The frame's camera has one,
 *   refreshed by the sorting worker; any other camera that draws the scene
 *   (thumbnails, mood previews, the 3D-to-pixel bake, capture_viewport from a
 *   chosen view) gets its own, sorted for it on the spot and kept while it
 *   does not move.
 *
 * Each frame (`prepare`): the object table is written and, when the camera
 * moved or something changed, a new drawn list is sorted in the worker.
 * When the scene draws the splats (`onBeforeRender` of the colour pass), the
 * preprocessing pass runs once for that camera, one point per splat, one
 * draw per file (so there is no limit on files or objects), and the colour
 * pass, the depth pass and the outline mask then read it.
 *
 * Draw order: both splat passes are first among transparent things: the
 * colour pass (depth tested, writes no depth), then the depth pass (writes
 * depth where a splat is at least half opaque). Water, particles and other
 * transparent things drawn later are hidden behind solid splat surfaces and
 * drawn over splats in front of them. Known limit: something transparent
 * behind faint splat haze (each splat under half opaque) is drawn over that
 * haze; the error is at most the haze's own opacity per splat layer.
 */
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DataTexture,
  FloatType,
  GLSL3,
  Group,
  InstancedBufferGeometry,
  Matrix4,
  MaxEquation,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  Points,
  RawShaderMaterial,
  RedFormat,
  RedIntegerFormat,
  RGBAFormat,
  RGBAIntegerFormat,
  Scene,
  ShaderMaterial,
  Sphere,
  UnsignedIntType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type Intersection,
  type Material,
  type Object3D,
  type Raycaster,
  type WebGLRenderer,
} from 'three'
import { splatFixMatrix, type SplatComponent } from '@shared/splat/component'
import type { SplatBounds } from '@shared/splat/data'
import { parseEdits } from '@shared/splat/edit-ops'
import { decodeSplat, type ApplyEdits, type DecodedSplat } from './decode'
import { splatsHosted, waitForProvidedSplat } from './provided'
import { OBJECT_TEXELS, ORDER_WIDTH, PREP_WIDTH, RUN_WIDTH, SPLAT_QUALITY, type SplatQualityName } from './layout'
import { PACK_WIDTH, packRows, packSH, shTexels } from './pack'
import { raySplats } from './pick'
import { selectLod, type LodSource } from './lod-select'
import { SplatSorter, type SortItem, type SortResult } from './sort'
import { prepFragment, prepVertex, splatFragment, splatVertex } from './shaders'
import { INVERSE_LUT_SIZE, TONE_CURVES, inverseToneLut } from './tonemap'
import { worldFogUniforms } from '../world/fog'

// ---------------------------------------------------------------- loading

export interface SplatDecodeHooks {
  onProgress(fraction: number): void
  onCoarse(coarse: DecodedSplat): void
}

/** Decodes file bytes (the editor passes a worker-backed one; the default decodes on this thread). */
export interface SplatDecoder {
  decode(name: string, bytes: Uint8Array, edits: unknown, hooks: SplatDecodeHooks): Promise<DecodedSplat>
}

export interface SplatSystemOptions {
  /** Bytes of a project file, null when missing. */
  read(path: string): Promise<Uint8Array | null>
  decoder?: SplatDecoder
  applyEdits?: ApplyEdits
  /** Something changed that needs a new frame (a cloud loaded, a new order, a fade). */
  onChange?(): void
  warn?(message: string): void
}

export type CloudState = 'loading' | 'coarse' | 'ready' | 'error'

/** The edits file of a splat: the component's, or `<file without extension>.edits.json`. */
export function editsPathFor(component: Pick<SplatComponent, 'file' | 'edits'>): string {
  return component.edits ?? component.file.replace(/\.[^./\\]+$/, '') + '.edits.json'
}

function uintTexture(data: Uint32Array, width: number, height: number, format: typeof RGBAIntegerFormat | typeof RedIntegerFormat, internal: 'RGBA32UI' | 'R32UI'): DataTexture {
  const t = new DataTexture(data, width, height, format, UnsignedIntType)
  t.internalFormat = internal
  t.minFilter = NearestFilter
  t.magFilter = NearestFilter
  t.generateMipmaps = false
  t.flipY = false
  t.needsUpdate = true
  return t
}

let nextCloudId = 1

export class SplatCloudEntry {
  readonly id = nextCloudId++
  state: CloudState = 'loading'
  progress = 0
  error: string | null = null
  data: DecodedSplat | null = null
  texture: DataTexture | null = null
  /** Higher-order colour on the GPU (only when the Quality level draws it). */
  shTexture: DataTexture | null = null
  shDegree = 0
  shScale = 1
  /** Bumped each time `data` is replaced (coarse -> full, file changed). */
  version = 0
  refs = 0
  private generation = 0

  constructor(
    readonly key: string,
    readonly path: string,
    readonly editsPath: string,
    private readonly system: SplatSystem,
  ) {}

  /** (Re)loads the file and its edits. */
  async load(): Promise<void> {
    const generation = ++this.generation
    this.state = this.data ? this.state : 'loading'
    this.progress = 0
    const opts = this.system.options
    try {
      // Play inside the editor: the editor hands over what it already decoded (first load only).
      if (generation === 1 && splatsHosted()) {
        const given = await waitForProvidedSplat(this.key, 1500)
        if (generation !== this.generation) return
        if (given) {
          this.setData(given, 'ready')
          return
        }
      }
      const [bytes, editsBytes] = await Promise.all([opts.read(this.path), opts.read(this.editsPath).catch(() => null)])
      if (generation !== this.generation) return
      if (!bytes) throw new Error(`The splat file "${this.path}" is missing. Put it back or pick another file in the Splat section.`)
      let edits: unknown = null
      if (editsBytes) {
        const parsed = parseEdits(new TextDecoder().decode(editsBytes))
        if ('edits' in parsed) edits = parsed.edits
        else opts.warn?.(`"${this.editsPath}": ${parsed.error} The splat is shown without its edits.`)
      }
      const name = this.path.split('/').pop() ?? this.path
      const decoded = await this.system.decoder.decode(name, bytes, edits, {
        onProgress: (f) => {
          this.progress = f
        },
        onCoarse: (coarse) => {
          if (generation !== this.generation || this.state === 'ready') return
          this.setData(coarse, 'coarse')
        },
      })
      if (generation !== this.generation) return
      this.setData(decoded, 'ready')
    } catch (error) {
      if (generation !== this.generation) return
      this.state = 'error'
      this.error = error instanceof Error ? error.message : String(error)
      opts.warn?.(this.error)
      this.system.changed()
    }
  }

  /** Shows decoded data (from a file or made by code). */
  setData(data: DecodedSplat, state: CloudState): void {
    this.texture?.dispose()
    this.shTexture?.dispose()
    this.shTexture = null
    this.shDegree = 0
    const rows = packRows(data.count)
    // Big files go to the GPU a slice per frame (pumpUpload): no long stall when they appear.
    // Rows not yet uploaded read as zero, which the shaders skip (no opacity).
    this.texture = uintTexture(data.packed, PACK_WIDTH, rows, RGBAIntegerFormat, 'RGBA32UI')
    this.texture.needsUpdate = false
    this.uploadedRows = 0
    this.totalRows = rows
    this.pumpUpload()
    this.data = data
    this.state = state
    this.error = null
    this.progress = 1
    this.version++
    this.system.sorter.setCloud(this.id, data.positions)
    this.system.cloudChanged(this)
  }

  /** Makes sure higher-order colour up to `degree` is on the GPU (when the file has it). */
  ensureSH(degree: number): void {
    const sh = this.data?.sh
    if (!sh || degree <= 0) return
    const want = Math.min(sh.degree, degree)
    if (this.shDegree >= want) return
    this.shTexture?.dispose()
    const packed = packSH(sh.coeffs, sh.degree, want, null, this.data!.originalCount, this.data!.count)
    this.shTexture = uintTexture(packed.data, PACK_WIDTH, packed.rows, RGBAIntegerFormat, 'RGBA32UI')
    this.shDegree = want
    this.shScale = packed.scale
  }

  get gpuBytes(): number {
    if (!this.data) return 0
    return packRows(this.data.count) * PACK_WIDTH * 16 + (this.shTexture ? Math.ceil((this.data.count * shTexels(this.shDegree)) / PACK_WIDTH) * PACK_WIDTH * 16 : 0)
  }

  private uploadedRows = 0
  private totalRows = 0

  /** True while part of the texture still has to go to the GPU. */
  get uploading(): boolean {
    return !!this.texture && this.uploadedRows < this.totalRows
  }

  /** Sends the next slice of the texture (all of it for small files). Returns true when it did. */
  pumpUpload(): boolean {
    const texture = this.texture
    if (!texture || this.uploadedRows >= this.totalRows) return false
    if (this.totalRows <= UPLOAD_ROWS_PER_FRAME) {
      this.uploadedRows = this.totalRows
      texture.needsUpdate = true
      return true
    }
    const end = Math.min(this.totalRows, this.uploadedRows + UPLOAD_ROWS_PER_FRAME)
    for (let row = this.uploadedRows; row < end; row++) texture.addUpdateRange(row * PACK_WIDTH * 4, PACK_WIDTH * 4)
    this.uploadedRows = end
    texture.needsUpdate = true
    return true
  }

  dispose(): void {
    this.generation++
    this.texture?.dispose()
    this.shTexture?.dispose()
    this.texture = null
    this.shTexture = null
    this.data = null
    this.system.sorter.dropCloud(this.id)
  }
}

// ---------------------------------------------------------------- instances

const _fix = new Matrix4()
const _m = new Matrix4()
const _color = new Color()
const _box = new Box3()

/** Simple splat effects a game can turn on (cheap: done in the preprocessing pass). */
export type SplatEffect =
  | { kind: 'none' }
  | { kind: 'dissolve'; amount: number }
  | { kind: 'reveal'; center: [number, number, number]; radius: number }
  | { kind: 'wind'; strength: number; base?: number }

export class SplatInstance {
  /** Invisible mesh under the owner (picking, bounds, marquee); its matrix is the coordinate fix. */
  readonly proxy: Mesh<BufferGeometry, MeshBasicMaterial>
  cloud: SplatCloudEntry | null = null
  slot = -1
  /** Runtime overrides (game API): multiply the component's values. */
  fade = 1
  private fadeFrom = 1
  private fadeTo = 1
  private fadeStart = 0
  private fadeDuration = 0
  effect: SplatEffect = { kind: 'none' }
  selected = false
  hovered = false
  /** Hidden by the game (`entity.splat.visible = false`) or the editor. */
  visible = true
  /** Time it first got an order including it (fades in from nothing to avoid a pop). */
  appearAt: number | null = null
  private proxyVersion = -1
  private component: SplatComponent

  constructor(
    readonly system: SplatSystem,
    readonly owner: Object3D,
    component: SplatComponent,
    readonly entityId: string,
  ) {
    this.component = component
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(3), 3))
    this.proxy = new Mesh(geometry, new MeshBasicMaterial({ visible: false }))
    this.proxy.name = 'Splat'
    this.proxy.userData.entityId = entityId
    this.proxy.userData.splat = true
    this.proxy.matrixAutoUpdate = false
    this.proxy.raycast = (raycaster, hits) => this.raycast(raycaster, hits)
    owner.add(this.proxy)
    this.apply(component)
  }

  get settings(): SplatComponent {
    return this.component
  }

  /** New component values (from the scene, the inspector or the game). */
  apply(component: SplatComponent): void {
    const previous = this.component
    this.component = component
    this.proxy.matrix.fromArray(splatFixMatrix(component))
    this.proxy.matrixWorldNeedsUpdate = true
    const key = SplatSystem.cloudKey(component)
    if (!this.cloud || this.cloud.key !== key) {
      const old = this.cloud
      this.cloud = this.system.acquire(component)
      if (old) this.system.release(old)
      this.proxyVersion = -1
      this.appearAt = null
    }
    if (previous !== component) this.system.changed(true)
    this.refreshProxy()
  }

  /** Keeps the proxy's points and box in step with the loaded data. */
  refreshProxy(): void {
    const data = this.cloud?.data
    if (!data || this.proxyVersion === this.cloud!.version) return
    this.proxyVersion = this.cloud!.version
    // Up to 2000 sample centres (marquee selection tests vertices).
    const n = Math.min(2000, data.originalCount)
    const step = Math.max(1, Math.floor(data.originalCount / Math.max(1, n)))
    const points = new Float32Array(n * 3)
    for (let i = 0, j = 0; j < n; i += step, j++) points.set(data.positions.subarray(i * 3, i * 3 + 3), j * 3)
    const geometry = this.proxy.geometry
    geometry.setAttribute('position', new BufferAttribute(points, 3))
    const b = data.bounds
    geometry.boundingBox = new Box3(new Vector3(...b.min), new Vector3(...b.max))
    geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new Sphere())
  }

  /** File frame -> world. */
  matrix(out: Matrix4): Matrix4 {
    this.owner.updateWorldMatrix(true, false)
    _fix.fromArray(splatFixMatrix(this.component))
    return out.multiplyMatrices(this.owner.matrixWorld, _fix)
  }

  /** World bounds (robust: floaters ignored). */
  worldBounds(out: Box3): Box3 | null {
    const data = this.cloud?.data
    if (!data) return null
    const b: SplatBounds = data.bounds
    out.min.set(...b.min)
    out.max.set(...b.max)
    return out.applyMatrix4(this.matrix(_m))
  }

  /** Fades opacity to `to` over `seconds` (game API). */
  fadeTo_(to: number, seconds: number, now: number): void {
    this.fadeFrom = this.currentFade(now)
    this.fadeTo = Math.max(0, Math.min(1, to))
    this.fadeStart = now
    this.fadeDuration = Math.max(0, seconds)
    if (this.fadeDuration === 0) this.fade = this.fadeTo
    this.system.changed(true)
  }

  currentFade(now: number): number {
    if (this.fadeDuration <= 0) return this.fadeTo === this.fadeFrom ? this.fade : this.fadeTo
    const t = Math.min(1, (now - this.fadeStart) / this.fadeDuration)
    this.fade = this.fadeFrom + (this.fadeTo - this.fadeFrom) * (t * t * (3 - 2 * t))
    if (t >= 1) this.fadeDuration = 0
    return this.fade
  }

  get animating(): boolean {
    return this.fadeDuration > 0
  }

  get drawable(): boolean {
    const c = this.cloud
    return this.visible && !!c?.data && (c.state === 'ready' || c.state === 'coarse') && this.component.opacity > 0 && isShown(this.owner)
  }

  private raycast(raycaster: Raycaster, hits: Intersection[]): void {
    const data = this.cloud?.data
    if (!data || !this.visible) return
    const m = this.matrix(_m)
    // Cheap reject on the world box first.
    if (this.worldBounds(_box) && !raycaster.ray.intersectsBox(_box.expandByScalar(0.5))) return
    const hit = raySplats(data, m, raycaster.ray)
    if (!hit || hit.distance < raycaster.near || hit.distance > raycaster.far) return
    hits.push({ distance: hit.distance, point: hit.point, object: this.proxy } as Intersection)
  }

  dispose(): void {
    this.proxy.removeFromParent()
    this.proxy.geometry.dispose()
    this.proxy.material.dispose()
    if (this.cloud) this.system.release(this.cloud)
    this.cloud = null
    this.system.removeInstance(this)
  }
}

/** Visible all the way up (hidden parents hide their children's splats too). */
function isShown(object: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (!o.visible) return false
  return true
}

// ---------------------------------------------------------------- views

interface Block {
  cloud: SplatCloudEntry
  /** The cloud's data version when the list was made (other data: the block is skipped). */
  version: number
  runOffset: number
  runCount: number
  base: number
  count: number
}

/** A drawn list: blocks of runs grouped by file, and what the sorter needs. */
interface Layout {
  blocks: Block[]
  runs: Uint32Array
  runCount: number
  total: number
  items: SortItem[]
}

/** What one camera draws (see the file header). */
class SplatView {
  orderTex: DataTexture | null = null
  runTex: DataTexture | null = null
  blocks: Block[] = []
  count = 0
  target: WebGLRenderTarget | null = null
  prepKey = ''
  version = 0
  lastUsed = 0

  install(layout: Layout, order: Uint32Array, count: number): void {
    // Runs.
    const runRows = Math.max(1, Math.ceil(layout.runCount / RUN_WIDTH))
    if (!this.runTex || (this.runTex.image.height as number) < runRows) {
      this.runTex?.dispose()
      this.runTex = uintTexture(new Uint32Array(RUN_WIDTH * Math.ceil(runRows * 1.5) * 4), RUN_WIDTH, Math.ceil(runRows * 1.5), RGBAIntegerFormat, 'RGBA32UI')
    }
    ;(this.runTex.image.data as Uint32Array).set(layout.runs.subarray(0, layout.runCount * 4))
    this.runTex.needsUpdate = true
    // Order.
    const orderRows = Math.max(1, Math.ceil(count / ORDER_WIDTH))
    if (!this.orderTex || (this.orderTex.image.height as number) < orderRows) {
      this.orderTex?.dispose()
      const rows = Math.ceil(orderRows * 1.25)
      this.orderTex = uintTexture(new Uint32Array(ORDER_WIDTH * rows), ORDER_WIDTH, rows, RedIntegerFormat, 'R32UI')
    }
    ;(this.orderTex.image.data as Uint32Array).set(order.subarray(0, count))
    // A whole upload (three's partial uploads assume four channels per texel).
    this.orderTex.needsUpdate = true
    this.blocks = layout.blocks
    this.count = count
    this.version++
    this.prepKey = ''
  }

  /** The preprocessing targets, big enough for `count` splats. */
  targetFor(count: number): WebGLRenderTarget {
    const rows = Math.max(1, Math.ceil(count / PREP_WIDTH))
    if (this.target && this.target.height >= rows) return this.target
    this.target?.dispose()
    const height = Math.max(16, Math.ceil(rows * 1.25))
    const t = new WebGLRenderTarget(PREP_WIDTH, height, { count: 2, depthBuffer: false, stencilBuffer: false, generateMipmaps: false, minFilter: NearestFilter, magFilter: NearestFilter, type: UnsignedIntType, format: RGBAIntegerFormat })
    for (const tex of t.textures) {
      tex.internalFormat = 'RGBA32UI'
      tex.format = RGBAIntegerFormat
      tex.type = UnsignedIntType
    }
    this.target = t
    this.prepKey = ''
    return t
  }

  get gpuBytes(): number {
    return (this.target ? this.target.width * this.target.height * 32 : 0) + (this.orderTex ? (this.orderTex.image.data as Uint32Array).byteLength : 0) + (this.runTex ? (this.runTex.image.data as Uint32Array).byteLength : 0)
  }

  dispose(): void {
    this.orderTex?.dispose()
    this.runTex?.dispose()
    this.target?.dispose()
    this.orderTex = this.runTex = null
    this.target = null
  }
}

// ---------------------------------------------------------------- the system

/** What the host tells the system about the frame. */
export interface SplatFrame {
  quality: SplatQualityName
  /** Row of the inverse tone curve (TONE_MAPPING_INDEX), -1 when the picture is not tone mapped. */
  toneRow: number
  /** The look's exposure (1 without a look). */
  exposure: number
  /** The mood's light relative to a clear day (linear RGB), [1,1,1] when unknown. */
  mood: [number, number, number]
  /** Seconds (wind). */
  time: number
  /** Drawing height in pixels (level of detail). */
  viewportHeight: number
}

/** Exposure of the clear-day mood: under it, a splat that follows the mood looks as captured. */
export const REFERENCE_EXPOSURE = 1.12

export interface SplatStats {
  objects: number
  files: number
  /** Splats in the loaded files (originals). */
  splats: number
  /** Splats drawn by the frame's camera. */
  drawn: number
  gpuBytes: number
  sortMs: number
  loading: number
}

const mainThreadDecoder: SplatDecoder = {
  async decode(name, bytes, edits, hooks) {
    // Give the page a moment to show the loading state first.
    await new Promise((r) => setTimeout(r, 0))
    return decodeSplat(bytes, name, { edits, onProgress: (f) => hooks.onProgress(f), onCoarse: hooks.onCoarse })
  },
}

let defaultDecoder: SplatDecoder = mainThreadDecoder

/** The editor installs a worker-backed decoder (renderer/src/splats/decoder.ts); null goes back to this thread. */
export function setSplatDecoder(decoder: SplatDecoder | null): void {
  defaultDecoder = decoder ?? mainThreadDecoder
}

const _vp4 = new Vector4()
const _scissor = new Vector4()
const _camPos = new Vector3()
const _camDir = new Vector3()
const _v2 = new Vector2()

export class SplatSystem {
  /** Add to the scene (the host does, once): both passes live in it. */
  readonly object = new Group()
  readonly sorter = new SplatSorter()
  private readonly ownDecoder: SplatDecoder | undefined
  private readonly clouds = new Map<string, SplatCloudEntry>()
  private readonly instances = new Set<SplatInstance>()
  private slots: (SplatInstance | null)[] = []
  private objectData = new Float32Array(OBJECT_TEXELS * 64 * 4)
  private objectTexture: DataTexture
  private readonly lutTexture: DataTexture
  private readonly emptyU: DataTexture
  private readonly geometry = new InstancedBufferGeometry()
  readonly colorMesh: Mesh
  readonly depthMesh: Mesh
  private readonly colorMaterial: ShaderMaterial
  private readonly depthMaterial: ShaderMaterial
  private readonly maskMaterials: ShaderMaterial[]
  private readonly prepBase: RawShaderMaterial
  private readonly prepScene = new Scene()
  private readonly prepCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly prepPoints: Points<InstancedBufferGeometry, RawShaderMaterial>[] = []
  /** The frame's camera's view (sorted by the worker) and other cameras' (sorted on the spot). */
  private readonly mainView = new SplatView()
  private readonly otherViews = new Map<string, SplatView>()
  private readonly pending = new Map<number, Layout>()
  private lastSignature = ''
  private dirty = true
  private contentVersion = 0
  private quality: SplatQualityName = 'medium'
  private frame: SplatFrame = { quality: 'medium', toneRow: -1, exposure: 1, mood: [1, 1, 1], time: 0, viewportHeight: 1 }
  private now = 0
  private stamp = 0
  private frameCamera: Camera | null = null
  private readonly frameCameraState = new Float32Array(32)
  private drawables: SplatInstance[] = []

  constructor(readonly options: SplatSystemOptions) {
    this.ownDecoder = options.decoder
    this.object.name = 'Splats'
    this.objectTexture = this.makeObjectTexture()
    this.lutTexture = new DataTexture(inverseToneLut(), INVERSE_LUT_SIZE, TONE_CURVES.length, RedFormat, FloatType)
    this.lutTexture.minFilter = this.lutTexture.magFilter = NearestFilter
    this.lutTexture.needsUpdate = true
    this.emptyU = uintTexture(new Uint32Array(4), 1, 1, RGBAIntegerFormat, 'RGBA32UI')

    const g = this.geometry
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    g.instanceCount = 0

    const make = (defines: Record<string, string | number>) => {
      const m = new ShaderMaterial({
        glslVersion: GLSL3,
        vertexShader: splatVertex,
        fragmentShader: splatFragment,
        uniforms: {
          uOrder: { value: this.emptyU },
          uPrep0: { value: this.emptyU },
          uPrep1: { value: this.emptyU },
          uViewport: { value: new Vector2(1, 1) },
          uKernel: { value: 2.83 },
          uDepthAlpha: { value: 0.5 },
          uMaskColor: { value: new Vector4() },
        },
        defines,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        toneMapped: false,
      })
      return m
    }
    this.colorMaterial = make({})
    this.colorMaterial.blending = CustomBlending
    this.colorMaterial.blendSrc = OneFactor
    this.colorMaterial.blendDst = OneMinusSrcAlphaFactor
    this.colorMaterial.blendSrcAlpha = OneFactor
    this.colorMaterial.blendDstAlpha = OneMinusSrcAlphaFactor
    this.depthMaterial = make({ DEPTH_PASS: 1 })
    this.depthMaterial.colorWrite = false
    this.depthMaterial.depthWrite = true
    this.maskMaterials = [make({ MASK_PASS: 1 }), make({ MASK_PASS: 2 })]
    for (const m of this.maskMaterials) {
      // As the outline's own mask: channels combined with MAX blending.
      m.transparent = false
      m.blending = CustomBlending
      m.blendEquation = MaxEquation
      m.blendSrc = OneFactor
      m.blendDst = OneFactor
    }

    this.prepBase = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: prepVertex,
      fragmentShader: prepFragment,
      uniforms: {},
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
    })

    this.colorMesh = new Mesh(this.geometry, this.colorMaterial)
    this.depthMesh = new Mesh(this.geometry, this.depthMaterial)
    for (const mesh of [this.colorMesh, this.depthMesh]) {
      mesh.frustumCulled = false
      mesh.castShadow = false
      mesh.receiveShadow = false
      mesh.raycast = () => {}
      mesh.onBeforeRender = (renderer, scene, camera, geometry, material) => this.beforeDraw(renderer, scene, camera, geometry as InstancedBufferGeometry, material)
      this.object.add(mesh)
    }
    // Before every other transparent thing, colour first.
    this.colorMesh.renderOrder = -1_000_001
    this.depthMesh.renderOrder = -1_000_000
    this.colorMesh.name = 'Splats (colour)'
    this.depthMesh.name = 'Splats (depth)'
    this.object.visible = false

    this.sorter.onResult = (r) => this.applyOrder(r)
  }

  get decoder(): SplatDecoder {
    return this.ownDecoder ?? defaultDecoder
  }

  static cloudKey(component: Pick<SplatComponent, 'file' | 'edits'>): string {
    return `${component.file}\n${editsPathFor(component)}`
  }

  // --- clouds

  acquire(component: SplatComponent): SplatCloudEntry {
    const key = SplatSystem.cloudKey(component)
    let entry = this.clouds.get(key)
    if (!entry) {
      entry = new SplatCloudEntry(key, component.file, editsPathFor(component), this)
      this.clouds.set(key, entry)
      void entry.load()
    }
    entry.refs++
    return entry
  }

  release(entry: SplatCloudEntry): void {
    entry.refs--
    if (entry.refs > 0) return
    this.clouds.delete(entry.key)
    entry.dispose()
    this.changed(true)
  }

  /** A cloud shown from data made by code (tests, synthetic content, previews), keyed by a name. */
  cloudFromData(key: string, data: DecodedSplat): SplatCloudEntry {
    let entry = this.clouds.get(key)
    if (!entry) {
      entry = new SplatCloudEntry(key, key, '', this)
      this.clouds.set(key, entry)
    }
    entry.setData(data, 'ready')
    return entry
  }

  /** Fully loaded clouds (to hand to Play, see provided.ts). */
  readyClouds(): { key: string; data: DecodedSplat }[] {
    const out: { key: string; data: DecodedSplat }[] = []
    for (const e of this.clouds.values()) if (e.state === 'ready' && e.data && e.editsPath) out.push({ key: e.key, data: e.data })
    return out
  }

  /** A project file changed: reload the splats that use it (the file or its edits). */
  fileChanged(path: string): void {
    for (const entry of this.clouds.values()) if (entry.path === path || entry.editsPath === path) void entry.load()
  }

  cloudChanged(entry: SplatCloudEntry): void {
    for (const i of this.instances) if (i.cloud === entry) i.refreshProxy()
    this.changed(true)
  }

  // --- instances

  private makeObjectTexture(): DataTexture {
    const rows = this.objectData.length / (OBJECT_TEXELS * 4)
    const t = new DataTexture(this.objectData, OBJECT_TEXELS, rows, RGBAFormat, FloatType)
    t.minFilter = t.magFilter = NearestFilter
    t.needsUpdate = true
    return t
  }

  /** Adds a splat for an object (its group `owner`). There is no limit on the number of objects. */
  add(owner: Object3D, component: SplatComponent, entityId: string): SplatInstance {
    const instance = new SplatInstance(this, owner, component, entityId)
    this.instances.add(instance)
    let slot = this.slots.indexOf(null)
    if (slot < 0) {
      slot = this.slots.length
      this.slots.push(null)
    }
    this.slots[slot] = instance
    instance.slot = slot
    const needed = this.slots.length * OBJECT_TEXELS * 4
    if (needed > this.objectData.length) {
      const grown = new Float32Array(Math.max(needed, this.objectData.length * 2))
      grown.set(this.objectData)
      this.objectData = grown
      this.objectTexture.dispose()
      this.objectTexture = this.makeObjectTexture()
    }
    this.changed(true)
    return instance
  }

  removeInstance(instance: SplatInstance): void {
    if (!this.instances.delete(instance)) return
    if (instance.slot >= 0) {
      this.slots[instance.slot] = null
      // Hidden until no order contains it.
      this.objectData.fill(0, instance.slot * OBJECT_TEXELS * 4, (instance.slot + 1) * OBJECT_TEXELS * 4)
      this.objectTexture.needsUpdate = true
    }
    this.changed(true)
  }

  get size(): number {
    return this.instances.size
  }

  instancesOf(entityId: string): SplatInstance[] {
    return [...this.instances].filter((i) => i.entityId === entityId)
  }

  /** Something visible changed; `resort` also asks for a new order. */
  changed(resort = false): void {
    if (resort) {
      this.dirty = true
      this.contentVersion++
    }
    this.options.onChange?.()
  }

  /** Any instance still loading, fading or appearing (the host keeps drawing frames). */
  get animating(): boolean {
    for (const e of this.clouds.values()) if (e.uploading) return true
    for (const i of this.instances) {
      if (i.animating) return true
      if (i.appearAt !== null && this.now - i.appearAt < APPEAR_SECONDS) return true
    }
    return false
  }

  private writeObject(instance: SplatInstance): void {
    const o = instance.slot * OBJECT_TEXELS * 4
    const d = this.objectData
    const c = instance.settings
    const shown = instance.drawable
    const m = instance.matrix(_m).elements
    // Rows of the 3x4 (file frame -> world).
    d[o] = m[0]!; d[o + 1] = m[4]!; d[o + 2] = m[8]!; d[o + 3] = m[12]!
    d[o + 4] = m[1]!; d[o + 5] = m[5]!; d[o + 6] = m[9]!; d[o + 7] = m[13]!
    d[o + 8] = m[2]!; d[o + 9] = m[6]!; d[o + 10] = m[10]!; d[o + 11] = m[14]!
    _color.set(c.tint) // linear (three's color management converts the hex)
    const appear = instance.appearAt === null ? 0 : Math.min(1, (this.now - instance.appearAt) / APPEAR_SECONDS)
    const opacity = shown ? c.opacity * instance.currentFade(this.now) * smooth(appear) : 0
    d[o + 12] = _color.r * c.brightness
    d[o + 13] = _color.g * c.brightness
    d[o + 14] = _color.b * c.brightness
    d[o + 15] = opacity
    const e = instance.effect
    d[o + 16] = c.saturation
    d[o + 17] = c.followMood ? 1 : 0
    d[o + 18] = 0
    d[o + 19] = e.kind === 'dissolve' ? 1 : e.kind === 'reveal' ? 2 : e.kind === 'wind' ? 3 : 0
    if (e.kind === 'dissolve') d.set([Math.max(0, Math.min(1, e.amount)), 0, 0, 0], o + 20)
    else if (e.kind === 'reveal') d.set([e.center[0], e.center[1], e.center[2], Math.max(0.001, e.radius)], o + 20)
    else if (e.kind === 'wind') d.set([e.strength, e.base ?? m[13]!, 0, 0], o + 20)
    else d.fill(0, o + 20, o + 24)
    d[o + 24] = instance.selected ? 1 : 0
    d[o + 25] = instance.hovered ? 1 : 0
  }

  // --- each frame

  /**
   * Before drawing a frame: the object table and (when the camera moved or
   * something changed) a new drawn list for the frame's camera. `sync` sorts
   * on this thread now (one-off pictures: thumbnails, captures).
   */
  prepare(camera: Camera, frame: SplatFrame, options: { sync?: boolean } = {}): void {
    this.now = frame.time
    this.quality = frame.quality
    this.frame = frame
    this.stamp++
    const q = SPLAT_QUALITY[frame.quality]
    this.object.visible = this.instances.size > 0
    if (!this.object.visible) return
    camera.updateMatrixWorld()
    this.frameCamera = camera
    this.frameCameraState.set(camera.matrixWorld.elements, 0)
    this.frameCameraState.set(camera.projectionMatrix.elements, 16)
    const drawable: SplatInstance[] = []
    for (const i of this.instances) if (i.drawable) drawable.push(i)
    this.drawables = drawable
    // Big textures go up a slice per frame; higher-order colour when this Quality draws it.
    for (const i of drawable) {
      i.cloud!.pumpUpload()
      i.cloud!.ensureSH(q.shDegree)
    }
    // One-off pictures (thumbnails, captures) show everything at once, without the fade-in.
    if (options.sync) for (const i of drawable) i.appearAt = this.now - APPEAR_SECONDS
    for (const i of this.instances) this.writeObject(i)
    this.objectTexture.needsUpdate = true
    for (const m of [this.colorMaterial, this.depthMaterial, ...this.maskMaterials]) {
      m.uniforms.uDepthAlpha!.value = q.depthAlpha
      m.uniforms.uKernel!.value = q.kernel
    }

    // A new drawn list when the camera moved (turning needs none: splats are sorted by distance) or objects changed.
    const sig = signature(camera, drawable, frame.quality)
    if (!this.dirty && sig === this.lastSignature) return
    this.dirty = false
    this.lastSignature = sig
    const layout = this.layoutFor(drawable, camera, frame.viewportHeight, frame.quality)
    if (options.sync || (this.mainView.count === 0 && layout.total <= 400_000)) {
      this.pending.clear()
      const r = this.sorter.sortNow(layout.items, layout.total)
      this.installMain(layout, r)
    } else {
      const id = this.sorter.request(layout.items, layout.total)
      this.pending.set(id, layout)
    }
  }

  /** The drawn list for a camera: level of detail, grouped by file. */
  private layoutFor(drawable: SplatInstance[], camera: Camera, viewportHeight: number, quality: SplatQualityName): Layout {
    const q = SPLAT_QUALITY[quality]
    const sources: LodSource[] = drawable.map((i) => {
      const data = i.cloud!.data!
      const matrix = i.matrix(new Matrix4())
      return { nodes: data.nodes, nodeCount: data.nodeCount, matrix, scale: matrix.getMaxScaleOnAxis(), detail: i.settings.detail }
    })
    const choice = selectLod(sources, camera, viewportHeight, q.budget, q.lodPixels)
    camera.getWorldPosition(_camPos)
    const cam: [number, number, number] = [_camPos.x, _camPos.y, _camPos.z]
    // Group by file: one preprocessing draw per file.
    const byCloud = new Map<SplatCloudEntry, number[]>()
    drawable.forEach((inst, k) => {
      if (!choice.runs[k]!.length) return
      const list = byCloud.get(inst.cloud!) ?? []
      list.push(k)
      byCloud.set(inst.cloud!, list)
    })
    let runCount = 0
    for (const r of choice.runs) runCount += r.length / 2
    const runs = new Uint32Array(Math.max(1, runCount) * 4)
    const blocks: Block[] = []
    const items: SortItem[] = []
    let r = 0
    let base = 0
    for (const [cloud, ks] of byCloud) {
      const block: Block = { cloud, version: cloud.version, runOffset: r, runCount: 0, base, count: 0 }
      for (const k of ks) {
        const inst = drawable[k]!
        const list = choice.runs[k]!
        for (let j = 0; j < list.length; j += 2) {
          runs[r * 4] = block.count
          runs[r * 4 + 1] = list[j + 1]!
          runs[r * 4 + 2] = inst.slot
          runs[r * 4 + 3] = list[j]!
          block.count += list[j + 1]!
          r++
        }
        const e = sources[k]!.matrix.elements
        items.push({ cloud: cloud.id, m: [e[0]!, e[4]!, e[8]!, e[12]!, e[1]!, e[5]!, e[9]!, e[13]!, e[2]!, e[6]!, e[10]!, e[14]!], cam, runs: list })
      }
      block.runCount = r - block.runOffset
      base += block.count
      blocks.push(block)
    }
    return { blocks, runs, runCount: r, total: base, items }
  }

  private installMain(layout: Layout, r: SortResult): void {
    this.mainView.install(layout, r.order, r.count)
    this.sorter.recycle(r.order)
    // Objects in this order appear (fade in) from now.
    for (const i of this.instances) if (i.appearAt === null && i.drawable) i.appearAt = this.now
    this.options.onChange?.()
  }

  private applyOrder(r: SortResult): void {
    const layout = this.pending.get(r.id)
    if (!layout) return
    for (const id of [...this.pending.keys()]) if (id <= r.id) this.pending.delete(id)
    this.installMain(layout, r)
  }

  /** The view for a camera drawing the scene: the frame's, or one sorted for this camera now. */
  private viewFor(camera: Camera, height: number): SplatView {
    camera.updateMatrixWorld()
    if (camera === this.frameCamera && sameState(camera, this.frameCameraState)) return this.mainView
    const key = [...camera.matrixWorld.elements, ...camera.projectionMatrix.elements].map((v) => v.toFixed(5)).join(',') + `|${this.contentVersion}|${this.quality}|${height}`
    let view = this.otherViews.get(key)
    if (!view) {
      const layout = this.layoutFor(this.drawables, camera, height, this.quality)
      const r = this.sorter.sortNow(layout.items, layout.total)
      view = new SplatView()
      view.install(layout, r.order, r.count)
      this.otherViews.set(key, view)
      // Keep a few (mood previews draw from fixed cameras again and again).
      if (this.otherViews.size > 4) {
        let oldest: string | null = null
        let t = Infinity
        for (const [k, v] of this.otherViews) if (v.lastUsed < t) ((t = v.lastUsed), (oldest = k))
        if (oldest) {
          this.otherViews.get(oldest)!.dispose()
          this.otherViews.delete(oldest)
        }
      }
    }
    view.lastUsed = performance.now()
    return view
  }

  /** Preprocesses a view's splats for a camera (once per frame, camera and size). */
  private ensurePrep(renderer: WebGLRenderer, scene: Scene, camera: Camera, view: SplatView, width: number, height: number): void {
    if (!view.count) return
    camera.updateMatrixWorld()
    const key = `${this.stamp}|${view.version}|${width}x${height}|${camera.uuid}|${camera.matrixWorld.elements.join(',')}|${camera.projectionMatrix.elements.join(',')}`
    if (key === view.prepKey) return
    view.prepKey = key
    const target = view.targetFor(view.count)
    const f = this.frame
    const q = SPLAT_QUALITY[this.quality]
    camera.getWorldPosition(_camPos)
    const ortho = (camera as { isOrthographicCamera?: boolean }).isOrthographicCamera ? 1 : 0
    const p = camera.projectionMatrix.elements
    const follow = new Vector3(...f.mood).multiplyScalar(f.toneRow >= 0 ? 1 / REFERENCE_EXPOSURE : 1)
    const fixed = f.toneRow >= 0 ? 1 / Math.max(0.01, f.exposure) : 1
    const fog = scene.fog as { isFogExp2?: boolean; isFog?: boolean; color: Color; density?: number; near?: number; far?: number } | null
    const fogMode = fog?.isFogExp2 ? 1 : fog?.isFog ? 2 : 0
    view.blocks.forEach((block, i) => {
      let pts = this.prepPoints[i]
      if (!pts) {
        const g = new InstancedBufferGeometry()
        g.setAttribute('position', new BufferAttribute(new Float32Array(3), 3))
        const m = this.prepBase.clone()
        m.uniforms = {
          uData: { value: null }, uSH: { value: this.emptyU }, uShStored: { value: 0 }, uShUse: { value: 0 }, uShScale: { value: 1 },
          uRuns: { value: null }, uRunOffset: { value: 0 }, uRunCount: { value: 0 }, uBase: { value: 0 }, uPrepSize: { value: new Vector2() },
          uObjects: { value: null }, uInvTone: { value: this.lutTexture }, uToneRow: { value: -1 }, uMoodFollow: { value: new Vector3(1, 1, 1) }, uMoodFixed: { value: 1 },
          uView: { value: new Matrix4() }, uProj: { value: new Matrix4() }, uCamPos: { value: new Vector3() }, uViewport: { value: new Vector2() }, uFocal: { value: new Vector2() },
          uOrtho: { value: 0 }, uTime: { value: 0 }, uMaxRadius: { value: 1024 },
          uFogMode: { value: 0 }, fogColor: { value: new Color() }, fogDensity: { value: 0 }, fogNear: { value: 1 }, fogFar: { value: 1000 },
          worldFogParams: worldFogUniforms.worldFogParams, worldFogRayleigh: worldFogUniforms.worldFogRayleigh, worldFogMie: worldFogUniforms.worldFogMie, worldFogSun: worldFogUniforms.worldFogSun,
        }
        pts = new Points(g, m)
        pts.frustumCulled = false
        this.prepPoints.push(pts)
        this.prepScene.add(pts)
      }
      const live = !!block.cloud.texture && block.cloud.version === block.version
      pts.visible = live
      if (!live) return
      pts.geometry.instanceCount = block.count
      const u = pts.material.uniforms
      u.uData!.value = block.cloud.texture
      const shUse = Math.min(q.shDegree, block.cloud.shDegree)
      u.uSH!.value = block.cloud.shTexture ?? this.emptyU
      u.uShStored!.value = block.cloud.shTexture ? block.cloud.shDegree : 0
      u.uShUse!.value = shUse
      u.uShScale!.value = block.cloud.shScale
      u.uRuns!.value = view.runTex
      u.uRunOffset!.value = block.runOffset
      u.uRunCount!.value = block.runCount
      u.uBase!.value = block.base
      ;(u.uPrepSize!.value as Vector2).set(target.width, target.height)
      u.uObjects!.value = this.objectTexture
      u.uToneRow!.value = f.toneRow
      ;(u.uMoodFollow!.value as Vector3).copy(follow)
      u.uMoodFixed!.value = fixed
      ;(u.uView!.value as Matrix4).copy(camera.matrixWorldInverse)
      ;(u.uProj!.value as Matrix4).copy(camera.projectionMatrix)
      ;(u.uCamPos!.value as Vector3).copy(_camPos)
      ;(u.uViewport!.value as Vector2).set(width, height)
      ;(u.uFocal!.value as Vector2).set((p[0]! * width) / 2, (p[5]! * height) / 2)
      u.uOrtho!.value = ortho
      u.uTime!.value = f.time
      u.uFogMode!.value = fogMode
      if (fog) {
        ;(u.fogColor!.value as Color).copy(fog.color)
        u.fogDensity!.value = fog.density ?? 0
        u.fogNear!.value = fog.near ?? 1
        u.fogFar!.value = fog.far ?? 1000
      }
    })
    for (let i = view.blocks.length; i < this.prepPoints.length; i++) this.prepPoints[i]!.visible = false
    // A nested render (as three's Reflector does), state restored afterwards.
    const savedTarget = renderer.getRenderTarget()
    renderer.getCurrentViewport(_vp4)
    const savedViewport = _vp4.clone()
    renderer.getScissor(_scissor)
    const savedScissor = _scissor.clone()
    const savedScissorTest = renderer.getScissorTest()
    const savedAutoClear = renderer.autoClear
    renderer.autoClear = false
    renderer.setScissorTest(false)
    renderer.setRenderTarget(target)
    renderer.render(this.prepScene, this.prepCamera)
    renderer.setRenderTarget(savedTarget)
    renderer.autoClear = savedAutoClear
    renderer.setScissor(savedScissor)
    renderer.setScissorTest(savedScissorTest)
    renderer.state.viewport(savedViewport)
    void q
  }

  private beforeDraw(renderer: WebGLRenderer, scene: Scene, camera: Camera, geometry: InstancedBufferGeometry, material: Material): void {
    const mine = material === this.colorMaterial || material === this.depthMaterial || this.maskMaterials.includes(material as ShaderMaterial)
    if (!mine || !this.drawables.length) {
      // Drawn with a scene-wide override (outline prepass, other tools), or nothing to draw.
      geometry.instanceCount = 0
      return
    }
    renderer.getCurrentViewport(_vp4)
    const target = renderer.getRenderTarget()
    const width = _vp4.z > 1 ? _vp4.z : target ? target.width : renderer.getDrawingBufferSize(_v2).x
    const height = _vp4.w > 1 ? _vp4.w : target ? target.height : renderer.getDrawingBufferSize(_v2).y
    const view = this.viewFor(camera, height)
    this.ensurePrep(renderer, scene, camera, view, width, height)
    geometry.instanceCount = view.target ? view.count : 0
    const u = (material as ShaderMaterial).uniforms
    u.uOrder!.value = view.orderTex ?? this.emptyU
    u.uPrep0!.value = view.target?.textures[0] ?? this.emptyU
    u.uPrep1!.value = view.target?.textures[1] ?? this.emptyU
    ;(u.uViewport!.value as Vector2).set(width, height)
  }

  /**
   * Draws the selected (channel 1) or hovered (2) splat objects into the
   * editor's outline mask with `color`, with or without the depth test.
   */
  drawMask(renderer: WebGLRenderer, camera: Camera, channel: 1 | 2, color: [number, number, number, number], depthTest: boolean): void {
    if (!this.mainView.count) return
    const m = this.maskMaterials[channel - 1]!
    ;(m.uniforms.uMaskColor!.value as Vector4).set(color[0], color[1], color[2], color[3])
    m.depthTest = depthTest
    m.depthWrite = false
    const saved = this.colorMesh.material
    const layers = this.colorMesh.layers.mask
    this.colorMesh.material = m
    // The outline draws with the camera on its highlight layers: be on all of them for this one draw.
    this.colorMesh.layers.enableAll()
    try {
      renderer.render(this.colorMesh, camera)
    } finally {
      this.colorMesh.material = saved
      this.colorMesh.layers.mask = layers
    }
  }

  /** True when some selected or hovered object has a splat (the outline then draws its mask). */
  hasHighlight(): boolean {
    for (const i of this.instances) if ((i.selected || i.hovered) && i.drawable) return true
    return false
  }

  stats(): SplatStats {
    let splats = 0
    let gpu = 0
    let loading = 0
    for (const e of this.clouds.values()) {
      splats += e.data?.originalCount ?? 0
      gpu += e.gpuBytes
      if (e.state === 'loading' || e.state === 'coarse') loading++
    }
    gpu += this.mainView.gpuBytes + this.objectData.byteLength
    for (const v of this.otherViews.values()) gpu += v.gpuBytes
    return { objects: this.instances.size, files: this.clouds.size, splats, drawn: this.mainView.count, gpuBytes: gpu, sortMs: this.sorter.lastMs, loading }
  }

  /** Quality used for the last frame. */
  get currentQuality(): SplatQualityName {
    return this.quality
  }

  dispose(): void {
    for (const i of [...this.instances]) i.dispose()
    for (const e of this.clouds.values()) e.dispose()
    this.clouds.clear()
    this.sorter.dispose()
    this.geometry.dispose()
    this.colorMaterial.dispose()
    this.depthMaterial.dispose()
    for (const m of this.maskMaterials) m.dispose()
    for (const p of this.prepPoints) {
      p.geometry.dispose()
      p.material.dispose()
    }
    this.prepBase.dispose()
    this.mainView.dispose()
    for (const v of this.otherViews.values()) v.dispose()
    this.objectTexture.dispose()
    this.lutTexture.dispose()
    this.emptyU.dispose()
    this.object.removeFromParent()
  }
}

const APPEAR_SECONDS = 0.35
/** Texture rows sent to the GPU per frame for big files (4096 texels, 64 KB each: 8 MB per frame). */
const UPLOAD_ROWS_PER_FRAME = 128
const smooth = (t: number) => t * t * (3 - 2 * t)

function sameState(camera: Camera, state: Float32Array): boolean {
  const a = camera.matrixWorld.elements
  const b = camera.projectionMatrix.elements
  for (let i = 0; i < 16; i++) if (Math.fround(a[i]!) !== state[i] || Math.fround(b[i]!) !== state[16 + i]) return false
  return true
}

/**
 * A short text that changes when the drawn list must change: the camera's
 * position (1 cm), its direction in steps of about 10 degrees (the level of
 * detail keeps what is out of view coarse, so smaller turns change little),
 * its lens, and the drawn objects and their placement.
 */
function signature(camera: Camera, drawable: SplatInstance[], quality: string): string {
  const r = (v: number, k = 2000) => Math.round(v * k) / k
  camera.getWorldPosition(_camPos)
  camera.getWorldDirection(_camDir)
  const parts: (string | number)[] = [quality, r(_camPos.x, 100), r(_camPos.y, 100), r(_camPos.z, 100), r(_camDir.x, 6), r(_camDir.y, 6), r(_camDir.z, 6)]
  for (const v of camera.projectionMatrix.elements) parts.push(r(v))
  for (const i of drawable) {
    parts.push(i.slot, i.cloud!.version, i.settings.detail)
    i.owner.updateWorldMatrix(true, false)
    for (const v of i.owner.matrixWorld.elements) parts.push(r(v))
    parts.push(...splatFixMatrix(i.settings).map((v) => r(v)))
  }
  return parts.join(',')
}
