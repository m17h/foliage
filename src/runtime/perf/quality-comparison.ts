/** A brief synchronous comparison, with no animation tick between either
 * picture. A one-pixel read waits for the GPU. Browser scheduling, readback
 * and shader caches influence this estimate, so report the range as well. */
import type { Quality } from '@shared/look/schema'
import { lowerQuality, type QualityComparison, type QualitySample } from '@shared/performance-help'

interface ComparisonHost {
  scene: string
  quality: Quality
  override: Quality | null
  setQuality(value: Quality | null): void
  draw(): void
  /** Wait for the submitted work, then return the physical canvas size. */
  finish(): [number, number]
  picture(): string | null
  now(): number
}

export function measureQuality(host: ComparisonHost): QualityComparison | null {
  const next = lowerQuality(host.quality)
  if (!next) return null
  const previous = host.override
  const end = host.now() + 2500
  const sample = (quality: Quality): QualitySample | null => {
    // One warm-up per side so a new shader's initial compilation is not a sample.
    host.draw()
    const pixels = host.finish()
    const readings: number[] = []
    for (let i = 0; i < 3; i++) {
      const start = host.now()
      if (start > end) return null
      host.draw()
      const [width, height] = host.finish()
      if (width !== pixels[0] || height !== pixels[1]) return null
      readings.push(Math.round((host.now() - start) * 100) / 100)
    }
    readings.sort((a, b) => a - b)
    const image = host.picture()
    return image ? { quality, pixels, image, min: readings[0]!, ms: readings[1]!, max: readings[2]! } : null
  }
  const before = sample(host.quality)
  if (!before) return null
  try {
    host.setQuality(next)
    const after = sample(next)
    return after && { scene: host.scene, overridden: previous !== null, before, after }
  } finally {
    // The next frame is always the original, even on context loss or a failed read.
    host.setQuality(previous)
    host.draw()
  }
}
