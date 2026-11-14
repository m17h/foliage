/**
 * Drawing scattered things: one instanced mesh per type and level of detail
 * (thousands of trees are a handful of draw calls). Objects near the camera
 * use the detailed shape, farther ones the simple one, and they dissolve
 * out at the type's fade distance (screen-door, no sorting). Ground cover
 * (grass, flowers) is grown from its density map in 16 m cells around the
 * camera only, shrinking away at its edge. Foliage sways in the wind.
 *
 * Positions follow the ground: an object's height comes from the terrain
 * whenever its tile or the ground under it changes.
 */
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Frustum,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  TextureLoader,
  Vector3,
  type Material,
  type Texture,
} from 'three'
import { MAX_COVER_TYPES, TILE, isTerrainPath, type ScatterType, type TerrainDoc } from '@shared/terrain/format'
import { tileKey, type SampleRect, type TerrainData, type TileKey } from '@shared/terrain/data'
import { hash2 } from '@shared/terrain/noise'
import { coverChannels } from '@shared/terrain/rules'
import type { ModelAssets } from '../render/models'
import { builtinShape, type BuiltinShape } from './builtins'

const COVER_CELL = 16
const UP = new Vector3(0, 1, 0)

export interface ScatterShared {
  time: { value: number }
}

/** Wind sway and distance fade for scattered things. */
function patchFoliage(material: MeshStandardMaterial, shared: ScatterShared, wind: number, fade: [number, number], shrink: boolean): void {
  const uniforms = { uTime: shared.time, uWind: { value: wind }, uFade: { value: fade } }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float sway;\nuniform float uTime;\nuniform float uWind;\nuniform vec2 uFade;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        vec3 transformed = vec3(position);
        #ifdef USE_INSTANCING
          vec3 instancePos = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
        #else
          vec3 instancePos = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        #endif
        float phase = uTime * 1.6 + instancePos.x * 0.21 + instancePos.z * 0.17;
        float gust = 0.6 + 0.4 * sin(uTime * 0.35 + instancePos.x * 0.013 + instancePos.z * 0.011);
        float bend = sway * sway * uWind * gust;
        transformed.x += sin(phase) * bend * 0.35;
        transformed.z += cos(phase * 0.83) * bend * 0.25;
        ${shrink ? 'float shrinkK = 1.0 - smoothstep(uFade.x, uFade.y, distance(cameraPosition, instancePos)); transformed *= shrinkK;' : ''}
        `,
      )
    if (!shrink) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec2 uFade;')
        .replace(
          '#include <clipping_planes_fragment>',
          /* glsl */ `#include <clipping_planes_fragment>
          {
            float fadeK = smoothstep(uFade.x, uFade.y, length(vViewPosition));
            vec2 cell = floor(gl_FragCoord.xy);
            float dither = fract(52.9829189 * fract(dot(cell, vec2(0.06711056, 0.00583715))));
            if (fadeK > dither) discard;
          }`,
        )
    }
  }
  material.customProgramCacheKey = () => `terrain-foliage-${shrink ? 's' : 'd'}`
}

interface Source {
  near: BufferGeometry
  far: BufferGeometry
  materials: Material[]
  /** One geometry per material for models (near and far the same). */
  parts: { geometry: BufferGeometry; material: Material }[] | null
  sink: number
  builtin: BuiltinShape | null
}

interface TypeView {
  type: ScatterType
  source: Source | null
  meshes: InstancedMesh[]
  /** For each mesh: is it the near (true) or far version. */
  near: boolean[]
  capacity: number
  ownedMaterials: Material[]
  ownedGeometries: BufferGeometry[]
  error: string | null
}

interface TileCache {
  /** Per object type id: instance matrices (16 floats each) and positions. */
  byType: Map<string, { matrices: Float32Array; positions: Float32Array; count: number }>
}

interface CoverCell {
  matrices: Float32Array
  count: number
}

export interface ScatterViewOptions {
  url(path: string): string
  models?: ModelAssets
  /** Something loaded or changed: render again. */
  onChange(): void
  warn?(message: string): void
}

const _m = new Matrix4()
const _q = new Quaternion()
const _q2 = new Quaternion()
const _s = new Vector3()
const _p = new Vector3()
const _n = new Vector3()
const _normal: [number, number, number] = [0, 1, 0]

export class ScatterView {
  readonly group = new Group()
  private doc: TerrainDoc | null = null
  private data: TerrainData | null = null
  private readonly types = new Map<string, TypeView>()
  private readonly covers = new Map<string, TypeView>()
  private readonly tiles = new Map<TileKey, TileCache>()
  private readonly coverCells = new Map<number, CoverCell>()
  private readonly lastCamera = new Vector3(Infinity, 0, 0)
  private lastVersion = -1
  private needsRebuild = true
  private readonly textures = new Map<string, Texture>()
  readonly shared: ScatterShared = { time: { value: 0 } }
  private unsubscribers: (() => void)[] = []
  /** Instances drawn in the last update (for stats). */
  drawn = { objects: 0, cover: 0 }

  constructor(private readonly options: ScatterViewOptions) {
    this.group.name = 'Scatter'
  }

  setTerrain(doc: TerrainDoc, data: TerrainData): void {
    const dataChanged = data !== this.data
    this.data = data
    this.doc = doc
    // (Re)build type views whose definition changed.
    const wanted = new Map(doc.scatter.map((t) => [t.id, t]))
    for (const [id, view] of [...this.types, ...this.covers]) {
      const next = wanted.get(id)
      if (!next || JSON.stringify(next) !== JSON.stringify(view.type)) {
        this.disposeType(view)
        this.types.delete(id)
        this.covers.delete(id)
      }
    }
    for (const type of doc.scatter) {
      const map = type.kind === 'cover' ? this.covers : this.types
      if (!map.has(type.id)) map.set(type.id, this.createType(type))
    }
    if (dataChanged) {
      this.tiles.clear()
      this.coverCells.clear()
    } else {
      // Scale or alignment may have changed: rebuild every tile's matrices.
      this.tiles.clear()
      this.coverCells.clear()
    }
    this.needsRebuild = true
  }

  /** The objects of a tile changed. */
  markObjects(key: TileKey): void {
    this.tiles.delete(key)
    this.needsRebuild = true
  }

  /** Ground heights changed: objects and cover on it follow. */
  markHeights(rect: SampleRect): void {
    const data = this.data
    if (!data) return
    // Objects within a tile margin (spacing) of the rect.
    const tx0 = Math.max(0, Math.floor((rect.x0 - 4) / TILE))
    const tz0 = Math.max(0, Math.floor((rect.z0 - 4) / TILE))
    const tx1 = Math.min(data.tilesPerSide - 1, Math.floor((rect.x1 + 4) / TILE))
    const tz1 = Math.min(data.tilesPerSide - 1, Math.floor((rect.z1 + 4) / TILE))
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) this.tiles.delete(tileKey(tx, tz))
    this.markCover(rect)
  }

  markCover(rect: SampleRect): void {
    const data = this.data
    if (!data) return
    const x0 = Math.floor((data.sampleX(rect.x0) - 1) / COVER_CELL)
    const z0 = Math.floor((data.sampleZ(rect.z0) - 1) / COVER_CELL)
    const x1 = Math.floor((data.sampleX(rect.x1) + 1) / COVER_CELL)
    const z1 = Math.floor((data.sampleZ(rect.z1) + 1) / COVER_CELL)
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) this.coverCells.delete(cellKey(cx, cz))
    this.needsRebuild = true
  }

  /** Re-reads a type's model or image (the file changed). */
  reloadSource(path: string): void {
    for (const view of [...this.types.values(), ...this.covers.values()]) {
      if (view.type.source === path) {
        this.disposeType(view)
        const map = view.type.kind === 'cover' ? this.covers : this.types
        map.set(view.type.id, this.createType(view.type))
      }
    }
    this.textures.get(path)?.dispose()
    this.textures.delete(path)
    this.needsRebuild = true
  }

  // --- sources ----------------------------------------------------------------------

  private createType(type: ScatterType): TypeView {
    const view: TypeView = { type, source: null, meshes: [], near: [], capacity: 0, ownedMaterials: [], ownedGeometries: [], error: null }
    const builtin = builtinShape(type.source)
    const cover = type.kind === 'cover'
    const fade: [number, number] = cover ? [type.fadeDistance * 0.7, type.fadeDistance] : [type.fadeDistance * 0.85, type.fadeDistance]
    if (builtin) {
      const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 })
      if (cover) material.side = DoubleSide
      material.color.set(type.tint)
      patchFoliage(material, this.shared, type.wind, fade, cover)
      view.ownedMaterials.push(material)
      view.source = { near: builtin.near, far: builtin.far, materials: [material], parts: null, sink: builtin.sink, builtin }
    } else if (/\.(glb|gltf)$/i.test(type.source)) {
      this.loadModel(view, fade)
    } else if (/\.(png|jpe?g|webp)$/i.test(type.source)) {
      this.loadBillboard(view, fade)
    } else if (!isTerrainPath(type.source)) {
      view.error = `Scatter type "${type.id}": "${type.source}" is not a built-in, a .glb/.gltf model or an image.`
      this.options.warn?.(view.error)
    }
    return view
  }

  private loadModel(view: TypeView, fade: [number, number]): void {
    const models = this.options.models
    if (!models) return
    const asset = models.get(view.type.source)
    const build = () => {
      const template = asset.data
      if (asset.state === 'error') {
        view.error = `Scatter type "${view.type.id}": ${asset.error ?? 'the model could not be loaded'}.`
        this.options.warn?.(view.error)
        return
      }
      if (!template) return
      for (const m of view.ownedMaterials) m.dispose()
      for (const g of view.ownedGeometries) g.dispose()
      view.ownedMaterials = []
      view.ownedGeometries = []
      template.scene.updateMatrixWorld(true)
      const parts: { geometry: BufferGeometry; material: Material }[] = []
      // The model's front faces -Z like model components; its base sits on the ground.
      const minY = template.bounds.isEmpty() ? 0 : template.bounds.min.y
      template.scene.traverse((object) => {
        const mesh = object as Mesh
        if (!mesh.isMesh) return
        // Characters stand as statues: skinned meshes in their rest pose.
        const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)
        geometry.deleteAttribute('skinIndex')
        geometry.deleteAttribute('skinWeight')
        geometry.translate(0, -minY, 0)
        if (!geometry.getAttribute('sway')) {
          const pos = geometry.getAttribute('position')
          const height = Math.max(0.1, template.bounds.max.y - minY)
          const sway = new Float32Array(pos.count)
          for (let i = 0; i < pos.count; i++) sway[i] = Math.max(0, pos.getY(i) / height)
          geometry.setAttribute('sway', new BufferAttribute(sway, 1))
        }
        const source = Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material
        const material = (source as MeshStandardMaterial).clone()
        if ((material as MeshStandardMaterial).isMeshStandardMaterial) patchFoliage(material as MeshStandardMaterial, this.shared, view.type.wind, fade, false)
        view.ownedMaterials.push(material)
        view.ownedGeometries.push(geometry)
        parts.push({ geometry, material })
      })
      if (!parts.length) {
        view.error = `Scatter type "${view.type.id}": the model has no meshes to scatter.`
        this.options.warn?.(view.error)
        return
      }
      this.clearMeshes(view)
      view.source = { near: parts[0]!.geometry, far: parts[0]!.geometry, materials: parts.map((p) => p.material), parts, sink: 0.05, builtin: null }
      this.needsRebuild = true
      this.options.onChange()
    }
    this.unsubscribers.push(asset.subscribe(build))
    build()
  }

  private loadBillboard(view: TypeView, fade: [number, number]): void {
    let texture = this.textures.get(view.type.source)
    if (!texture) {
      texture = new TextureLoader().load(this.options.url(view.type.source), (loaded) => {
        const image = loaded.image as { width: number; height: number } | undefined
        const aspect = image && image.height > 0 ? image.width / image.height : 1
        this.buildBillboard(view, loaded, aspect, fade)
      }, undefined, () => {
        view.error = `Scatter type "${view.type.id}": the image "${view.type.source}" could not be loaded.`
        this.options.warn?.(view.error)
      })
      texture.colorSpace = 'srgb'
      this.textures.set(view.type.source, texture)
    } else if (texture.image) {
      const image = texture.image as { width: number; height: number }
      this.buildBillboard(view, texture, image.height > 0 ? image.width / image.height : 1, fade)
    }
  }

  private buildBillboard(view: TypeView, texture: Texture, aspect: number, fade: [number, number]): void {
    // Two crossed upright quads, 2 m tall at scale 1, standing on the ground.
    const h = 2
    const w = h * aspect
    const positions: number[] = []
    const uvs: number[] = []
    const sways: number[] = []
    for (const [dx, dz] of [[1, 0], [0, 1]] as const) {
      const ax = (-w / 2) * dx
      const az = (-w / 2) * dz
      const bx = (w / 2) * dx
      const bz = (w / 2) * dz
      positions.push(ax, 0, az, bx, 0, bz, bx, h, bz, ax, 0, az, bx, h, bz, ax, h, az)
      uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1)
      sways.push(0, 0, 1, 0, 1, 1)
    }
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
    geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2))
    geometry.setAttribute('sway', new BufferAttribute(new Float32Array(sways), 1))
    geometry.computeVertexNormals()
    const material = new MeshStandardMaterial({ map: texture, alphaTest: 0.5, side: DoubleSide, roughness: 0.9 })
    material.color.set(view.type.tint)
    patchFoliage(material, this.shared, view.type.wind, fade, false)
    view.ownedMaterials.push(material)
    view.ownedGeometries.push(geometry)
    this.clearMeshes(view)
    view.source = { near: geometry, far: geometry, materials: [material], parts: null, sink: 0, builtin: null }
    this.needsRebuild = true
    this.options.onChange()
  }

  private clearMeshes(view: TypeView): void {
    for (const mesh of view.meshes) {
      mesh.removeFromParent()
      mesh.dispose()
    }
    view.meshes = []
    view.near = []
    view.capacity = 0
  }

  private disposeType(view: TypeView): void {
    this.clearMeshes(view)
    for (const m of view.ownedMaterials) m.dispose()
    for (const g of view.ownedGeometries) g.dispose()
  }

  /** Makes sure the type has instanced meshes for at least `count` instances per level. */
  private ensureCapacity(view: TypeView, count: number): void {
    const source = view.source
    if (!source || count <= view.capacity) return
    this.clearMeshes(view)
    const capacity = Math.max(64, 2 ** Math.ceil(Math.log2(count * 1.25)))
    const cover = view.type.kind === 'cover'
    const add = (geometry: BufferGeometry, material: Material, near: boolean) => {
      const mesh = new InstancedMesh(geometry, material, capacity)
      mesh.instanceMatrix.setUsage(DynamicDrawUsage)
      mesh.count = 0
      mesh.frustumCulled = false
      mesh.castShadow = !cover
      mesh.receiveShadow = true
      mesh.name = `${view.type.name}${near ? '' : ' (far)'}`
      // Clicks on scattered things select the terrain (the terrain mesh answers the ray).
      mesh.raycast = () => {}
      this.group.add(mesh)
      view.meshes.push(mesh)
      view.near.push(near)
    }
    if (source.parts) for (const part of source.parts) add(part.geometry, part.material, true)
    else {
      add(source.near, source.materials[0]!, true)
      if (source.far !== source.near) add(source.far, source.materials[0]!, false)
    }
    view.capacity = capacity
  }

  // --- per frame ----------------------------------------------------------------------

  private tileCache(key: TileKey): TileCache {
    let cache = this.tiles.get(key)
    if (cache) return cache
    const data = this.data!
    const doc = this.doc!
    cache = { byType: new Map() }
    const list = data.objects.get(key) ?? []
    const counts = new Map<string, number>()
    for (const o of list) counts.set(o.type, (counts.get(o.type) ?? 0) + 1)
    for (const [id, count] of counts) cache.byType.set(id, { matrices: new Float32Array(count * 16), positions: new Float32Array(count * 3), count: 0 })
    const types = new Map(doc.scatter.map((t) => [t.id, t]))
    for (const o of list) {
      const type = types.get(o.type)
      const entry = cache.byType.get(o.type)!
      if (!type || type.kind !== 'object') continue
      const view = this.types.get(o.type)
      const sink = (view?.source?.sink ?? 0.1) * o.scale
      const y = data.heightAt(o.x, o.z) - sink
      _q.setFromAxisAngle(UP, o.rot)
      if (type.align > 0) {
        data.normalAt(o.x, o.z, _normal)
        _n.set(_normal[0], _normal[1], _normal[2])
        _q2.setFromUnitVectors(UP, _n)
        _q2.slerp(_q.set(0, 0, 0, 1), 1 - type.align)
        _q.setFromAxisAngle(UP, o.rot).premultiply(_q2)
      }
      _m.compose(_p.set(o.x, y, o.z), _q, _s.setScalar(o.scale))
      _m.toArray(entry.matrices, entry.count * 16)
      entry.positions[entry.count * 3] = o.x
      entry.positions[entry.count * 3 + 1] = y
      entry.positions[entry.count * 3 + 2] = o.z
      entry.count++
    }
    this.tiles.set(key, cache)
    return cache
  }

  private coverCell(cx: number, cz: number, channel: number, type: ScatterType, spacing: number): CoverCell {
    const key = cellKey(cx, cz) * MAX_COVER_TYPES + channel
    let cell = this.coverCells.get(key)
    if (cell) return cell
    const data = this.data!
    const steps = Math.ceil(COVER_CELL / spacing)
    const out: number[] = []
    const seed = 911 + channel * 31
    const [s0, s1] = type.scale
    const water = this.doc?.water.enabled ? this.doc.water.level : null
    for (let iz = 0; iz < steps; iz++) {
      for (let ix = 0; ix < steps; ix++) {
        const gx = cx * steps + ix
        const gz = cz * steps + iz
        const x = cx * COVER_CELL + (ix + hash2(gx, gz, seed)) * spacing
        const z = cz * COVER_CELL + (iz + hash2(gx, gz, seed + 1)) * spacing
        if (!data.inside(x, z)) continue
        const density = data.coverAt(x, z, channel)
        if (density <= hash2(gx, gz, seed + 2)) continue
        const y = data.heightAt(x, z) - 0.02
        if (water !== null && y < water) continue
        const s = (s0 + (s1 - s0) * hash2(gx, gz, seed + 3)) * (0.75 + 0.25 * density)
        _q.setFromAxisAngle(UP, hash2(gx, gz, seed + 4) * Math.PI * 2)
        _m.compose(_p.set(x, y, z), _q, _s.setScalar(s))
        out.push(..._m.elements)
      }
    }
    cell = { matrices: new Float32Array(out), count: out.length / 16 }
    this.coverCells.set(key, cell)
    // Keep memory bounded: forget far cells (they are cheap to grow again).
    if (this.coverCells.size > 3000) {
      const first = this.coverCells.keys().next().value
      if (first !== undefined) this.coverCells.delete(first)
    }
    return cell
  }

  /**
   * Updates what is drawn for a camera at `camera` (terrain-local). Cheap
   * when nothing moved; rebuilds the instance lists after the camera moved
   * a little or anything changed.
   */
  update(camera: Vector3, frustum: Frustum | null, origin: Vector3, force = false): void {
    const data = this.data
    const doc = this.doc
    if (!data || !doc) return
    if (!force && !this.needsRebuild && camera.distanceToSquared(this.lastCamera) < 1 && this.lastVersion === data.version) return
    this.needsRebuild = false
    this.lastCamera.copy(camera)
    this.lastVersion = data.version
    let objects = 0
    const span = TILE * data.cell
    // Objects.
    for (const view of this.types.values()) {
      if (!view.source) continue
      const fade = view.type.fadeDistance
      const lodDistance = Math.min(140, fade * 0.3)
      const nearList: Float32Array[] = []
      const farList: Float32Array[] = []
      let nearCount = 0
      let farCount = 0
      const scratchNear: number[] = []
      const scratchFar: number[] = []
      for (let tz = 0; tz < data.tilesPerSide; tz++) {
        for (let tx = 0; tx < data.tilesPerSide; tx++) {
          const x0 = tx * span - data.half
          const z0 = tz * span - data.half
          const dx = Math.max(x0 - camera.x, 0, camera.x - (x0 + span))
          const dz = Math.max(z0 - camera.z, 0, camera.z - (z0 + span))
          if (dx * dx + dz * dz > fade * fade) continue
          const key = tileKey(tx, tz)
          if (!data.objects.get(key)?.length) continue
          if (frustum && dx + dz > span) {
            _box.min.set(x0 + origin.x, -1e4, z0 + origin.z)
            _box.max.set(x0 + span + origin.x, 1e4, z0 + span + origin.z)
            if (!frustum.intersectsBox(_box)) continue
          }
          const entry = this.tileCache(key).byType.get(view.type.id)
          if (!entry) continue
          const all = dx * dx + dz * dz < lodDistance * lodDistance * 0.25 && Math.hypot(Math.max(x0 + span - camera.x, camera.x - x0), Math.max(z0 + span - camera.z, camera.z - z0)) < lodDistance
          if (all) {
            nearList.push(entry.matrices.subarray(0, entry.count * 16))
            nearCount += entry.count
            continue
          }
          for (let i = 0; i < entry.count; i++) {
            const ex = entry.positions[i * 3]! - camera.x
            const ey = entry.positions[i * 3 + 1]! - camera.y
            const ez = entry.positions[i * 3 + 2]! - camera.z
            const d2 = ex * ex + ey * ey + ez * ez
            if (d2 > fade * fade) continue
            const target = d2 < lodDistance * lodDistance ? scratchNear : scratchFar
            for (let k = 0; k < 16; k++) target.push(entry.matrices[i * 16 + k]!)
          }
        }
      }
      nearCount += scratchNear.length / 16
      farCount = scratchFar.length / 16
      if (scratchNear.length) nearList.push(new Float32Array(scratchNear))
      if (scratchFar.length) farList.push(new Float32Array(scratchFar))
      const singleLevel = view.source.far === view.source.near || !!view.source.parts
      const total = singleLevel ? nearCount + farCount : Math.max(nearCount, farCount)
      this.ensureCapacity(view, total)
      for (const [i, mesh] of view.meshes.entries()) {
        const lists = singleLevel ? [...nearList, ...farList] : view.near[i] ? nearList : farList
        let offset = 0
        const array = mesh.instanceMatrix.array as Float32Array
        for (const list of lists) {
          array.set(list, offset)
          offset += list.length
        }
        mesh.count = offset / 16
        mesh.instanceMatrix.clearUpdateRanges()
        mesh.instanceMatrix.addUpdateRange(0, offset)
        mesh.instanceMatrix.needsUpdate = true
        mesh.visible = mesh.count > 0
      }
      objects += nearCount + farCount
    }
    // Cover.
    let cover = 0
    const channels = coverChannels(doc)
    for (const view of this.covers.values()) {
      if (!view.source) continue
      const channel = channels.get(view.type.id)
      if (channel === undefined) continue
      const radius = view.type.fadeDistance
      const spacing = Math.max(0.3, view.type.spacing > 0 ? view.type.spacing : 0.55)
      const cx0 = Math.floor((camera.x - radius) / COVER_CELL)
      const cx1 = Math.floor((camera.x + radius) / COVER_CELL)
      const cz0 = Math.floor((camera.z - radius) / COVER_CELL)
      const cz1 = Math.floor((camera.z + radius) / COVER_CELL)
      const cells: CoverCell[] = []
      let count = 0
      for (let cz = cz0; cz <= cz1; cz++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const dx = Math.max(cx * COVER_CELL - camera.x, 0, camera.x - (cx + 1) * COVER_CELL)
          const dz = Math.max(cz * COVER_CELL - camera.z, 0, camera.z - (cz + 1) * COVER_CELL)
          if (dx * dx + dz * dz > radius * radius) continue
          if (cx * COVER_CELL > data.half || (cx + 1) * COVER_CELL < -data.half || cz * COVER_CELL > data.half || (cz + 1) * COVER_CELL < -data.half) continue
          if (frustum && dx + dz > COVER_CELL) {
            _box.min.set(cx * COVER_CELL + origin.x, -1e4, cz * COVER_CELL + origin.z)
            _box.max.set((cx + 1) * COVER_CELL + origin.x, 1e4, (cz + 1) * COVER_CELL + origin.z)
            if (!frustum.intersectsBox(_box)) continue
          }
          const cell = this.coverCell(cx, cz, channel, view.type, spacing)
          if (cell.count) {
            cells.push(cell)
            count += cell.count
          }
        }
      }
      this.ensureCapacity(view, count)
      const mesh = view.meshes[0]
      if (!mesh) continue
      const array = mesh.instanceMatrix.array as Float32Array
      let offset = 0
      for (const cell of cells) {
        array.set(cell.matrices, offset)
        offset += cell.matrices.length
      }
      mesh.count = offset / 16
      mesh.instanceMatrix.clearUpdateRanges()
      mesh.instanceMatrix.addUpdateRange(0, offset)
      mesh.instanceMatrix.needsUpdate = true
      mesh.visible = mesh.count > 0
      cover += mesh.count
    }
    this.drawn = { objects, cover }
  }

  /** Errors of scatter types (missing models...). */
  problems(): string[] {
    return [...this.types.values(), ...this.covers.values()].map((v) => v.error).filter((e): e is string => !!e)
  }

  /** Collider shapes of a type (built-ins; models get a cylinder from their size). */
  colliderOf(typeId: string): BuiltinShape['collider'] | null {
    const view = this.types.get(typeId)
    if (!view || !view.type.collider) return null
    if (view.source?.builtin) return view.source.builtin.collider
    const geometry = view.source?.near
    if (!geometry) return null
    geometry.computeBoundingBox()
    const box = geometry.boundingBox!
    const radius = Math.max(0.1, Math.min(box.max.x - box.min.x, box.max.z - box.min.z) * 0.25)
    return { kind: 'cylinder', radius, height: Math.max(0.2, box.max.y - box.min.y) }
  }

  dispose(): void {
    for (const unsubscribe of this.unsubscribers) unsubscribe()
    this.unsubscribers = []
    for (const view of [...this.types.values(), ...this.covers.values()]) this.disposeType(view)
    this.types.clear()
    this.covers.clear()
    for (const texture of this.textures.values()) texture.dispose()
    this.textures.clear()
    this.group.removeFromParent()
  }
}

const _box = new Box3()

function cellKey(cx: number, cz: number): number {
  return (cz + 4096) * 8192 + (cx + 4096)
}

