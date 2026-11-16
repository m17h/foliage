/** Shared types and helpers for the splat file readers and writers. */

/** Formats we can read. */
export type SplatReadFormat = 'ply' | 'spz' | 'splat' | 'ksplat' | 'sog' | 'gltf'
/** Formats we can write. */
export type SplatWriteFormat = 'ply' | 'spz' | 'splat'

export class SplatFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SplatFileError'
  }
}

export interface ReadSplatOptions {
  /** Called now and then with 0..1 while reading large files. */
  onProgress?: (fraction: number) => void
  /** Drop higher-order colour while reading (saves memory). */
  skipSH?: boolean
}

export interface WriteSplatOptions {
  /** Keep higher-order colour (default true when the cloud has it and the format supports it). */
  sh?: boolean
}

/**
 * What a file says about itself besides the splats. `upHint` is the axis
 * that points up in the file's frame when the format or its maker defines it:
 * the original 3DGS trainers (COLMAP frame) and most PLY exports are y-down
 * ('-y'); glTF is y-up ('y'); 'y?' names the vertical axis without its sign
 * (Brush's "Vertical axis: y" comment); 'unknown' when nothing says. The
 * placed default comes from orient.ts (guessUp), which also looks at the data.
 */
export interface SplatFileInfo {
  format: SplatReadFormat
  upHint?: 'y' | '-y' | 'z' | '-z' | 'x?' | 'y?' | 'z?' | 'unknown'
  notes?: string[]
}

/** Logistic function (PLY stores opacity as a logit). */
export function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x))
}

/** Inverse of `sigmoid`, clamped so 0 and 1 stay finite. */
export function logit(p: number): number {
  const c = Math.min(1 - 1e-6, Math.max(1e-6, p))
  return Math.log(c / (1 - c))
}

/** Calls `onProgress` at most every `every` items. */
export function progressTicker(total: number, onProgress?: (f: number) => void, every = 1 << 16) {
  if (!onProgress || total <= 0) return (_i: number) => {}
  return (i: number) => {
    if ((i & (every - 1)) === 0) onProgress(i / total)
  }
}

export function asView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

/** Normalises quaternion `i` in place (zero length becomes identity). */
export function normalizeQuat(q: Float32Array, i: number): void {
  const x = q[i * 4]!, y = q[i * 4 + 1]!, z = q[i * 4 + 2]!, w = q[i * 4 + 3]!
  const len = Math.hypot(x, y, z, w)
  if (len < 1e-12 || !Number.isFinite(len)) {
    q[i * 4] = 0
    q[i * 4 + 1] = 0
    q[i * 4 + 2] = 0
    q[i * 4 + 3] = 1
    return
  }
  q[i * 4] = x / len
  q[i * 4 + 1] = y / len
  q[i * 4 + 2] = z / len
  q[i * 4 + 3] = w / len
}

/** Concatenates byte arrays. */
export function joinBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.byteLength, 0)
  const out = new Uint8Array(total)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.byteLength
  }
  return out
}

/** Bytes a count of splats would need for a given per-splat stride, with a clear error past a sane limit. */
export function checkCount(count: number, name: string, max = 50_000_000): void {
  if (!Number.isFinite(count) || count < 0 || !Number.isInteger(count)) {
    throw new SplatFileError(`"${name}" says it holds ${count} splats, which is not a valid count. The file is damaged.`)
  }
  if (count > max) {
    throw new SplatFileError(
      `"${name}" holds ${count.toLocaleString('en-US')} splats, more than Foliage loads at once (${max.toLocaleString('en-US')}). Split it or reduce it in the tool that made it.`,
    )
  }
}
