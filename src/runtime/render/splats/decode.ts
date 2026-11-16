/**
 * File bytes -> GPU-ready splat data: read the format, apply the splat's
 * edits, build the level of detail, pack for the GPU. Pure (no DOM, no
 * three): the editor runs it in a worker, Play on its own thread when it must.
 *
 * `DecodedSplat` is also the layout of the cache file (./cache-file.ts) so a
 * splat decoded once opens instantly afterwards.
 */
import { readSplatAsync, type SplatFileInfo } from '@shared/splat/io'
import { guessUp, type UpGuess } from '@shared/splat/orient'
import { browserImageDecoder } from './image-decoder'
import { cloudBounds, robustBounds, subsetCloud, type SplatBounds, type SplatCloud } from '@shared/splat/data'
import { buildLod } from '@shared/splat/lod'
import { applyEdits as applySplatEdits, type SplatEdits } from '@shared/splat/edit-ops'
import { packCloud } from './pack'

export interface DecodedSplat {
  /** Splats in the packed data (originals then level-of-detail splats). */
  count: number
  /** Splats in the (edited) file. */
  originalCount: number
  nodes: Float32Array
  nodeCount: number
  /** `packCloud` output. */
  packed: Uint32Array
  /** Centres, 3 floats per splat (for sorting). */
  positions: Float32Array
  /** Bounds of the centres ignoring stray floaters, in the file's frame. */
  bounds: SplatBounds
  /** Bounds of every centre. */
  fullBounds: SplatBounds
  info: SplatFileInfo
  /** True for the quick, coarse first look of a large file (a full one follows). */
  coarse: boolean
  /** Which way is up in the file (guessed from what it says and its splats). */
  up: UpGuess
  /** Higher-order colour of the first `originalCount` splats, in level-of-detail order (sh.degree x 3 floats per coefficient). */
  sh?: { degree: 1 | 2 | 3; coeffs: Float32Array }
}

/** Edits applied after reading (default: Splat worlds' `applyEdits`, src/shared/splat/edit-ops.ts). */
export type ApplyEdits = (cloud: SplatCloud, edits: unknown) => SplatCloud

export interface DecodeOptions {
  edits?: unknown
  applyEdits?: ApplyEdits
  onProgress?: (fraction: number, stage: 'read' | 'detail' | 'pack') => void
  /** Called with a coarse version (about 60 000 splats) before the full one, for files above that. */
  onCoarse?: (coarse: DecodedSplat) => void
}

export const COARSE_SPLATS = 60_000

/** The usual sign convention of a format when the data cannot tell (COLMAP-world files are y down). */
function formatFallback(info: SplatFileInfo): 'y' | '-y' {
  return info.format === 'gltf' || info.format === 'spz' ? 'y' : '-y'
}

function fromCloud(cloud: SplatCloud, info: SplatFileInfo, coarse: boolean, onProgress?: DecodeOptions['onProgress'], up?: UpGuess): DecodedSplat {
  const lod = buildLod(cloud, { onProgress: (f) => onProgress?.(f, 'detail') })
  onProgress?.(0, 'pack')
  const packed = packCloud(lod.cloud)
  onProgress?.(1, 'pack')
  return {
    count: lod.cloud.count,
    originalCount: lod.originalCount,
    nodes: lod.nodes,
    nodeCount: lod.nodeCount,
    packed,
    positions: lod.cloud.positions,
    bounds: robustBounds(cloud),
    fullBounds: cloudBounds(cloud),
    info,
    coarse,
    up: up ?? guessUp(cloud, info.upHint, formatFallback(info)),
    ...(cloud.sh && !coarse ? { sh: { degree: cloud.sh.degree, coeffs: reorderSH(cloud.sh.coeffs, cloud.sh.degree, lod.order, lod.originalCount) } } : {}),
  }
}

function reorderSH(coeffs: Float32Array, degree: number, order: Uint32Array, n: number): Float32Array {
  const per = ((degree + 1) * (degree + 1) - 1) * 3
  const out = new Float32Array(n * per)
  for (let i = 0; i < n; i++) out.set(coeffs.subarray(order[i]! * per, order[i]! * per + per), i * per)
  return out
}

/** Every `step`-th splat, made a little bigger so the coarse look has no holes. */
function coarseOf(cloud: SplatCloud): SplatCloud {
  const step = Math.ceil(cloud.count / COARSE_SPLATS)
  const idx: number[] = []
  for (let i = 0; i < cloud.count; i += step) idx.push(i)
  const sub = subsetCloud(cloud, idx)
  const grow = Math.min(3, Math.sqrt(step))
  for (let i = 0; i < sub.scales.length; i++) sub.scales[i] = sub.scales[i]! * grow
  return sub
}

export async function decodeSplat(bytes: Uint8Array, name: string, options: DecodeOptions = {}): Promise<DecodedSplat> {
  const { cloud: raw, info } = await readSplatAsync(bytes, name, { decodeImage: browserImageDecoder, onProgress: (f) => options.onProgress?.(f, 'read') })
  const up = guessUp(raw, info.upHint, formatFallback(info))
  let cloud = raw
  if (options.edits) cloud = (options.applyEdits ?? ((c, e) => applySplatEdits(c, e as SplatEdits)))(raw, options.edits)
  if (options.onCoarse && cloud.count > COARSE_SPLATS * 2) options.onCoarse(fromCloud(coarseOf(cloud), info, true, undefined, up))
  return fromCloud(cloud, info, false, options.onProgress, up)
}

/** Decodes an in-memory cloud (made by code: synthetic content, splats from the project's own content). */
export function decodeCloud(cloud: SplatCloud, info: SplatFileInfo = { format: 'ply', upHint: 'y' }): DecodedSplat {
  return fromCloud(cloud, info, false)
}

/** Buffers to transfer when posting a decoded splat between threads. */
export function decodedTransfer(d: DecodedSplat): ArrayBuffer[] {
  return [d.nodes.buffer, d.packed.buffer, d.positions.buffer, ...(d.sh ? [d.sh.coeffs.buffer] : [])] as ArrayBuffer[]
}
