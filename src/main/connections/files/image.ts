/** Recognizing downloaded images by their bytes (never by the server's word alone). */

export type ImageKind = 'png' | 'gif'

export function imageKind(data: Uint8Array): ImageKind | null {
  if (data.length >= 24 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47 &&
    data[4] === 0x0d && data[5] === 0x0a && data[6] === 0x1a && data[7] === 0x0a) return 'png'
  if (data.length >= 10 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46 && data[3] === 0x38 &&
    (data[4] === 0x37 || data[4] === 0x39) && data[5] === 0x61) return 'gif'
  return null
}

/** Pixel size of a PNG (from its IHDR chunk) or GIF; null when the bytes are not a readable image. */
export function imageSize(data: Uint8Array): { width: number; height: number } | null {
  const kind = imageKind(data)
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (kind === 'png') {
    // Signature (8), chunk length (4), "IHDR" (4), width (4), height (4).
    if (String.fromCharCode(data[12]!, data[13]!, data[14]!, data[15]!) !== 'IHDR') return null
    const width = view.getUint32(16)
    const height = view.getUint32(20)
    return width > 0 && height > 0 && width <= 16384 && height <= 16384 ? { width, height } : null
  }
  if (kind === 'gif') {
    const width = view.getUint16(6, true)
    const height = view.getUint16(8, true)
    return width > 0 && height > 0 ? { width, height } : null
  }
  return null
}
