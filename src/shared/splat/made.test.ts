import { describe, expect, it } from 'vitest'
import { decodeColliderGlb, encodeColliderGlb, heightfieldSoup, mergeSoups, simplifyMesh } from './collider-mesh'
import { describeSplat, factsText } from './describe'
import { frameFile, maskedColor, padPng, transformsJson } from './dataset'
import { splatRoom } from './synthetic'
import { decodePng, encodePng } from '../pixel/png'

describe('collider of a made splat', () => {
  it('round-trips through a binary glTF and simplifies by cells', () => {
    const N = 21
    const heights = Array.from({ length: N * N }, (_, k) => Math.sin(k) * 0.01)
    const mesh = mergeSoups([heightfieldSoup(heights, N, N, -10, -10, 1)])
    expect(mesh.indices.length).toBe((N - 1) * (N - 1) * 6)
    const simple = simplifyMesh(mesh, 2.5)
    expect(simple.indices.length).toBeLessThan(mesh.indices.length / 2)
    expect(simple.indices.length).toBeGreaterThan(0)
    const back = decodeColliderGlb(encodeColliderGlb(simple))
    expect(Array.from(back.positions)).toEqual(Array.from(simple.positions))
    expect(Array.from(back.indices)).toEqual(Array.from(simple.indices))
  })
})

describe('what a splat holds', () => {
  it('finds the floor, a clear place and draws a map of a room', () => {
    const facts = describeSplat(splatRoom({ spacing: 0.08 }))
    expect(facts.floor).not.toBeNull()
    expect(Math.abs(facts.floor!)).toBeLessThan(0.15)
    expect(facts.standAt).not.toBeNull()
    expect(facts.size[0]).toBeGreaterThan(6)
    expect(facts.map.length).toBe(12)
    expect(facts.map.join('')).toContain('.')
    expect(facts.map.join('')).toContain('#')
    expect(factsText(facts, 'Room')).toContain('Floor at y =')
  })
})

describe('posed dataset for the trainer', () => {
  it('writes Nerfstudio transforms with the starting splats', () => {
    const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2, 3, 4, 1]
    const json = JSON.parse(transformsJson({ width: 100, height: 100, fov: 90, init: 'init.ply', frames: [{ file: frameFile(0), cameraMatrix: m }] }))
    expect(json.fl_x).toBeCloseTo(50)
    expect(json.ply_file_path).toBe('init.ply')
    expect(json.frames[0]).toEqual({ file_path: 'images/frame_0001.png', transform_matrix: [[1, 0, 0, 2], [0, 1, 0, 3], [0, 0, 1, 4], [0, 0, 0, 1]] })
  })

  it('pads small PNGs past Brush 0.3.0\'s 16,387-byte header read, still a valid PNG', () => {
    const rgba = maskedColor(new Uint8Array(16 * 16 * 4).fill(200), new Float32Array(256).fill(1), 256)
    const png = encodePng({ width: 16, height: 16, data: rgba })
    expect(png.length).toBeLessThan(16_387)
    const padded = padPng(png)
    expect(padded.length).toBeGreaterThanOrEqual(17_000)
    const back = decodePng(padded)
    expect(back.width).toBe(16)
    expect(Array.from(back.data.slice(0, 4))).toEqual([200, 200, 200, 255])
  })
})

describe('cleaning a trained splat against the true surfaces', () => {
  it('drops floaters and needles, clamps oversized splats, keeps the surface', async () => {
    const { createCloud } = await import('./data')
    const { pruneToSurface } = await import('./from-mesh')
    // The direct result: a 2 x 2 m floor at y = 0, 5 cm apart.
    const n = 40
    const direct = createCloud(n * n)
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) direct.positions.set([i * 0.05 - 1, 0, j * 0.05 - 1], (i * n + j) * 3)
    // Trained: 100 on the floor, 10 floaters a metre up, 5 needles on it, 5 oversized on it.
    const trained = createCloud(120)
    for (let k = 0; k < 120; k++) {
      const floater = k >= 100 && k < 110
      trained.positions.set([((k * 7) % 40) * 0.05 - 1, floater ? 1 : 0.01, ((k * 13) % 40) * 0.05 - 1], k * 3)
      const needle = k >= 110 && k < 115
      trained.scales.set(needle ? [0.6, 0.01, 0.01] : k >= 115 ? [0.5, 0.4, 0.02] : [0.03, 0.03, 0.005], k * 3)
      trained.opacities[k] = 0.9
    }
    const { cloud, stats } = pruneToSurface(trained, direct, 0.05)
    expect(stats.offSurface).toBe(10)
    expect(stats.needles).toBe(5)
    expect(cloud.count).toBe(105)
    expect(Math.max(...cloud.scales)).toBeLessThanOrEqual(0.15 + 1e-6)
  })
})
