/**
 * Keys of the effect thumbnails kept on disk (main/thumbs.ts): a key names
 * exactly what was drawn, so a kept picture is never stale. It is made of
 * the effect's content (its file's text, or a built-in's definition) and of
 * how it is drawn (2D pixel art or 3D, pixels per meter, size and frames,
 * the app version and the strip renderer's own version, raised when the
 * drawing changes). Effects that use the project's own pictures or palette
 * files are not kept on disk: those files can change without the effect's
 * text changing. Pure and unit tested.
 */
import type { EffectDoc } from '@shared/effects/format'
import { effectFiles } from '@shared/effects/picture'

/** Raise when the way strips are drawn changes (every kept strip is drawn again). */
export const STRIP_RENDER_VERSION = 2

/** A 64-bit FNV-1a hash of a text as 16 hex digits (two 32-bit halves). */
export function contentHash(text: string): string {
  let a = 0x811c9dc5
  let b = 0x050c5d1f
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c ^ (a >>> 13), 0x01000193)
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
}

export interface StripLook {
  pixel: boolean
  pixelsPerUnit: number
  width: number
  height: number
  frames: number
  /** The app's version (a new version draws again). */
  app: string
}

/** The disk key of an effect's strip: its content and how it is drawn. */
export function stripCacheKey(content: string, look: StripLook): string {
  const how = `v${STRIP_RENDER_VERSION}|${look.app}|${look.pixel ? 'pixel' : 'smooth'}|${look.pixelsPerUnit}|${look.width}x${look.height}x${look.frames}`
  return `${contentHash(content)}-${contentHash(how)}`
}

/** Whether an effect's strip may be kept on disk (it uses no project picture or palette file). */
export function stripCacheable(doc: EffectDoc): boolean {
  return effectFiles(doc).length === 0
}

// --- how long a kept strip plays ------------------------------------------------------------------

/**
 * A strip kept on disk carries how long it plays (a one-shot's is found by drawing it, so it is not
 * known from the effect alone): a PNG text chunk ("foliage-seconds"), which image decoders skip.
 */
const SECONDS_KEY = 'foliage-seconds'

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0))
function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

/** The PNG (base64) with how many seconds its strip plays written in it, after its header. */
export function withStripSeconds(png: string, seconds: number): string {
  const bytes = fromBase64(png)
  // The signature (8 bytes) and IHDR (8 + 13 + 4).
  const at = 8 + 25
  if (bytes.length < at) return png
  const data = new TextEncoder().encode(`${SECONDS_KEY}\u0000${Math.round(seconds * 1000) / 1000}`)
  const chunk = new Uint8Array(12 + data.length)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length)
  chunk.set(new TextEncoder().encode('tEXt'), 4)
  chunk.set(data, 8)
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)))
  const out = new Uint8Array(bytes.length + chunk.length)
  out.set(bytes.subarray(0, at), 0)
  out.set(chunk, at)
  out.set(bytes.subarray(at), at + chunk.length)
  return toBase64(out)
}

/** How many seconds a kept strip plays, as written in it (null when it does not say). */
export function stripSecondsOf(png: string): number | null {
  let bytes: Uint8Array
  try {
    bytes = fromBase64(png)
  } catch {
    return null
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = 8; at + 12 <= bytes.length; ) {
    const length = view.getUint32(at)
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    if (type === 'IDAT' || type === 'IEND') return null
    if (type === 'tEXt') {
      const text = new TextDecoder().decode(bytes.subarray(at + 8, at + 8 + length))
      const [key, value] = text.split('\u0000')
      const seconds = Number(value)
      if (key === SECONDS_KEY && Number.isFinite(seconds) && seconds > 0) return seconds
    }
    at += 12 + length
  }
  return null
}
