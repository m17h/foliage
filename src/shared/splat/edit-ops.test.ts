import { describe, expect, it } from 'vitest'
import { applyEdits, cleanMask, editsKey, emptyEdits, invertSimilarity, parseEdits, selectInShapes, serializeEdits, shapeTest, shapeToFile, type SplatEdits } from './edit-ops'
import { room, CloudBuilder } from './collision/synthetic'
import { createCloud } from './data'

function grid(n: number): ReturnType<typeof createCloud> {
  const c = createCloud(n * n * n)
  let i = 0
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    c.positions.set([x, y, z], i * 3)
    c.scales.set([0.1, 0.1, 0.1], i * 3)
    c.opacities[i] = 0.9
    i++
  }
  return c
}

describe('splat edits', () => {
  it('keep, delete and transform, in order; disabled ops are skipped', () => {
    const c = grid(5)
    const edits: SplatEdits = {
      ...emptyEdits(),
      ops: [
        { op: 'keep', shapes: [{ kind: 'box', center: [2, 2, 2], size: [3, 3, 3] }] },
        { op: 'delete', shapes: [{ kind: 'sphere', center: [2, 2, 2], radius: 0.5 }] },
        { op: 'delete', shapes: [{ kind: 'sphere', center: [1, 1, 1], radius: 0.5 }], enabled: false },
        { op: 'transform', matrix: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 10, 0, 0, 1] },
      ],
    }
    const out = applyEdits(c, edits)
    expect(out.count).toBe(27 - 1)
    expect(out.positions[0]).toBe(12)
    expect(out.scales[0]).toBeCloseTo(0.2)
    expect(c.count).toBe(125)
  })

  it('a turned box and a lasso prism select what is inside', () => {
    const t = shapeTest({ kind: 'box', center: [0, 0, 0], size: [4, 1, 1], rotation: [0, Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4)] })
    expect(t(0, 0, 1.5)).toBe(true)
    expect(t(1.5, 0, 0)).toBe(false)
    // A camera at z = 10 looking down -Z: view = translate(0, 0, -10). A square lasso of half-size 0.1 at distance 1.
    const prism = shapeTest({ kind: 'prism', view: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -10, 1], points: [[-0.1, -0.1], [0.1, -0.1], [0.1, 0.1], [-0.1, 0.1]] })
    expect(prism(0.5, 0.5, 0)).toBe(true) // 0.5 / 10 = 0.05 inside
    expect(prism(1.5, 0, 0)).toBe(false)
    expect(prism(0, 0, 20)).toBe(false) // behind the camera
  })

  it('shapes made in the scene land on the same splats once moved into the file frame', () => {
    const c = grid(4)
    // The scene's fix: up from -Y, scale 2, offset.
    const fix = [2, 0, 0, 0, 0, -2, 0, 0, 0, 0, -2, 0, 1, 3, 0, 1]
    const toFile = invertSimilarity(fix)
    // In the scene the splat at file (1, 1, 1) is at (3, 1, -2).
    const sceneShape = { kind: 'sphere' as const, center: [3, 1, -2] as [number, number, number], radius: 0.6 }
    const sel = selectInShapes(c, [shapeToFile(sceneShape, toFile)])
    const picked = [...sel.keys()].filter((i) => sel[i])
    expect(picked.length).toBe(1)
    expect([...c.positions.subarray(picked[0]! * 3, picked[0]! * 3 + 3)]).toEqual([1, 1, 1])
    const box = shapeToFile({ kind: 'box', center: [3, 1, -2], size: [1, 1, 1] }, toFile)
    expect(selectInShapes(c, [box]).reduce((a, b) => a + b, 0)).toBe(1)
  })

  it('clean up removes floaters and haze, keeps the room', () => {
    const { cloud } = room({ spacing: 0.06, floaters: 300, fog: 120 })
    const { remove, report } = cleanMask(cloud, 0.5)
    // The last 420 splats are the floaters (300) then the fog (120).
    const n = cloud.count
    let floatersGone = 0, fogGone = 0, roomGone = 0
    for (let i = 0; i < n; i++) {
      if (!remove[i]) continue
      if (i >= n - 120) fogGone++
      else if (i >= n - 420) floatersGone++
      else roomGone++
    }
    expect(fogGone).toBe(120)
    expect(floatersGone).toBeGreaterThan(270)
    expect(roomGone / (n - 420)).toBeLessThan(0.01)
    expect(report.fog + report.floaters + report.blobs).toBe(floatersGone + fogGone + roomGone)
  })

  it('the file round-trips; the key ignores labels and disabled ops; bad files say why', () => {
    const edits: SplatEdits = { ...emptyEdits(), ops: [{ op: 'clean', strength: 0.5, label: 'Clean up' }] }
    const back = parseEdits(serializeEdits(edits))
    expect('edits' in back && back.edits.ops.length).toBe(1)
    const k = editsKey(edits)
    expect(editsKey({ ...edits, ops: [{ op: 'clean', strength: 0.5 }] })).toBe(k)
    expect(editsKey({ ...edits, ops: [...edits.ops, { op: 'clean', strength: 1, enabled: false }] })).toBe(k)
    expect(editsKey({ ...edits, ops: [{ op: 'clean', strength: 0.6 }] })).not.toBe(k)
    expect(editsKey(emptyEdits())).toBe('none')
    const bad = parseEdits('{"format":"foliage.splat-edits","ops":[{"op":"crop"}]}')
    expect('error' in bad && bad.error).toMatch(/keep, delete, clean and transform/)
    void CloudBuilder
  })
})

describe('clean up next to surfaces', () => {
  it('removes floaters a few centimetres from a wall, keeps the wall', async () => {
    const { CloudBuilder } = await import('./collision/synthetic')
    const b = new CloudBuilder(9)
    b.quad([-2, 0, 0], [4, 0, 0], [0, 2.5, 0], 0.05, () => [0.8, 0.8, 0.8])
    const wall = b.count
    // Floaters 4 to 12 cm in front of the wall.
    for (let i = 0; i < 60; i++) b.add([-1.8 + i * 0.06, 0.3 + (i % 7) * 0.3, 0.04 + (i % 5) * 0.02], [0.012, 0.015, 0.012], [0, 0, 0, 1], [1, 0, 1], 0.8)
    const cloud = b.build()
    const { remove } = cleanMask(cloud, 0.5)
    let wallGone = 0, floatGone = 0
    for (let i = 0; i < cloud.count; i++) if (remove[i]) (i < wall ? wallGone++ : floatGone++)
    // Those 4 cm from it touch the wall's own blur and stay.
    expect(floatGone).toBeGreaterThan(50)
    expect(wallGone / wall).toBeLessThan(0.005)
  })
})
