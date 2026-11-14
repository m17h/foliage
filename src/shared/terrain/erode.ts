/**
 * Erosion: what makes generated or hand-sculpted hills look natural.
 *
 *   thermal    material slides down slopes steeper than the talus angle
 *              (softens cliffs into scree slopes)
 *   hydraulic  rain droplets run downhill, pick up sediment where they
 *              speed up and drop it where they slow down (gullies, river
 *              beds, fans of sediment at the foot of hills)
 *
 * Both work on a sample rectangle with a weight mask, so the erode brush
 * and the whole-terrain operation share them.
 */
import type { SampleRect, TerrainData } from './data'
import { rng } from './noise'

export interface ErodeOptions {
  /** Hydraulic droplets per 1000 samples. */
  droplets?: number
  /** Thermal passes. */
  thermal?: number
  /** Talus angle in degrees for thermal erosion. */
  talus?: number
  /** 0..1 how strong (sediment capacity / erosion speed). */
  strength?: number
  seed?: number
  /** Told how far along the hydraulic pass is (0..1), now and then. */
  progress?: (fraction: number) => void
}

/** Erodes the whole terrain (or a region) with both passes. */
export function erodeTerrain(data: TerrainData, rect: SampleRect = { x0: 0, z0: 0, x1: data.n, z1: data.n }, options: ErodeOptions = {}, mask?: (ix: number, iz: number) => number): void {
  const strength = options.strength ?? 0.5
  hydraulic(data, rect, ((rect.x1 - rect.x0) * (rect.z1 - rect.z0) * (options.droplets ?? 60)) / 1000, strength, options.seed ?? 1, mask, options.progress)
  thermal(data, rect, options.thermal ?? 6, options.talus ?? 38, mask)
}

/** The erode brush: a short pass of both inside a circle, faded by falloff. */
export function erodeRegion(data: TerrainData, rect: SampleRect, cx: number, cz: number, radius: number, falloff: number, strength: number, seed: number): void {
  const core = 1 - Math.min(1, Math.max(0, falloff))
  const mask = (ix: number, iz: number) => {
    const t = Math.hypot(data.sampleX(ix) - cx, data.sampleZ(iz) - cz) / radius
    if (t >= 1) return 0
    if (t <= core) return 1
    const u = (t - core) / (1 - core || 1)
    return 1 - u * u * (3 - 2 * u)
  }
  const area = (rect.x1 - rect.x0) * (rect.z1 - rect.z0)
  hydraulic(data, rect, Math.max(8, area * 0.04 * strength), 0.6 * strength + 0.2, seed + Math.floor(cx * 7 + cz * 13), mask)
  thermal(data, rect, 2, 36, mask)
}

function thermal(data: TerrainData, rect: SampleRect, passes: number, talusDeg: number, mask?: (ix: number, iz: number) => number): void {
  const { heights, n, cell } = data
  const talus = Math.tan((talusDeg * Math.PI) / 180) * cell
  const diag = talus * Math.SQRT2
  const w = rect.x1 - rect.x0
  const weights = mask ? new Float32Array(w * (rect.z1 - rect.z0)) : null
  if (weights && mask) for (let z = rect.z0; z < rect.z1; z++) for (let x = rect.x0; x < rect.x1; x++) weights[(z - rect.z0) * w + x - rect.x0] = mask(x, z)
  const offsets = [
    [1, 0, talus],
    [-1, 0, talus],
    [0, 1, talus],
    [0, -1, talus],
    [1, 1, diag],
    [-1, -1, diag],
    [1, -1, diag],
    [-1, 1, diag],
  ] as const
  for (let p = 0; p < passes; p++) {
    for (let z = Math.max(1, rect.z0); z < Math.min(n - 1, rect.z1); z++) {
      for (let x = Math.max(1, rect.x0); x < Math.min(n - 1, rect.x1); x++) {
        const k = weights ? weights[(z - rect.z0) * w + x - rect.x0]! : 1
        if (k <= 0) continue
        const i = z * n + x
        const h = heights[i]!
        let total = 0
        let maxDiff = 0
        for (const [dx, dz, limit] of offsets) {
          const d = h - heights[i + dz * n + dx]! - limit
          if (d > 0) {
            total += d
            if (d > maxDiff) maxDiff = d
          }
        }
        if (total <= 0) continue
        const move = maxDiff * 0.5 * k
        for (const [dx, dz, limit] of offsets) {
          const j = i + dz * n + dx
          const d = h - heights[j]! - limit
          if (d > 0) heights[j] = heights[j]! + (move * d) / total
        }
        heights[i] = h - move
      }
    }
  }
}

/**
 * Droplet hydraulic erosion (after Hans Theobald Beyer's "Implementation of
 * a method for hydraulic erosion"), with erosion spread over a small radius
 * so it does not dig single-sample pits.
 */
function hydraulic(data: TerrainData, rect: SampleRect, droplets: number, strength: number, seed: number, mask?: (ix: number, iz: number) => number, progress?: (fraction: number) => void): void {
  const { heights, n, cell } = data
  const random = rng(seed)
  const inertia = 0.05
  const capacityFactor = 4 * strength
  const minCapacity = 0.01
  const erodeSpeed = 0.3 * strength
  const depositSpeed = 0.3
  const evaporate = 0.02
  const gravity = 4
  const maxSteps = 48
  const radius = 2
  // Heights are in meters, samples `cell` apart: work in sample units vertically too.
  const scale = 1 / cell
  const x0 = Math.max(0, rect.x0)
  const z0 = Math.max(0, rect.z0)
  const x1 = Math.min(n - 2, rect.x1 - 1)
  const z1 = Math.min(n - 2, rect.z1 - 1)
  if (x1 <= x0 || z1 <= z0) return

  const gradient = (px: number, pz: number): [number, number, number] => {
    const ix = Math.floor(px)
    const iz = Math.floor(pz)
    const u = px - ix
    const v = pz - iz
    const i = iz * n + ix
    const hNW = heights[i]! * scale
    const hNE = heights[i + 1]! * scale
    const hSW = heights[i + n]! * scale
    const hSE = heights[i + n + 1]! * scale
    const gx = (hNE - hNW) * (1 - v) + (hSE - hSW) * v
    const gz = (hSW - hNW) * (1 - u) + (hSE - hNE) * u
    const h = hNW * (1 - u) * (1 - v) + hNE * u * (1 - v) + hSW * (1 - u) * v + hSE * u * v
    return [gx, gz, h]
  }

  // The disc erosion and deposits spread over, as (dx, dz, weight) with weights summing to 1.
  const disc: number[] = []
  let total = 0
  for (let dz = -radius; dz <= radius; dz++) for (let dx = -radius; dx <= radius; dx++) {
    const d = Math.hypot(dx, dz)
    if (d <= radius) {
      disc.push(dx, dz, radius - d)
      total += radius - d
    }
  }
  for (let k = 2; k < disc.length; k += 3) disc[k] = disc[k]! / total / scale
  const change = (px: number, pz: number, amount: number) => {
    const cx = Math.round(px)
    const cz = Math.round(pz)
    for (let k = 0; k < disc.length; k += 3) {
      const ix = cx + disc[k]!
      const iz = cz + disc[k + 1]!
      if (ix < 0 || iz < 0 || ix >= n || iz >= n) continue
      const m = mask ? mask(ix, iz) : 1
      if (m <= 0) continue
      heights[iz * n + ix] = heights[iz * n + ix]! + amount * disc[k + 2]! * m
    }
  }

  const every = Math.max(1, Math.floor(droplets / 50))
  for (let drop = 0; drop < droplets; drop++) {
    if (progress && drop % every === 0) progress(drop / droplets)
    let px = x0 + random() * (x1 - x0)
    let pz = z0 + random() * (z1 - z0)
    if (mask && mask(Math.round(px), Math.round(pz)) <= 0) continue
    let dirX = 0
    let dirZ = 0
    let speed = 1
    let water = 1
    let sediment = 0
    for (let step = 0; step < maxSteps; step++) {
      const [gx, gz, h] = gradient(px, pz)
      dirX = dirX * inertia - gx * (1 - inertia)
      dirZ = dirZ * inertia - gz * (1 - inertia)
      const len = Math.hypot(dirX, dirZ)
      if (len < 1e-8) break
      dirX /= len
      dirZ /= len
      const nx = px + dirX
      const nz = pz + dirZ
      if (nx < x0 || nz < z0 || nx >= x1 || nz >= z1) break
      const nh = gradient(nx, nz)[2]
      const dh = nh - h
      const capacity = Math.max(-dh * speed * water * capacityFactor, minCapacity)
      if (sediment > capacity || dh > 0) {
        const amount = dh > 0 ? Math.min(dh, sediment) : (sediment - capacity) * depositSpeed
        sediment -= amount
        change(px, pz, amount)
      } else {
        const amount = Math.min((capacity - sediment) * erodeSpeed, -dh)
        sediment += amount
        change(px, pz, -amount)
      }
      speed = Math.sqrt(Math.max(0, speed * speed + -dh * gravity))
      water *= 1 - evaporate
      px = nx
      pz = nz
    }
  }
}
