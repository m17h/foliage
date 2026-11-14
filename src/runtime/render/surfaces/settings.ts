/**
 * Page-wide surface settings, from the scene's Quality (low, medium, high):
 * texture size of layered materials and how many sides they sample.
 * Changing the quality rebuilds rich materials (listeners).
 */
export type SurfaceQuality = 'low' | 'medium' | 'high'

export const surfaceSettings = {
  quality: 'medium' as SurfaceQuality,
}

const listeners = new Set<() => void>()

/** Texture array side for layered materials at the current quality. */
export function richTextureSize(): number {
  return surfaceSettings.quality === 'low' ? 256 : surfaceSettings.quality === 'high' ? 1024 : 512
}

export function setSurfaceQuality(quality: SurfaceQuality): void {
  if (surfaceSettings.quality === quality) return
  surfaceSettings.quality = quality
  for (const listener of listeners) listener()
}

export function onSurfaceQuality(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
