/**
 * SOG (PlayCanvas "spatially ordered Gaussians", written by SuperSplat and
 * splat-transform): a zip whose root holds `meta.json` and lossless WebP
 * images of quantised attributes. Versions 2 and 3 are read (version 1, the
 * early "SOGS" layout, gives a clear message).
 *
 *   means_l/means_u  16-bit positions per axis, log-encoded between mins and maxs
 *   scales           codebook indices (log scale)
 *   quats            v2: smallest three + largest index in alpha (252..255)
 *                    v3: exponential map in RGB
 *   sh0              DC codebook indices + opacity (v2: a/255, v3: (a/204)^2)
 *   shN_centroids / shN_labels   higher-order colour palette (64 entries per row)
 *
 * Positions are in the 3DGS PLY frame (y down). The images have to be
 * decoded to RGBA, which needs the browser's image decoder: `readSog` is
 * asynchronous and takes the decoder (`decodeImage`), so the format logic is
 * the same in a worker, the editor and tests (which pass raw pixels).
 */
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js'
import { SH_C0, createCloud, shCoeffCount, shDegreeFor, type SplatCloud } from '../data'
import { SplatFileError, checkCount, normalizeQuat, type ReadSplatOptions, type SplatFileInfo } from './common'

export interface DecodedImage {
  width: number
  height: number
  /** RGBA bytes, row-major from the top-left, not premultiplied. */
  data: Uint8Array | Uint8ClampedArray
}

/** Turns an image file's bytes into RGBA pixels. */
export type ImageDecoder = (bytes: Uint8Array, name: string) => Promise<DecodedImage>

export function looksLikeSog(bytes: Uint8Array, name: string): boolean {
  const zip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  return zip && /\.sog$/i.test(name)
}

interface Meta {
  version?: number
  count: number
  means: { mins: number[]; maxs: number[]; files: string[] }
  scales: { codebook?: number[]; mins?: number[]; maxs?: number[]; files: string[] }
  quats: { files: string[] }
  sh0: { codebook?: number[]; files: string[] }
  shN?: { count: number; bands: number; codebook: number[]; files: string[] }
  opacity?: { max?: number }
}

const unlog = (n: number) => Math.sign(n) * (Math.exp(Math.abs(n)) - 1)

export async function readSog(
  bytes: Uint8Array,
  name: string,
  options: ReadSplatOptions & { decodeImage?: ImageDecoder } = {},
): Promise<{ cloud: SplatCloud; info: SplatFileInfo }> {
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes)
  } catch {
    throw new SplatFileError(`"${name}" is not a readable zip: a SOG file is a zip of meta.json and images. Export it again.`)
  }
  const find = (file: string) => files[file] ?? files[Object.keys(files).find((k) => k.split('/').pop() === file) ?? '']
  const metaBytes = find('meta.json')
  if (!metaBytes) throw new SplatFileError(`"${name}" has no meta.json: it is not a SOG splat.`)
  let meta: Meta
  try {
    meta = JSON.parse(new TextDecoder().decode(metaBytes)) as Meta
  } catch {
    throw new SplatFileError(`"${name}": its meta.json is not valid JSON.`)
  }
  const version = meta.version
  if (version === undefined) {
    throw new SplatFileError(`"${name}" is an early SOG (version 1). Convert it with splat-transform to a newer SOG, SPZ or PLY.`)
  }
  if (version !== 2 && version !== 3) throw new SplatFileError(`"${name}" is SOG version ${version}, which Foliage does not read. Use SOG 2 or 3, SPZ or PLY.`)
  const count = meta.count
  checkCount(count, name)
  if (!meta.means?.files || !meta.scales?.codebook || !meta.sh0?.codebook || !meta.quats?.files) {
    throw new SplatFileError(`"${name}": its meta.json is missing means, scales, quats or sh0.`)
  }
  const decode = options.decodeImage
  if (!decode) throw new SplatFileError(`"${name}" is a SOG splat, whose pictures can only be decoded in the editor or the game.`)
  const image = async (file: string | undefined): Promise<DecodedImage> => {
    if (!file) throw new SplatFileError(`"${name}": meta.json names no image for a property.`)
    const data = find(file)
    if (!data) throw new SplatFileError(`"${name}" lacks "${file}", which its meta.json needs.`)
    const img = await decode(data, file)
    if (img.width * img.height < count && !file.startsWith('shN_centroids')) {
      throw new SplatFileError(`"${name}": "${file}" is ${img.width}x${img.height}, too small for ${count.toLocaleString('en-US')} splats.`)
    }
    return img
  }
  const [meansL, meansU, scalesI, quatsI, sh0I] = await Promise.all([
    image(meta.means.files[0]),
    image(meta.means.files[1]),
    image(meta.scales.files[0]),
    image(meta.quats.files[0]),
    image(meta.sh0.files[0]),
  ])
  options.onProgress?.(0.5)
  const bands = meta.shN && !options.skipSH ? Math.min(3, meta.shN.bands) : 0
  const cloud = createCloud(count, bands)
  const { mins, maxs } = meta.means
  const sc = meta.scales.codebook
  const cc = meta.sh0.codebook
  const lo = meansL.data, hi = meansU.data, s = scalesI.data, q = quatsI.data, c = sh0I.data
  const v3 = version === 3
  for (let i = 0; i < count; i++) {
    const o = i * 4
    for (let a = 0; a < 3; a++) {
      const v = lo[o + a]! | (hi[o + a]! << 8)
      const n = mins[a]! + (maxs[a]! - mins[a]!) * (v / 65535)
      cloud.positions[i * 3 + a] = unlog(n)
      cloud.scales[i * 3 + a] = Math.exp(sc[s[o + a]!] ?? 0)
      cloud.colors[i * 3 + a] = 0.5 + (cc[c[o + a]!] ?? 0) * SH_C0
    }
    cloud.opacities[i] = v3 ? Math.min(1, (c[o + 3]! / 204) ** 2) : c[o + 3]! / 255
    // Quaternion as (w, x, y, z), stored x y z w.
    let w = 1, x = 0, y = 0, z = 0
    if (v3) {
      const px = (q[o]! - 128) / 127, py = (q[o + 1]! - 128) / 127, pz = (q[o + 2]! - 128) / 127
      const r = Math.hypot(px, py, pz)
      const theta = (Math.PI / 2) * r
      const k = r > 0 ? Math.sin(theta) / r : 0
      w = Math.cos(theta)
      x = px * k
      y = py * k
      z = pz * k
    } else {
      const tag = q[o + 3]!
      if (tag >= 252) {
        const largest = tag - 252
        const comps = [q[o]!, q[o + 1]!, q[o + 2]!].map((b) => ((b / 255) * 2 - 1) / Math.SQRT2)
        const wxyz = [0, 0, 0, 0]
        let k = 0, sum = 0
        for (let j = 0; j < 4; j++) {
          if (j === largest) continue
          wxyz[j] = comps[k++]!
          sum += wxyz[j]! * wxyz[j]!
        }
        wxyz[largest] = Math.sqrt(Math.max(0, 1 - sum))
        ;[w, x, y, z] = wxyz as [number, number, number, number]
      }
    }
    cloud.rotations[i * 4] = x
    cloud.rotations[i * 4 + 1] = y
    cloud.rotations[i * 4 + 2] = z
    cloud.rotations[i * 4 + 3] = w
    normalizeQuat(cloud.rotations, i)
  }
  if (cloud.sh && meta.shN) {
    const [centroids, labels] = await Promise.all([image(meta.shN.files[0]), image(meta.shN.files[1])])
    const per = shCoeffCount(meta.shN.bands) // coefficients per channel in the palette
    const keep = shCoeffCount(bands)
    const cb = meta.shN.codebook
    const palette = meta.shN.count
    const cw = centroids.width
    for (let i = 0; i < count; i++) {
      const o = i * 4
      const label = labels.data[o]! | (labels.data[o + 1]! << 8) | (v3 ? labels.data[o + 2]! << 16 : 0)
      if (label >= palette) continue
      const u0 = (label % 64) * per
      const row = Math.floor(label / 64)
      for (let k = 0; k < keep; k++) {
        const t = (row * cw + u0 + k) * 4
        for (let ch = 0; ch < 3; ch++) cloud.sh.coeffs[(i * keep + k) * 3 + ch] = cb[centroids.data[t + ch]!] ?? 0
      }
    }
  }
  options.onProgress?.(1)
  void shDegreeFor
  return { cloud, info: { format: 'sog', upHint: '-y', notes: [`SOG version ${version}`] } }
}
