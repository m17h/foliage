/**
 * Decodes the WebP/PNG images inside SOG splats with the browser's own decoder (editor, workers, Play).
 *
 * The pixels are read back through WebGL2, not a 2D canvas: a 2D canvas stores colour premultiplied by
 * alpha, and SOG keeps opacity in the alpha of the colour image, so faint splats would lose their colour.
 * The 2D canvas is only the fallback where WebGL2 is missing.
 */
import { SplatFileError } from '@shared/splat/io'
import type { DecodedImage, ImageDecoder } from '@shared/splat/formats/sog'

let gl: WebGL2RenderingContext | null | undefined

function exactPixels(bitmap: ImageBitmap): DecodedImage | null {
  if (gl === undefined) {
    try {
      gl = new OffscreenCanvas(1, 1).getContext('webgl2', { premultipliedAlpha: false, antialias: false, depth: false }) as WebGL2RenderingContext | null
    } catch {
      gl = null
    }
  }
  if (!gl || gl.isContextLost()) return null
  const g = gl
  const texture = g.createTexture()
  const framebuffer = g.createFramebuffer()
  try {
    g.bindTexture(g.TEXTURE_2D, texture)
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false)
    g.pixelStorei(g.UNPACK_COLORSPACE_CONVERSION_WEBGL, g.NONE)
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, bitmap)
    g.bindFramebuffer(g.FRAMEBUFFER, framebuffer)
    g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, texture, 0)
    if (g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) return null
    const data = new Uint8Array(bitmap.width * bitmap.height * 4)
    g.pixelStorei(g.PACK_ALIGNMENT, 1)
    // Row 0 of the texture is the image's top row, and readPixels starts there too.
    g.readPixels(0, 0, bitmap.width, bitmap.height, g.RGBA, g.UNSIGNED_BYTE, data)
    return g.getError() === g.NO_ERROR ? { width: bitmap.width, height: bitmap.height, data } : null
  } finally {
    g.bindFramebuffer(g.FRAMEBUFFER, null)
    g.deleteFramebuffer(framebuffer)
    g.deleteTexture(texture)
  }
}

export const browserImageDecoder: ImageDecoder = async (bytes, name) => {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') {
    throw new SplatFileError(`"${name}" needs an image decoder, which is not available here.`)
  }
  const type = /\.png$/i.test(name) ? 'image/png' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : 'image/webp'
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  try {
    const exact = exactPixels(bitmap)
    if (exact) return exact
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | null
    if (!ctx) throw new SplatFileError(`"${name}": could not decode its images here.`)
    ctx.drawImage(bitmap, 0, 0)
    return { width: bitmap.width, height: bitmap.height, data: ctx.getImageData(0, 0, bitmap.width, bitmap.height).data }
  } finally {
    bitmap.close()
  }
}
