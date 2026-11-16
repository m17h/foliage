/**
 * The ".splat" format (antimatter15's web viewer): 32-byte rows, no header.
 * position f32 x3, scale f32 x3 (linear), colour RGBA u8 (display colour and
 * opacity), rotation u8 x4 (w x y z, (b - 128) / 128). No higher-order colour.
 * Same frame as the PLY it was converted from (usually y-down).
 */
import { createCloud, type SplatCloud } from '../data'
import { SplatFileError, asView, checkCount, normalizeQuat, progressTicker, type ReadSplatOptions, type SplatFileInfo } from './common'

const ROW = 32

export function readDotSplat(bytes: Uint8Array, name: string, options: ReadSplatOptions = {}): { cloud: SplatCloud; info: SplatFileInfo } {
  if (bytes.byteLength % ROW !== 0) {
    throw new SplatFileError(
      `"${name}" is ${bytes.byteLength} bytes, which is not a whole number of .splat rows (32 bytes each): the file is cut short or is not a .splat file.`,
    )
  }
  const count = bytes.byteLength / ROW
  checkCount(count, name)
  const view = asView(bytes)
  const cloud = createCloud(count)
  const tick = progressTicker(count, options.onProgress)
  for (let i = 0; i < count; i++) {
    const o = i * ROW
    for (let a = 0; a < 3; a++) {
      cloud.positions[i * 3 + a] = view.getFloat32(o + a * 4, true)
      cloud.scales[i * 3 + a] = view.getFloat32(o + 12 + a * 4, true)
      cloud.colors[i * 3 + a] = bytes[o + 24 + a]! / 255
    }
    cloud.opacities[i] = bytes[o + 27]! / 255
    cloud.rotations[i * 4 + 3] = (bytes[o + 28]! - 128) / 128
    cloud.rotations[i * 4] = (bytes[o + 29]! - 128) / 128
    cloud.rotations[i * 4 + 1] = (bytes[o + 30]! - 128) / 128
    cloud.rotations[i * 4 + 2] = (bytes[o + 31]! - 128) / 128
    normalizeQuat(cloud.rotations, i)
    tick(i)
  }
  for (let i = 0; i < count * 3; i++) {
    if (!Number.isFinite(cloud.positions[i]!)) {
      throw new SplatFileError(`"${name}" has positions that are not numbers: it is not a .splat file or it is damaged.`)
    }
  }
  options.onProgress?.(1)
  return { cloud, info: { format: 'splat', upHint: '-y' } }
}

const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v)))

/** Writes .splat rows (drops higher-order colour, which the format cannot hold). */
export function writeDotSplat(cloud: SplatCloud): Uint8Array {
  const out = new Uint8Array(cloud.count * ROW)
  const view = new DataView(out.buffer)
  for (let i = 0; i < cloud.count; i++) {
    const o = i * ROW
    for (let a = 0; a < 3; a++) {
      view.setFloat32(o + a * 4, cloud.positions[i * 3 + a]!, true)
      view.setFloat32(o + 12 + a * 4, cloud.scales[i * 3 + a]!, true)
      out[o + 24 + a] = byte(cloud.colors[i * 3 + a]! * 255)
    }
    out[o + 27] = byte(cloud.opacities[i]! * 255)
    const q = cloud.rotations
    const len = Math.hypot(q[i * 4]!, q[i * 4 + 1]!, q[i * 4 + 2]!, q[i * 4 + 3]!) || 1
    out[o + 28] = byte((q[i * 4 + 3]! / len) * 128 + 128)
    out[o + 29] = byte((q[i * 4]! / len) * 128 + 128)
    out[o + 30] = byte((q[i * 4 + 1]! / len) * 128 + 128)
    out[o + 31] = byte((q[i * 4 + 2]! / len) * 128 + 128)
  }
  return out
}
