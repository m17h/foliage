/**
 * The scene's decals as GPU tables: one row of data per decal (its box,
 * facing, colors, how it changes the surface), a grid over the ground plane
 * listing the decals touching each cell in draw order, and the decal images
 * as texture arrays (color + shape, normal). Rebuilt when decals change;
 * moving decals only rewrite their rows and the grid (cheap).
 */
import {
  Box3,
  Color,
  DataArrayTexture,
  DataTexture,
  FloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  NearestFilter,
  NoColorSpace,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  Vector3,
  Vector4,
} from 'three'
import { builtinDecalName, resolveDecal, sortDecals, type DecalComponent, type DecalLook } from '@shared/surface/decal'
import { BUILTIN_INFO, builtinName, isTextureImagePath } from '@shared/material'
import { presetName, PRESET_INFO } from '@shared/surface/presets'
import { decalPixels } from './decal-art'
import { surfacePixels } from './surface-textures'
import { sharedSurfaceUniforms } from './features'

export const DECAL_SIZE = 512
const ROW = 8
/** Decals listed per grid cell (4 texels of 4). */
const PER_CELL = 16
const MAX_CELLS_SIDE = 96

export interface DecalInstance {
  id: string
  /** World matrix of the decal's object (its box is the unit cube, projecting down -Y). */
  matrix: Matrix4
  component: DecalComponent
  /** Position in the scene's list (draw order ties). */
  index: number
}

const _inv = new Matrix4()
const _box = new Box3()
const _v = new Vector3()
const _c = new Color()
const _up = new Vector3()

interface Slot {
  key: string
  look: DecalLook
}

/** Images of a decal slice, at DECAL_SIZE: built-in art, a project image, or a material filling a shape. */
export type DecalImageLoader = (path: string, size: number) => Promise<Uint8ClampedArray | null>

export class DecalTable {
  /** Decals drawn (after the last rebuild). */
  count = 0
  /** Cells that had more decals than fit (some were left out there). */
  overflow = 0
  private data: DataTexture
  private cells: DataTexture
  private color: DataArrayTexture | null = null
  private normal: DataArrayTexture | null = null
  private sliceKeys: string[] = []
  private building = 0
  private problems = new Set<string>()

  constructor(private readonly options: { image: DecalImageLoader; onChange(): void; onError(message: string): void }) {
    this.data = new DataTexture(new Float32Array(ROW * 4), ROW, 1, RGBAFormat, FloatType)
    this.cells = new DataTexture(new Float32Array(16), 4, 1, RGBAFormat, FloatType)
    for (const t of [this.data, this.cells]) {
      t.minFilter = t.magFilter = NearestFilter
      t.generateMipmaps = false
      t.needsUpdate = true
    }
    const u = sharedSurfaceUniforms
    ;(u.tDecalData ??= { value: null }).value = this.data
    ;(u.tDecalCells ??= { value: null }).value = this.cells
    ;(u.uDecalGrid ??= { value: null }).value = new Vector4(0, 0, 1, 0)
    ;(u.uDecalGrid2 ??= { value: null }).value = new Vector4(0, 0, PER_CELL, 0)
    ;(u.tDecalColor ??= { value: null }).value = placeholder(SRGBColorSpace)
    ;(u.tDecalNormal ??= { value: null }).value = placeholder(NoColorSpace)
  }

  /** Rewrites the tables for these decals (images load in the background when new ones appear). */
  update(decals: DecalInstance[]): void {
    const sorted = sortDecals(decals.map((d) => ({ ...d, look: resolveDecal(d.component), order: d.component.order })))
    // Slices: one per distinct image + material fill.
    const slots: Slot[] = []
    const slotOf = new Map<string, number>()
    for (const d of sorted) {
      const key = `${d.look.image}|${d.look.material ?? ''}`
      if (!slotOf.has(key)) {
        slotOf.set(key, slots.length)
        slots.push({ key, look: d.look })
      }
    }
    const keys = slots.map((s) => s.key)
    if (keys.join('\n') !== this.sliceKeys.join('\n')) {
      this.sliceKeys = keys
      void this.buildImages(slots)
    }

    // Rows.
    const n = sorted.length
    const rows = Math.max(1, n)
    const values = new Float32Array(ROW * 4 * rows)
    const bounds = new Box3()
    sorted.forEach((d, i) => {
      _inv.copy(d.matrix).invert()
      const e = _inv.elements
      const o = i * ROW * 4
      // Rows of the world -> decal box matrix.
      values.set([e[0]!, e[4]!, e[8]!, e[12]!, e[1]!, e[5]!, e[9]!, e[13]!, e[2]!, e[6]!, e[10]!, e[14]!], o)
      _up.setFromMatrixColumn(d.matrix, 1).normalize()
      values.set([_up.x, _up.y, _up.z, d.look.angleFade], o + 12)
      _c.set(d.look.color)
      values.set([_c.r, _c.g, _c.b, d.look.opacity], o + 16)
      values.set([slotOf.get(`${d.look.image}|${d.look.material ?? ''}`)!, d.look.normal, d.look.roughness, d.look.wetness], o + 20)
      // Art that repeats along the length: as many repeats as the box is longer than wide.
      const across = _v.setFromMatrixColumn(d.matrix, 0).length()
      const along = _v.setFromMatrixColumn(d.matrix, 2).length()
      values.set([d.look.colorAmount, d.look.tiles ? Math.max(1, Math.round(along / Math.max(across, 1e-3))) : 1, 0, 0], o + 24)
      _box.set(_v.set(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5)).applyMatrix4(d.matrix)
      bounds.union(_box)
    })
    this.data.dispose()
    this.data = new DataTexture(values, ROW, rows, RGBAFormat, FloatType)
    this.data.minFilter = this.data.magFilter = NearestFilter
    this.data.needsUpdate = true
    sharedSurfaceUniforms.tDecalData!.value = this.data

    // Grid over the ground plane.
    const grid = sharedSurfaceUniforms.uDecalGrid!.value as Vector4
    const grid2 = sharedSurfaceUniforms.uDecalGrid2!.value as Vector4
    let cellsX = 0
    let cellsZ = 0
    let cellSize = 1
    let lists: Float32Array
    this.overflow = 0
    if (n === 0) {
      lists = new Float32Array(16)
    } else {
      const w = bounds.max.x - bounds.min.x
      const d = bounds.max.z - bounds.min.z
      cellSize = Math.max(0.5, Math.max(w, d) / MAX_CELLS_SIDE)
      cellsX = Math.max(1, Math.ceil(w / cellSize))
      cellsZ = Math.max(1, Math.ceil(d / cellSize))
      lists = new Float32Array(cellsX * cellsZ * 16)
      const fill = new Uint8Array(cellsX * cellsZ)
      sorted.forEach((dec, i) => {
        _box.set(_v.set(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5)).applyMatrix4(dec.matrix)
        const x0 = Math.max(0, Math.floor((_box.min.x - bounds.min.x) / cellSize))
        const x1 = Math.min(cellsX - 1, Math.floor((_box.max.x - bounds.min.x) / cellSize))
        const z0 = Math.max(0, Math.floor((_box.min.z - bounds.min.z) / cellSize))
        const z1 = Math.min(cellsZ - 1, Math.floor((_box.max.z - bounds.min.z) / cellSize))
        for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
          const c = z * cellsX + x
          if (fill[c]! >= PER_CELL) {
            this.overflow++
            continue
          }
          lists[c * 16 + fill[c]!] = i + 1
          fill[c]!++
        }
      })
    }
    this.cells.dispose()
    this.cells = new DataTexture(lists, 4, Math.max(1, cellsX * cellsZ), RGBAFormat, FloatType)
    this.cells.minFilter = this.cells.magFilter = NearestFilter
    this.cells.needsUpdate = true
    sharedSurfaceUniforms.tDecalCells!.value = this.cells
    grid.set(bounds.min.x, bounds.min.z, 1 / cellSize, cellsX)
    grid2.set(cellsZ, n, PER_CELL, 0)
    this.count = n
  }

  private async buildImages(slots: Slot[]): Promise<void> {
    const token = ++this.building
    const S = DECAL_SIZE
    const count = Math.max(1, slots.length)
    const color = new Uint8Array(S * S * 4 * count)
    const normal = new Uint8Array(S * S * 4 * count)
    for (let i = 0; i < count; i++) for (let p = 0; p < S * S; p++) normal.set([128, 128, 128, 255], (i * S * S + p) * 4)
    await Promise.all(slots.map(async (slot, i) => {
      try {
        const px = await this.slicePixels(slot.look)
        if (px) {
          color.set(px.color, i * S * S * 4)
          normal.set(px.data, i * S * S * 4)
        }
      } catch (error) {
        this.report(`Decal image "${slot.look.image}" could not be loaded: ${(error as Error).message}`)
      }
    }))
    if (token !== this.building) return
    this.color?.dispose()
    this.normal?.dispose()
    this.color = arrayTexture(color, S, count, SRGBColorSpace)
    this.normal = arrayTexture(normal, S, count, NoColorSpace)
    sharedSurfaceUniforms.tDecalColor!.value = this.color
    sharedSurfaceUniforms.tDecalNormal!.value = this.normal
    this.options.onChange()
  }

  private async slicePixels(look: DecalLook): Promise<{ color: Uint8Array; data: Uint8Array } | null> {
    const S = DECAL_SIZE
    let color: Uint8Array
    let data: Uint8Array
    const builtin = builtinDecalName(look.image)
    if (builtin) {
      const p = decalPixels(builtin, S)
      color = p.color.slice()
      data = p.data.slice()
    } else if (isTextureImagePath(look.image)) {
      const px = await this.options.image(look.image, S)
      if (!px) return null
      color = new Uint8Array(px)
      data = new Uint8Array(S * S * 4)
      for (let i = 0; i < S * S; i++) data.set([128, 128, 128, 255], i * 4)
    } else {
      this.report(`Decal image "${look.image}" is not a built-in decal ("builtin:<name>") or an image.`)
      return null
    }
    if (look.material) {
      // The material's colors and bumps fill the image's shape.
      const name = builtinName(look.material) ?? (presetName(look.material) ? PRESET_INFO[presetName(look.material)!].fields.base ?? null : null)
      if (name) {
        const m = surfacePixels(name, S)
        const tint = new Color(BUILTIN_INFO[name].fields.color ?? '#ffffff').convertLinearToSRGB()
        const t = [tint.r / 0.8, tint.g / 0.8, tint.b / 0.8]
        for (let i = 0; i < S * S; i++) {
          const o = i * 4
          const x = i % S
          const y = Math.floor(i / S)
          // Twice across the decal.
          const j = (((y * 2) % S) * S + ((x * 2) % S)) * 4
          color[o] = Math.min(255, Math.round(m.albedo[j]! * t[0]!))
          color[o + 1] = Math.min(255, Math.round(m.albedo[j + 1]! * t[1]!))
          color[o + 2] = Math.min(255, Math.round(m.albedo[j + 2]! * t[2]!))
          data[o] = m.data[j]!
          data[o + 1] = m.data[j + 1]!
        }
      } else if (isTextureImagePath(look.material)) {
        const px = await this.options.image(look.material, S)
        if (px) for (let i = 0; i < S * S; i++) color.set([px[i * 4]!, px[i * 4 + 1]!, px[i * 4 + 2]!], i * 4)
      } else this.report(`Decal material "${look.material}" must be a built-in or an image.`)
    }
    return { color, data }
  }

  private report(message: string): void {
    if (this.problems.has(message)) return
    this.problems.add(message)
    this.options.onError(message)
  }

  dispose(): void {
    this.data.dispose()
    this.cells.dispose()
    this.color?.dispose()
    this.normal?.dispose()
  }
}

function placeholder(colorSpace: typeof SRGBColorSpace | typeof NoColorSpace): DataArrayTexture {
  const t = new DataArrayTexture(new Uint8Array([128, 128, 128, 0]), 1, 1, 1)
  t.colorSpace = colorSpace
  t.needsUpdate = true
  return t
}

function arrayTexture(data: Uint8Array, size: number, depth: number, colorSpace: typeof SRGBColorSpace | typeof NoColorSpace): DataArrayTexture {
  const t = new DataArrayTexture(data, size, size, depth)
  t.format = RGBAFormat
  t.type = UnsignedByteType
  t.colorSpace = colorSpace
  t.minFilter = LinearMipmapLinearFilter
  t.magFilter = LinearFilter
  t.generateMipmaps = true
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}
