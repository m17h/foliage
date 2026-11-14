/**
 * Sky panoramas from the project: equirectangular .hdr / .exr / .png / .jpg /
 * .webp, or six cube faces. Loaded once per path (shared by every scene),
 * reloaded when a file changes.
 */
import {
  CubeTextureLoader,
  DataTexture,
  EquirectangularReflectionMapping,
  FloatType,
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  SRGBColorSpace,
  TextureLoader,
  type Texture,
} from 'three'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'

export interface SkyImage {
  key: string
  state: 'loading' | 'ready' | 'error'
  texture: Texture | null
  cube: boolean
  error: string | null
  /** Average linear color of the band around the horizon (for automatic fog). */
  horizon: [number, number, number] | null
}

const isHdr = (p: string) => /\.(hdr|exr)$/i.test(p)

export class SkyImages {
  private readonly cache = new Map<string, SkyImage>()
  /** Times a file changed: its URL version, so the browser fetches it again. */
  private readonly versions = new Map<string, number>()
  private versioned(path: string): string {
    const url = this.url(path)
    const v = this.versions.get(path) ?? 0
    return v ? `${url}${url.includes('?') ? '&' : '?'}v=${v}` : url
  }

  constructor(
    private readonly url: (path: string) => string,
    private readonly onChange: () => void,
    private readonly onError?: (message: string) => void,
  ) {}

  /** The image for a sky's `image` field (path or six faces); starts loading on first use. */
  get(image: string | readonly string[]): SkyImage | null {
    const paths = typeof image === 'string' ? (image ? [image] : []) : [...image]
    if (paths.length === 0) return null
    const key = paths.join('|')
    let entry = this.cache.get(key)
    if (!entry) {
      entry = { key, state: 'loading', texture: null, cube: paths.length === 6, error: null, horizon: null }
      this.cache.set(key, entry)
      this.load(entry, paths)
    }
    return entry
  }

  private load(entry: SkyImage, paths: string[]): void {
    const done = (texture: Texture) => {
      if (this.cache.get(entry.key) !== entry) {
        texture.dispose()
        return
      }
      entry.texture = texture
      entry.state = 'ready'
      entry.horizon = horizonAverage(texture)
      this.onChange()
    }
    const fail = (error: unknown) => {
      if (this.cache.get(entry.key) !== entry) return
      entry.state = 'error'
      entry.error = `Sky image "${paths.join(', ')}" could not be loaded${error instanceof Error && error.message ? `: ${error.message}` : ''}.`
      this.onError?.(entry.error)
      this.onChange()
    }
    if (entry.cube) {
      new CubeTextureLoader().load(paths.map((p) => this.versioned(p)), (texture) => {
        texture.colorSpace = SRGBColorSpace
        done(texture)
      }, undefined, fail)
      return
    }
    const path = paths[0]!
    if (isHdr(path)) {
      const loader = /\.exr$/i.test(path) ? new EXRLoader() : new HDRLoader()
      loader.setDataType(HalfFloatType)
      loader.load(this.versioned(path), (texture) => {
        texture.mapping = EquirectangularReflectionMapping
        texture.minFilter = LinearFilter
        texture.generateMipmaps = false
        done(texture)
      }, undefined, fail)
      return
    }
    new TextureLoader().load(this.versioned(path), (texture) => {
      texture.colorSpace = SRGBColorSpace
      texture.mapping = EquirectangularReflectionMapping
      texture.minFilter = LinearMipmapLinearFilter
      texture.generateMipmaps = true
      done(texture)
    }, undefined, fail)
  }

  /** A project file changed: images that use it reload. */
  invalidate(path: string): void {
    if ([...this.cache.keys()].some((key) => key.split('|').includes(path))) this.versions.set(path, (this.versions.get(path) ?? 0) + 1)
    for (const [key, entry] of this.cache) {
      if (!key.split('|').includes(path)) continue
      entry.texture?.dispose()
      this.cache.delete(key)
      this.onChange()
    }
  }

  dispose(): void {
    for (const entry of this.cache.values()) entry.texture?.dispose()
    this.cache.clear()
  }
}

function halfToFloat(h: number): number {
  const s = (h & 0x8000) >> 15
  const e = (h & 0x7c00) >> 10
  const f = h & 0x03ff
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024)
  if (e === 0x1f) return f ? NaN : (s ? -1 : 1) * Infinity
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024)
}

const srgbToLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))

/** Average color of the rows around the horizon (the middle of an equirectangular image), linear. */
export function horizonAverage(texture: Texture): [number, number, number] | null {
  try {
    if (texture instanceof DataTexture || (texture as DataTexture).isDataTexture) {
      const image = texture.image as { data: ArrayLike<number>; width: number; height: number }
      const { data, width, height } = image
      const half = texture.type === HalfFloatType
      const float = texture.type === FloatType || half
      const channels = Math.round(data.length / (width * height))
      const sum = [0, 0, 0]
      let n = 0
      const y0 = Math.floor(height * 0.45)
      const y1 = Math.ceil(height * 0.55)
      for (let y = y0; y < y1; y++) {
        for (let x = 0; x < width; x += 4) {
          const i = (y * width + x) * channels
          for (let c = 0; c < 3; c++) {
            const raw = data[i + c]!
            sum[c] = sum[c]! + (half ? halfToFloat(raw) : float ? raw : raw / 255)
          }
          n++
        }
      }
      if (!n) return null
      return [sum[0]! / n, sum[1]! / n, sum[2]! / n].map((v) => (Number.isFinite(v) ? Math.min(v, 64) : 0)) as [number, number, number]
    }
    const source = (Array.isArray(texture.image) ? texture.image[4] : texture.image) as CanvasImageSource | undefined
    if (!source || typeof document === 'undefined') return null
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 32
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(source, 0, 0, 64, 32)
    const rows = Array.isArray(texture.image) ? ctx.getImageData(0, 12, 64, 8) : ctx.getImageData(0, 14, 64, 4)
    const sum = [0, 0, 0]
    for (let i = 0; i < rows.data.length; i += 4) for (let c = 0; c < 3; c++) sum[c] = sum[c]! + srgbToLinear(rows.data[i + c]! / 255)
    const n = rows.data.length / 4
    return [sum[0]! / n, sum[1]! / n, sum[2]! / n]
  } catch {
    return null
  }
}
