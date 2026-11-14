/**
 * Undo for terrains: an edit (a brush stroke, an agent operation) remembers
 * the tiles it is about to change the first time it touches them, and at
 * the end the same tiles as they became. Undo and redo copy one or the
 * other back: cheap (a stroke usually touches a few 128 x 128 tiles) and
 * exact, whatever the brush did.
 */
import { MAX_COVER_TYPES, MAX_LAYERS, type TileKind } from './format'
import { tileKey, tileOf, type SampleRect, type ScatterInstance, type TerrainData, type TileKey } from './data'
import { TILE } from './format'

type Planes = Float32Array | Uint8Array

interface TileSnapshot {
  kind: TileKind
  key: TileKey
  data: Planes | ScatterInstance[]
}

export interface TerrainPatch {
  label: string
  before: TileSnapshot[]
  after: TileSnapshot[]
  /** Approximate memory held, in bytes. */
  bytes: number
}

function snapshot(data: TerrainData, kind: TileKind, key: TileKey): TileSnapshot {
  if (kind === 'o') return { kind, key, data: (data.objects.get(key) ?? []).map((o) => ({ ...o })) }
  const [tx, tz] = tileOf(key)
  const r = data.tileRect(tx, tz)
  const w = r.x1 - r.x0
  const h = r.z1 - r.z0
  const channels = kind === 'h' ? 1 : kind === 'p' ? MAX_LAYERS : MAX_COVER_TYPES
  const source = kind === 'h' ? data.heights : kind === 'p' ? data.paint : data.cover
  const out: Planes = kind === 'h' ? new Float32Array(w * h) : new Uint8Array(w * h * channels)
  let o = 0
  for (let c = 0; c < channels; c++) {
    const base = c * data.count
    for (let z = r.z0; z < r.z1; z++) {
      out.set(source.subarray(base + z * data.n + r.x0, base + z * data.n + r.x1), o)
      o += w
    }
  }
  return { kind, key, data: out }
}

function restore(data: TerrainData, snap: TileSnapshot): void {
  if (snap.kind === 'o') {
    data.objects.set(snap.key, (snap.data as ScatterInstance[]).map((o) => ({ ...o })))
    data.objectsChanged(snap.key)
    return
  }
  const [tx, tz] = tileOf(snap.key)
  const r = data.tileRect(tx, tz)
  const w = r.x1 - r.x0
  const channels = snap.kind === 'h' ? 1 : snap.kind === 'p' ? MAX_LAYERS : MAX_COVER_TYPES
  const target = snap.kind === 'h' ? data.heights : snap.kind === 'p' ? data.paint : data.cover
  const source = snap.data as Planes
  let o = 0
  for (let c = 0; c < channels; c++) {
    const base = c * data.count
    for (let z = r.z0; z < r.z1; z++) {
      target.set(source.subarray(o, o + w), base + z * data.n + r.x0)
      o += w
    }
  }
  data.touch(snap.kind, r)
}

const sizeOf = (s: TileSnapshot) => (Array.isArray(s.data) ? s.data.length * 48 : (s.data as Planes).byteLength)

export class TerrainEdit {
  private readonly captured = new Map<string, TileSnapshot>()

  constructor(
    readonly data: TerrainData,
    readonly label: string,
  ) {}

  /** Remembers the tiles of `kind` covering `rect` (samples) before they change. */
  capture(kind: Exclude<TileKind, 'o'>, rect: SampleRect): void {
    const tx0 = Math.max(0, Math.floor(rect.x0 / TILE))
    const tz0 = Math.max(0, Math.floor(rect.z0 / TILE))
    const tx1 = Math.min(this.data.tilesPerSide - 1, Math.floor((rect.x1 - 1) / TILE))
    const tz1 = Math.min(this.data.tilesPerSide - 1, Math.floor((rect.z1 - 1) / TILE))
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) this.captureTile(kind, tileKey(tx, tz))
  }

  /** Remembers object tiles before they change. */
  captureObjects(keys: Iterable<TileKey>): void {
    for (const key of keys) this.captureTile('o', key)
  }

  /** Everything of one kind (whole-terrain operations). */
  captureAll(kind: TileKind): void {
    const t = this.data.tilesPerSide
    for (let tz = 0; tz < t; tz++) for (let tx = 0; tx < t; tx++) this.captureTile(kind, tileKey(tx, tz))
  }

  private captureTile(kind: TileKind, key: TileKey): void {
    const id = `${kind}:${key}`
    if (!this.captured.has(id)) this.captured.set(id, snapshot(this.data, kind, key))
  }

  get empty(): boolean {
    return this.captured.size === 0
  }

  /** Ends the edit: the patch to undo and redo it (null when nothing was touched). */
  finish(): TerrainPatch | null {
    if (!this.captured.size) return null
    const before = [...this.captured.values()]
    const after = before.map((s) => snapshot(this.data, s.kind, s.key))
    const bytes = before.reduce((n, s) => n + sizeOf(s), 0) * 2
    return { label: this.label, before, after, bytes }
  }
}

export function undoPatch(data: TerrainData, patch: TerrainPatch): void {
  for (const snap of patch.before) restore(data, snap)
}

export function redoPatch(data: TerrainData, patch: TerrainPatch): void {
  for (const snap of patch.after) restore(data, snap)
}
