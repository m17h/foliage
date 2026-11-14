/** Fitting a 2D character's Collision to its art (pure). */
import type { FrameRect } from '@shared/sprite'

export interface FittedCollider {
  size: [number, number, number]
  offset: [number, number, number]
}

/** A capsule around the drawn pixels of a frame (meters, relative to the sprite's pivot). */
export function colliderForFrame(alpha: (x: number, y: number) => number, rect: FrameRect, pixelsPerUnit: number): FittedCollider | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      if (alpha(rect.x + x, rect.y + y) < 32) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  if (maxX < 0) return null
  const ppu = pixelsPerUnit || 100
  const width = Math.max(0.15, ((maxX - minX + 1) * 0.72) / ppu)
  const height = Math.max(width, ((maxY - minY + 1) * 0.96) / ppu)
  // The pivot in frame pixels from the top-left (pivot y counts up from the bottom).
  const pivotTop = rect.height * (1 - rect.pivot[1])
  const feet = (pivotTop - (maxY + 1)) / ppu
  const r = (n: number) => Math.round(n * 1000) / 1000
  return { size: [r(width), r(height), r(width)], offset: [0, r(feet + height / 2), 0] }
}
