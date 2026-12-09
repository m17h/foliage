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
export const STRIP_RENDER_VERSION = 1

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
