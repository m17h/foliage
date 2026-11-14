/**
 * Everything a terrain draws, shared by the editor viewport and the game
 * (like sprites and models): the ground (CDLOD chunks, see lod.ts, with the
 * material of material.ts), water, scattered objects and ground cover.
 *
 * Data lives in a `TerrainData` (shared/terrain); the view listens to its
 * changes and uploads only the changed samples to the GPU before the next
 * frame (`prepare`), so a brush stroke costs a few small texture updates.
 *
 * A terrain is placed by its entity's position only: rotation and scale are
 * ignored (heights, physics and queries are axis-aligned).
 */
import {
  Box2,
  Color,
  Box3,
  BufferAttribute,
  ClampToEdgeWrapping,
  DataArrayTexture,
  DataTexture,
  FloatType,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  NearestFilter,
  Quaternion,
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  Sphere,
  SRGBColorSpace,
  UnsignedByteType,
  Vector2,
  Vector3,
  type Camera,
  type Intersection,
  type Raycaster,
  type WebGLRenderer,
} from 'three'
import { MAX_LAYERS, type TerrainDoc } from '@shared/terrain/format'
import type { SampleRect, TerrainData, TileKey } from '@shared/terrain/data'
import { GRID, HeightTree, lodRanges, morphRanges, selectChunks, type LodChunk } from './lod'
import { createTerrainDepthMaterial, createTerrainDistanceMaterial, createTerrainMaterial, createTerrainUniforms, MAX_LOD_LEVELS, type TerrainUniforms } from './material'
import { GROUND_SURFACE, GROUND_TEXTURE_SIZE, groundMaterialPixels, groundMaterialReady, groundPlaceholderPixels } from './textures'
import { requestGroundPixels } from './ground-cache'
import { groundTextureSize } from './quality'
import { isGroundMaterial, layerLookNow, layerSwatch, loadLayerLook, type LayerLook } from './layer-materials'
import { createWater } from './water'
import { TerrainHorizon } from './horizon'
import { ScatterView } from './scatter-view'
import type { ModelAssets } from '../render/models'

export interface TerrainViewOptions {
  url(path: string): string
  models?: ModelAssets
  /** Something finished loading or changed: draw again. */
  onChange?(): void
  warn?(message: string): void
}

export interface BrushCursor {
  x: number
  z: number
  radius: number
  falloff: number
  color: [number, number, number]
  /** 0..1 brightness. */
  strength?: number
  /** Ramp: the start point. */
  from?: [number, number] | null
}

/** The grid every chunk is drawn with: (GRID + 1)^2 vertices in [0, 1] on XZ, plus a skirt ring at y = -1. */
function chunkGeometry(): InstancedBufferGeometry {
  const side = GRID + 1
  const positions: number[] = []
  for (let z = 0; z < side; z++) for (let x = 0; x < side; x++) positions.push(x / GRID, 0, z / GRID)
  const indices: number[] = []
  for (let z = 0; z < GRID; z++) {
    for (let x = 0; x < GRID; x++) {
      const a = z * side + x
      const b = a + 1
      const c = a + side
      const d = c + 1
      // Alternate the diagonal so slopes look the same in every direction.
      if ((x + z) % 2 === 0) indices.push(a, c, b, b, c, d)
      else indices.push(a, c, d, a, d, b)
    }
  }
  // Skirt: border vertices again, hanging down.
  const border: number[] = []
  for (let x = 0; x < GRID; x++) border.push(x)
  for (let z = 0; z < GRID; z++) border.push(z * side + GRID)
  for (let x = GRID; x > 0; x--) border.push(GRID * side + x)
  for (let z = GRID; z > 0; z--) border.push(z * side)
  const skirtStart = positions.length / 3
  for (const i of border) positions.push(positions[i * 3]!, -1, positions[i * 3 + 2]!)
  for (let k = 0; k < border.length; k++) {
    const a = border[k]!
    const b = border[(k + 1) % border.length]!
    const sa = skirtStart + k
    const sb = skirtStart + ((k + 1) % border.length)
    indices.push(a, sa, b, b, sa, sb, a, b, sa, b, sb, sa)
  }
  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  geometry.setIndex(indices)
  return geometry
}

const _cam = new Vector3()
const _tint = new Color()
const _origin = new Vector3()
const _frustum = new Frustum()
const _pm = new Matrix4()
const _box = new Box3()
const _box2 = new Box2()
const _v2 = new Vector2()

/** A terrain's root object: follows its parent's position only. */
class TerrainRoot extends Group {
  override updateMatrixWorld(force?: boolean): void {
    if (this.matrixWorldAutoUpdate) {
      const parent = this.parent
      if (parent) {
        parent.matrixWorld.decompose(_origin, _q, _s)
        this.matrixWorld.makeTranslation(_origin.x, _origin.y, _origin.z)
      } else this.matrixWorld.identity()
      this.matrix.copy(this.matrixWorld)
      if (parent) this.matrix.premultiply(_pm.copy(parent.matrixWorld).invert())
      this.matrixWorldNeedsUpdate = false
    }
    for (const child of this.children) child.updateMatrixWorld(force || true)
  }
  override updateWorldMatrix(updateParents: boolean, updateChildren: boolean): void {
    if (updateParents && this.parent) this.parent.updateWorldMatrix(true, false)
    const parent = this.parent
    if (parent) {
      parent.matrixWorld.decompose(_origin, _q, _s)
      this.matrixWorld.makeTranslation(_origin.x, _origin.y, _origin.z)
    } else this.matrixWorld.identity()
    if (updateChildren) for (const child of this.children) child.updateWorldMatrix(false, true)
  }
}
const _q = new Quaternion()
const _s = new Vector3()

export class TerrainView {
  readonly object: Group = new TerrainRoot()
  readonly ground: Mesh
  readonly uniforms: TerrainUniforms = createTerrainUniforms()
  readonly scatter: ScatterView
  private readonly water = createWater()
  /** Distant land around the terrain out to the horizon (terrains of 256 m and more). */
  private readonly horizon = new TerrainHorizon(this.uniforms)
  private readonly geometry = chunkGeometry()
  private chunkAttribute: InstancedBufferAttribute
  private readonly chunks: LodChunk[] = []
  private doc: TerrainDoc | null = null
  private data: TerrainData | null = null
  private tree: HeightTree | null = null
  private heightTexture: DataTexture | null = null
  private normalTexture: DataTexture | null = null
  private splat: [DataTexture, DataTexture] | null = null
  private layerTexture: DataArrayTexture | null = null
  private normals: Uint8Array | null = null
  private splatBytes: [Uint8Array, Uint8Array] | null = null
  private dirtyH: SampleRect | null = null
  private dirtyP: SampleRect | null = null
  private uploaded = false
  private ranges: number[] = []
  private layerKey = ''
  /** Pixels per side of the layer textures now (Quality: groundTextureSize). */
  private layerSize = GROUND_TEXTURE_SIZE
  private readonly listener = (kind: 'h' | 'p' | 'c' | 'o', rect: SampleRect | null, key?: TileKey) => this.onDataChange(kind, rect, key)
  private disposed = false
  /** Chunks drawn last frame. */
  chunkCount = 0

  constructor(private readonly options: TerrainViewOptions) {
    this.object.name = 'Terrain'
    // Effects and weather find terrains (ground heights) by this.
    this.object.userData.terrainView = this
    const material = createTerrainMaterial(this.uniforms)
    this.chunkAttribute = new InstancedBufferAttribute(new Float32Array(4 * 1024), 4)
    this.geometry.setAttribute('chunk', this.chunkAttribute)
    this.geometry.instanceCount = 0
    this.ground = new Mesh(this.geometry, material)
    this.ground.name = 'Terrain ground'
    this.ground.frustumCulled = false
    this.ground.castShadow = true
    this.ground.receiveShadow = true
    this.ground.customDepthMaterial = createTerrainDepthMaterial(this.uniforms)
    this.ground.customDistanceMaterial = createTerrainDistanceMaterial(this.uniforms)
    this.ground.raycast = (raycaster, intersects) => this.raycast(raycaster, intersects)
    this.scatter = new ScatterView({ url: options.url, models: options.models, onChange: () => options.onChange?.(), warn: options.warn })
    this.object.add(this.ground, this.horizon.mesh, this.water.mesh, this.water.underwater, this.scatter.group)
  }

  get terrainData(): TerrainData | null {
    return this.data
  }

  get terrainDoc(): TerrainDoc | null {
    return this.doc
  }

  /** Shows a terrain (or the new description of the same one). */
  setTerrain(doc: TerrainDoc, data: TerrainData): void {
    const sameData = data === this.data
    this.doc = doc
    if (!sameData) {
      this.data?.listeners.delete(this.listener)
      this.data = data
      data.listeners.add(this.listener)
      this.buildTextures(data)
      this.tree = new HeightTree(data.n, data.resolution)
      this.tree.update(data.heights)
      this.uploaded = false
    }
    const levels = this.tree!.levels
    this.ranges = lodRanges(data.cell, Math.min(MAX_LOD_LEVELS, levels), doc.detail)
    const morph = morphRanges(this.ranges)
    for (let l = 0; l < MAX_LOD_LEVELS; l++) {
      const [start, end] = morph[Math.min(l, morph.length - 1)]!
      this.uniforms.uMorph.value[l]!.set(start, 1 / Math.max(1e-3, end - start))
    }
    this.uniforms.uTerrain.value.set(data.n, data.cell, data.half, GRID)
    this.updateLayers(doc)
    this.water.uniforms.tHeight.value = this.heightTexture
    const u = this.uniforms
    Object.assign(this.water.uniforms.bed, { tSplat0: u.tSplat0, tSplat1: u.tSplat1, tLayers: u.tLayers, uLayerTiling: u.uLayerTiling, uLayerTint: u.uLayerTint })
    this.water.uniforms.uTerrain.value.copy(this.uniforms.uTerrain.value)
    this.water.apply(doc.water, doc.size)
    {
      const [lo, hi] = data.cachedBounds()
      this.horizon.set(data.half, lo, hi - lo)
      this.horizon.mesh.visible = doc.horizon && doc.size >= 256
    }
    this.scatter.setTerrain(doc, data)
    this.updateBounds()
    this.options.onChange?.()
  }

  private buildTextures(data: TerrainData): void {
    this.heightTexture?.dispose()
    this.normalTexture?.dispose()
    this.splat?.forEach((t) => t.dispose())
    const n = data.n
    const height = new DataTexture(data.heights, n, n, RedFormat, FloatType)
    height.magFilter = NearestFilter
    height.minFilter = NearestFilter
    height.generateMipmaps = false
    height.wrapS = height.wrapT = ClampToEdgeWrapping
    height.unpackAlignment = 1
    height.needsUpdate = true
    this.heightTexture = height
    this.normals = new Uint8Array(n * n * 4)
    const normal = new DataTexture(this.normals, n, n, RGBAFormat, UnsignedByteType)
    this.configureLinear(normal)
    this.normalTexture = normal
    this.splatBytes = [new Uint8Array(n * n * 4), new Uint8Array(n * n * 4)]
    this.splat = [new DataTexture(this.splatBytes[0], n, n, RGBAFormat, UnsignedByteType), new DataTexture(this.splatBytes[1], n, n, RGBAFormat, UnsignedByteType)]
    for (const t of this.splat) this.configureLinear(t)
    const all = { x0: 0, z0: 0, x1: n, z1: n }
    this.computeNormals(all)
    this.computeSplat(all)
    this.uniforms.tHeight.value = height
    this.uniforms.tNormalMap.value = normal
    this.uniforms.tSplat0.value = this.splat[0]
    this.uniforms.tSplat1.value = this.splat[1]
    this.dirtyH = null
    this.dirtyP = null
  }

  private configureLinear(texture: DataTexture): void {
    texture.magFilter = LinearFilter
    texture.minFilter = LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.wrapS = texture.wrapT = ClampToEdgeWrapping
    texture.needsUpdate = true
  }

  /** The layer textures (rebuilt when the layers' materials change). */
  private updateLayers(doc: TerrainDoc): void {
    const u = this.uniforms
    const looks: (LayerLook | null)[] = []
    // Ground materials not made yet show a flat stand-in and arrive one at a time after (ground-cache.ts: no long hitch).
    const size = groundTextureSize()
    const pending: number[] = []
    for (let i = 0; i < MAX_LAYERS; i++) {
      const layer = doc.layers[i]
      const ref = layer?.material ?? 'grass'
      const ground = isGroundMaterial(ref)
      const wait = ground && !groundMaterialReady(ref, size)
      if (wait) pending.push(i)
      const look = ground ? { pixels: wait ? groundPlaceholderPixels(ref, size) : groundMaterialPixels(ref, size), ...GROUND_SURFACE[ref] } : layerLookNow(ref)
      looks.push(look)
      u.uLayerTiling.value[i] = layer?.tiling ?? 4
      u.uLayerRough.value[i] = look?.roughness ?? GROUND_SURFACE.grass.roughness
      u.uLayerBump.value[i] = look?.bump ?? 1
      u.uLayerTint.value[i]!.set(layer?.tint ?? '#ffffff')
      u.uLayerStrata.value[i] = /(^|:)(rock|cliff|stone|mossy-stone|cracks)$/.test(ref) ? 1 : 0
    }
    // Ground cover takes the first layer's color at its base.
    const first = doc.layers[0]
    this.scatter.shared.groundTint.value.set(layerSwatch(first?.material ?? 'grass')).multiply(_tint.set(first?.tint ?? '#ffffff')).multiplyScalar(0.85)
    const key = `${size}|${doc.layers.map((l) => l.material).join('|')}`
    if (key === this.layerKey && this.layerTexture) return
    this.layerKey = key
    this.layerSize = size
    const pixels = new Uint8Array(size * size * 4 * MAX_LAYERS)
    for (let i = 0; i < MAX_LAYERS; i++) {
      pixels.set(fitPixels(looks[i]?.pixels ?? groundPlaceholderPixels('grass', size), size), i * size * size * 4)
      const ref = doc.layers[i]?.material
      if (ref && !looks[i]) this.loadLayer(i, ref, key)
    }
    this.layerTexture?.dispose()
    const texture = new DataArrayTexture(pixels, size, size, MAX_LAYERS)
    texture.format = RGBAFormat
    texture.type = UnsignedByteType
    texture.colorSpace = SRGBColorSpace
    texture.wrapS = texture.wrapT = RepeatWrapping
    texture.magFilter = LinearFilter
    texture.minFilter = LinearMipmapLinearFilter
    texture.generateMipmaps = true
    texture.anisotropy = 8
    texture.needsUpdate = true
    this.layerTexture = texture
    u.tLayers.value = texture
    if (pending.length) this.makeGroundLater(pending, doc, key)
  }

  /** Gets the pending ground materials one after another (found or made off this frame), each drawn into its slot when ready. */
  private makeGroundLater(slots: number[], doc: TerrainDoc, key: string): void {
    const size = this.layerSize
    void (async () => {
      for (const slot of slots) {
        if (this.disposed || this.layerKey !== key) return
        const ref = doc.layers[slot]?.material ?? 'grass'
        if (!isGroundMaterial(ref)) continue
        const pixels = await requestGroundPixels(ref, size)
        const texture = this.layerTexture
        if (this.disposed || this.layerKey !== key || !texture) return
        ;(texture.image.data as Uint8Array).set(pixels, slot * size * size * 4)
        texture.needsUpdate = true
        this.options.onChange?.()
      }
    })()
  }

  /** A project material or image as a layer: drawn into its slot once loaded. */
  private loadLayer(slot: number, ref: string, key: string): void {
    void loadLayerLook(ref, {
      url: this.options.url,
      readText: async (path) => {
        const response = await fetch(this.options.url(path), { cache: 'no-store' })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return response.text()
      },
    }).then(({ look, error }) => {
      if (error) this.options.warn?.(`${error} The layer shows grass.`)
      const texture = this.layerTexture
      if (!look || !texture || this.disposed || this.layerKey !== key) return
      const size = this.layerSize
      ;(texture.image.data as Uint8Array).set(fitPixels(look.pixels, size), slot * size * size * 4)
      texture.needsUpdate = true
      this.uniforms.uLayerRough.value[slot] = look.roughness
      this.options.onChange?.()
    })
  }

  /** A project file changed: layers made from it load again. */
  reloadFile(path: string): void {
    const doc = this.doc
    if (!doc) return
    if (doc.layers.some((l) => l.material === path)) {
      this.layerKey = ''
      this.updateLayers(doc)
    }
    this.scatter.reloadSource(path)
  }

  // --- changes ----------------------------------------------------------------------

  private onDataChange(kind: 'h' | 'p' | 'c' | 'o', rect: SampleRect | null, key?: TileKey): void {
    if (kind === 'h' && rect) {
      this.dirtyH = union(this.dirtyH, rect)
      this.scatter.markHeights(rect)
    } else if (kind === 'p' && rect) this.dirtyP = union(this.dirtyP, rect)
    else if (kind === 'c' && rect) this.scatter.markCover(rect)
    else if (kind === 'o' && key !== undefined) this.scatter.markObjects(key)
    this.options.onChange?.()
  }

  private computeNormals(rect: SampleRect): void {
    const data = this.data!
    const out = this.normals!
    const n = data.n
    // The same as data.sampleNormal, inlined: this runs over millions of samples when a big terrain appears.
    const h = data.heights
    const ny = 2 * data.cell
    for (let z = rect.z0; z < rect.z1; z++) {
      const up = (z > 0 ? z - 1 : 0) * n
      const down = (z < n - 1 ? z + 1 : n - 1) * n
      const row = z * n
      for (let x = rect.x0; x < rect.x1; x++) {
        const dx = h[row + (x < n - 1 ? x + 1 : n - 1)]! - h[row + (x > 0 ? x - 1 : 0)]!
        const dz = h[down + x]! - h[up + x]!
        const k = 127.5 / Math.sqrt(dx * dx + ny * ny + dz * dz)
        const o = (row + x) * 4
        out[o] = Math.round(127.5 - dx * k)
        out[o + 1] = Math.round(127.5 + ny * k)
        out[o + 2] = Math.round(127.5 - dz * k)
        out[o + 3] = 255
      }
    }
  }

  private computeSplat(rect: SampleRect): void {
    const data = this.data!
    const [a, b] = this.splatBytes!
    const { n, count, paint } = data
    for (let z = rect.z0; z < rect.z1; z++) {
      for (let x = rect.x0; x < rect.x1; x++) {
        const i = z * n + x
        const o = i * 4
        a[o] = paint[i]!
        a[o + 1] = paint[count + i]!
        a[o + 2] = paint[2 * count + i]!
        a[o + 3] = paint[3 * count + i]!
        b[o] = paint[4 * count + i]!
        b[o + 1] = paint[5 * count + i]!
        b[o + 2] = paint[6 * count + i]!
        b[o + 3] = paint[7 * count + i]!
      }
    }
  }

  private updateBounds(): void {
    const data = this.data
    if (!data) return
    const [lo, hi] = data.cachedBounds()
    const box = (this.geometry.boundingBox ??= new Box3())
    box.min.set(-data.half, lo, -data.half)
    box.max.set(data.half, hi, data.half)
    this.geometry.boundingSphere = box.getBoundingSphere(this.geometry.boundingSphere ?? new Sphere())
  }

  /** Uploads changed samples. */
  private flush(renderer: WebGLRenderer | null): void {
    const data = this.data
    if (!data || !this.heightTexture) return
    const n = data.n
    if (this.dirtyH) {
      const r = this.dirtyH
      const grown = { x0: Math.max(0, r.x0 - 1), z0: Math.max(0, r.z0 - 1), x1: Math.min(n, r.x1 + 1), z1: Math.min(n, r.z1 + 1) }
      this.computeNormals(grown)
      this.tree?.update(data.heights, grown.x0, grown.z0, grown.x1, grown.z1)
      this.upload(renderer, this.heightTexture, grown)
      this.upload(renderer, this.normalTexture!, grown)
      this.updateBounds()
      this.dirtyH = null
    }
    if (this.dirtyP) {
      this.computeSplat(this.dirtyP)
      this.upload(renderer, this.splat![0], this.dirtyP)
      this.upload(renderer, this.splat![1], this.dirtyP)
      this.dirtyP = null
    }
  }

  /**
   * CPU-side twins of the textures, sharing their arrays but never drawn:
   * three copies from a texture's CPU data only when that texture has no GPU
   * copy (otherwise it copies GPU to GPU), so partial uploads read from these.
   */
  private readonly sources = new WeakMap<DataTexture, DataTexture>()

  private upload(renderer: WebGLRenderer | null, texture: DataTexture, rect: SampleRect): void {
    if (!renderer || !this.uploaded) {
      texture.needsUpdate = true
      return
    }
    let source = this.sources.get(texture)
    if (!source) {
      const image = texture.image as { data: ArrayBufferView; width: number; height: number }
      source = new DataTexture(image.data as never, image.width, image.height, texture.format as typeof RGBAFormat, texture.type)
      source.unpackAlignment = texture.unpackAlignment
      this.sources.set(texture, source)
    }
    _box2.min.set(rect.x0, rect.z0)
    _box2.max.set(rect.x1, rect.z1)
    renderer.copyTextureToTexture(source, texture, _box2, _v2.set(rect.x0, rect.z0))
  }

  /**
   * Call before rendering from `camera`: uploads changes, picks the chunks
   * (LOD) and what scattered things to draw. `time` in seconds animates wind
   * and water.
   */
  prepare(camera: Camera, renderer: WebGLRenderer | null, time?: number): void {
    const data = this.data
    const tree = this.tree
    if (!data || !tree || this.disposed) return
    this.object.updateWorldMatrix(true, false)
    _origin.setFromMatrixPosition(this.object.matrixWorld)
    camera.updateMatrixWorld()
    _cam.setFromMatrixPosition(camera.matrixWorld).sub(_origin)
    this.flush(renderer)
    // Quality changed the ground textures' size: the layers again at the new size.
    if (this.doc && groundTextureSize() !== this.layerSize) this.updateLayers(this.doc)
    if (renderer) this.uploaded = true
    _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    _frustum.setFromProjectionMatrix(_pm)
    const ox = _origin.x
    const oy = _origin.y
    const oz = _origin.z
    selectChunks(tree, data.cell, this.ranges, [_cam.x, _cam.y, _cam.z], (x0, y0, z0, x1, y1, z1) => {
      _box.min.set(x0 + ox, y0 + oy - 1, z0 + oz)
      _box.max.set(x1 + ox, y1 + oy + 1, z1 + oz)
      return _frustum.intersectsBox(_box)
    }, this.chunks)
    if (this.chunks.length * 4 > this.chunkAttribute.array.length) {
      this.chunkAttribute = new InstancedBufferAttribute(new Float32Array(this.chunks.length * 8), 4)
      this.geometry.setAttribute('chunk', this.chunkAttribute)
    }
    const array = this.chunkAttribute.array as Float32Array
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i]!
      array[i * 4] = c.x
      array[i * 4 + 1] = c.z
      array[i * 4 + 2] = c.size
      array[i * 4 + 3] = c.level
    }
    this.chunkAttribute.clearUpdateRanges()
    this.chunkAttribute.addUpdateRange(0, this.chunks.length * 4)
    this.chunkAttribute.needsUpdate = true
    this.geometry.instanceCount = this.chunks.length
    this.chunkCount = this.chunks.length
    this.uniforms.uLodCamera.value.copy(_cam)
    if (time !== undefined) {
      this.scatter.shared.time.value = time
      this.water.uniforms.uTime.value = time
    }
    this.water.follow(_cam)
    this.scatter.update(_cam, _frustum, _origin)
  }

  setBrush(brush: BrushCursor | null): void {
    const u = this.uniforms
    if (!brush) {
      u.uBrush.value.z = 0
      return
    }
    u.uBrush.value.set(brush.x, brush.z, brush.radius, brush.falloff)
    u.uBrushColor.value.set(brush.color[0], brush.color[1], brush.color[2], brush.strength ?? 0.9)
    if (brush.from) u.uBrushB.value.set(brush.from[0], brush.from[1], 1)
    else u.uBrushB.value.z = 0
  }

  setShadows(cast: boolean, receive: boolean): void {
    this.ground.castShadow = cast
    this.ground.receiveShadow = receive
  }

  /** Ray against the ground (world space). */
  private raycast(raycaster: Raycaster, intersects: Intersection[]): void {
    const data = this.data
    if (!data) return
    this.object.updateWorldMatrix(true, false)
    _origin.setFromMatrixPosition(this.object.matrixWorld)
    const { origin, direction } = raycaster.ray
    const hit = data.raycast(origin.x - _origin.x, origin.y - _origin.y, origin.z - _origin.z, direction.x, direction.y, direction.z, Math.min(raycaster.far, 1e5))
    if (!hit || hit.distance < raycaster.near || hit.distance > raycaster.far) return
    intersects.push({ distance: hit.distance, point: new Vector3(hit.x + _origin.x, hit.y + _origin.y, hit.z + _origin.z), object: this.ground, face: null, faceIndex: undefined } as unknown as Intersection)
  }

  /** Terrain-local point of a world point. */
  toLocal(world: Vector3, out = new Vector3()): Vector3 {
    this.object.updateWorldMatrix(true, false)
    return out.copy(world).sub(_origin.setFromMatrixPosition(this.object.matrixWorld))
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.data?.listeners.delete(this.listener)
    this.object.removeFromParent()
    this.geometry.dispose()
    ;(this.ground.material as Mesh['material'] & { dispose(): void }).dispose()
    this.ground.customDepthMaterial?.dispose()
    this.ground.customDistanceMaterial?.dispose()
    this.heightTexture?.dispose()
    this.normalTexture?.dispose()
    this.splat?.forEach((t) => t.dispose())
    this.layerTexture?.dispose()
    this.water.mesh.geometry.dispose()
    this.water.underwater.geometry.dispose()
    this.horizon.dispose()
    ;(this.water.underwater.material as { dispose(): void }).dispose()
    ;(this.water.mesh.material as { dispose(): void }).dispose()
    this.scatter.dispose()
  }
}

/** RGBA pixels of a square texture at `size` (box-filtered down by powers of two; the same array when it fits). */
function fitPixels(pixels: Uint8Array, size: number): Uint8Array {
  let from = Math.round(Math.sqrt(pixels.length / 4))
  let out = pixels
  while (from > size) {
    const half = from >> 1
    const next = new Uint8Array(half * half * 4)
    for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
      const a = ((y * 2) * from + x * 2) * 4
      const b = a + from * 4
      for (let c = 0; c < 4; c++) next[(y * half + x) * 4 + c] = (out[a + c]! + out[a + 4 + c]! + out[b + c]! + out[b + 4 + c]! + 2) >> 2
    }
    out = next
    from = half
  }
  return out
}

function union(a: SampleRect | null, b: SampleRect): SampleRect {
  if (!a) return { ...b }
  return { x0: Math.min(a.x0, b.x0), z0: Math.min(a.z0, b.z0), x1: Math.max(a.x1, b.x1), z1: Math.max(a.z1, b.z1) }
}

