/**
 * Small previews of particle pictures for the Picture picker (PictureFields.tsx):
 * an engine shape (a tile of the particle atlas, drawn white), or a picture
 * the editor's picture store reads (the engine's pixel art, a pixel art
 * document or an image of the project; its fullest frame). Data URLs, made
 * once and again when a picture's file changes (the store's version).
 */
import { useEffect, useState } from 'react'
import type { ParticleShape } from '@shared/effects/format'
import { ATLAS_COLUMNS, ATLAS_WIDTH, particleAtlas, SHAPE_TILES, TILE } from '@runtime/effects/shapes'
import { editorPictures } from './pictures'

const shapeUrls = new Map<string, string>()

/** An engine shape as a white picture on transparency (its first frame). */
export function shapePreview(shape: ParticleShape): string | null {
  const known = shapeUrls.get(shape)
  if (known) return known
  if (typeof document === 'undefined') return null
  const info = SHAPE_TILES[shape]
  if (!info) return null
  const atlas = particleAtlas()
  // A flipbook (smoke, flame) shows a frame from its middle, where it is fullest.
  const tile = info.tile + (info.frames > 1 ? Math.floor(info.frames / 3) : 0)
  const tx = (tile % ATLAS_COLUMNS) * TILE
  const ty = Math.floor(tile / ATLAS_COLUMNS) * TILE
  const canvas = document.createElement('canvas')
  canvas.width = TILE
  canvas.height = TILE
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const image = ctx.createImageData(TILE, TILE)
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const from = ((ty + y) * ATLAS_WIDTH + tx + x) * 4
      const to = (y * TILE + x) * 4
      const lum = atlas[from]!
      image.data[to] = lum
      image.data[to + 1] = lum
      image.data[to + 2] = lum
      image.data[to + 3] = atlas[from + 3]!
    }
  }
  ctx.putImageData(image, 0, 0)
  const url = canvas.toDataURL('image/png')
  shapeUrls.set(shape, url)
  return url
}

const pictureUrls = new Map<string, { version: number; url: string | null }>()

/** A picture file (`builtin:<name>`, a `*.pixel.json`, an image) as a data URL of its fullest frame; null while it loads or when it cannot be read. */
function picturePreviewNow(file: string): string | null {
  const entry = editorPictures.picture({ file, columns: 1, rows: 1 })
  const known = pictureUrls.get(file)
  if (known && known.version === entry.version) return known.url
  const data = entry.data
  if (!data || typeof document === 'undefined') return known?.url ?? null
  // The frame with the most of the picture in it (a sparkle at its brightest).
  let best = 0
  let bestCount = -1
  for (let f = 0; f < data.frames; f++) {
    const fx = (f % data.columns) * data.frameWidth
    const fy = Math.floor(f / data.columns) * data.frameHeight
    let count = 0
    for (let y = 0; y < data.frameHeight; y++) for (let x = 0; x < data.frameWidth; x++) if (data.data[((fy + y) * data.width + fx + x) * 4 + 3]! > 24) count++
    if (count > bestCount) {
      bestCount = count
      best = f
    }
  }
  const fx = (best % data.columns) * data.frameWidth
  const fy = Math.floor(best / data.columns) * data.frameHeight
  const canvas = document.createElement('canvas')
  canvas.width = data.frameWidth
  canvas.height = data.frameHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const image = ctx.createImageData(data.frameWidth, data.frameHeight)
  for (let y = 0; y < data.frameHeight; y++) {
    const row = ((fy + y) * data.width + fx) * 4
    image.data.set(data.data.subarray(row, row + data.frameWidth * 4), y * data.frameWidth * 4)
  }
  ctx.putImageData(image, 0, 0)
  const url = canvas.toDataURL('image/png')
  pictureUrls.set(file, { version: entry.version, url })
  return url
}

/** A picture's preview, drawn again when its file loads or changes. */
export function usePicturePreview(file: string | null): string | null {
  const [, bump] = useState(0)
  useEffect(() => editorPictures.subscribe(() => bump((n) => n + 1)), [])
  return file ? picturePreviewNow(file) : null
}
