import { PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { assertCloud } from './data'
import { planCaptureViews, type CameraSpec } from './capture-plan'
import { forEachViewPoint, fuseViews, quatFromBasis, spacingForBudget, splatColorFrom, type CaptureView } from './from-mesh'
import { imageDifference, renderCloudCpu } from './render-cpu'

/** A ball (radius 1 at 0,1,0, coloured by its normal) on a checkered square (|x|, |z| < 3). */
function trace(o: Vector3, d: Vector3): { t: number; color: [number, number, number]; normal: Vector3 } | null {
  let best: { t: number; color: [number, number, number]; normal: Vector3 } | null = null
  const c = new Vector3(0, 1, 0)
  const oc = o.clone().sub(c)
  const b = oc.dot(d), cc = oc.dot(oc) - 1
  const disc = b * b - cc
  if (disc >= 0) {
    const t = -b - Math.sqrt(disc)
    if (t > 0) {
      const n = o.clone().addScaledVector(d, t).sub(c).normalize()
      best = { t, color: [0.5 + 0.4 * n.x, 0.5 + 0.4 * n.y, 0.5 + 0.4 * n.z], normal: n }
    }
  }
  if (Math.abs(d.y) > 1e-9) {
    const t = -o.y / d.y
    if (t > 0 && (!best || t < best.t)) {
      const p = o.clone().addScaledVector(d, t)
      if (Math.abs(p.x) < 3 && Math.abs(p.z) < 3) {
        const check = (Math.floor(p.x) + Math.floor(p.z)) & 1
        best = { t, color: check ? [0.85, 0.8, 0.6] : [0.3, 0.45, 0.25], normal: new Vector3(0, 1, 0) }
      }
    }
  }
  return best
}

function cameraFor(spec: { position: [number, number, number]; target: [number, number, number]; fov: number; near: number; far: number }, w: number, h: number): PerspectiveCamera {
  const cam = new PerspectiveCamera(spec.fov, w / h, spec.near, spec.far)
  cam.position.set(...spec.position)
  cam.lookAt(new Vector3(...spec.target))
  cam.updateMatrixWorld(true)
  cam.updateProjectionMatrix()
  return cam
}

function captureAnalytic(spec: CameraSpec, w: number, h: number): CaptureView {
  const cam = cameraFor(spec, w, h)
  const forward = new Vector3()
  cam.getWorldDirection(forward)
  const color = new Uint8Array(w * h * 4)
  const depth = new Float32Array(w * h)
  const dir = new Vector3()
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      dir.set(((x + 0.5) / w) * 2 - 1, 1 - ((y + 0.5) / h) * 2, 0.5).unproject(cam).sub(cam.position).normalize()
      const hit = trace(cam.position, dir)
      if (!hit) continue
      const i = y * w + x
      depth[i] = hit.t * dir.dot(forward)
      color[i * 4] = Math.round(hit.color[0] * 255)
      color[i * 4 + 1] = Math.round(hit.color[1] * 255)
      color[i * 4 + 2] = Math.round(hit.color[2] * 255)
      color[i * 4 + 3] = 255
    }
  }
  return { width: w, height: h, color, depth, cameraMatrix: cam.matrixWorld.elements, projectionInverse: cam.projectionMatrixInverse.elements }
}

const bounds = { min: [-3, -0.01, -3] as [number, number, number], max: [3, 2.01, 3] as [number, number, number] }

describe('splats from content', () => {
  const views = planCaptureViews(bounds, { ring: [6, 6, 3] }).map((v) => captureAnalytic(v, 160, 120))

  it('unprojects pixels onto the surfaces they show', () => {
    let worst = 0
    let n = 0
    forEachViewPoint(views[3]!, (p) => {
      const onBall = Math.abs(Math.hypot(p.x, p.y - 1, p.z) - 1)
      const onGround = Math.abs(p.y)
      worst = Math.max(worst, Math.min(onBall, onGround))
      n++
    })
    expect(n).toBeGreaterThan(1000)
    expect(worst).toBeLessThan(1e-3)
  })

  it('makes about as many splats as asked, flat on the surfaces, with their colours', () => {
    const spacing = spacingForBudget(views, 6000, bounds)
    const { cloud, stats } = fuseViews(views, { spacing, bounds })
    assertCloud(cloud)
    expect(stats.splats).toBeGreaterThan(3000)
    expect(stats.splats).toBeLessThan(12000)
    let ballSplats = 0, onSurface = 0, flat = 0
    for (let i = 0; i < cloud.count; i++) {
      const x = cloud.positions[i * 3]!, y = cloud.positions[i * 3 + 1]!, z = cloud.positions[i * 3 + 2]!
      const rBall = Math.hypot(x, y - 1, z)
      if (Math.abs(rBall - 1) < spacing || Math.abs(y) < spacing) onSurface++
      // Thin axis (scale z) along the surface normal.
      const [qx, qy, qz, qw] = [cloud.rotations[i * 4]!, cloud.rotations[i * 4 + 1]!, cloud.rotations[i * 4 + 2]!, cloud.rotations[i * 4 + 3]!]
      const nz: [number, number, number] = [2 * (qx * qz + qw * qy), 2 * (qy * qz - qw * qx), 1 - 2 * (qx * qx + qy * qy)]
      const expected = Math.abs(rBall - 1) < Math.abs(y) ? [x / rBall, (y - 1) / rBall, z / rBall] : [0, 1, 0]
      if (Math.abs(nz[0] * expected[0]! + nz[1] * expected[1]! + nz[2] * expected[2]!) > 0.9) flat++
      expect(cloud.scales[i * 3 + 2]!).toBeLessThanOrEqual(cloud.scales[i * 3]! + 1e-6)
      if (Math.abs(rBall - 1) < spacing && y > 1.5) {
        ballSplats++
        // Top of the ball: colour ~ 0.5 + 0.4 n, so green is high.
        expect(cloud.colors[i * 3 + 1]!).toBeGreaterThan(0.7)
      }
    }
    expect(onSurface / cloud.count).toBeGreaterThan(0.97)
    expect(flat / cloud.count).toBeGreaterThan(0.9)
    expect(ballSplats).toBeGreaterThan(50)
  })

  it('looks like the source from new angles (image difference)', () => {
    const spacing = spacingForBudget(views, 20000, bounds)
    const { cloud } = fuseViews(views, { spacing, bounds })
    const results: number[] = []
    for (let k = 0; k < 8; k++) {
      const az = (k / 8) * Math.PI * 2 + 0.3
      const spec: CameraSpec = { position: [Math.sin(az) * 7, 3.5, Math.cos(az) * 7], target: [0, 0.7, 0], fov: 45, near: 0.1, far: 50, kind: 'around' }
      const src = captureAnalytic(spec, 96, 72)
      const img = renderCloudCpu(cloud, { position: spec.position, target: spec.target, fov: spec.fov, width: 96, height: 72 })
      const diff = imageDifference(src.color, img.rgba, 96 * 72, (i) => src.depth[i]! > 0)
      results.push(diff.mae)
    }
    const mean = results.reduce((a, b) => a + b, 0) / results.length
    expect(mean).toBeLessThan(0.08)
  })

  it('fits view-dependent colour from the views', () => {
    // One flat patch seen from the left as red, from the right as blue.
    const mk = (x: number, rgb: [number, number, number]): CaptureView => {
      const cam = cameraFor({ position: [x, 2, 0.001], target: [0, 0, 0], fov: 30, near: 0.1, far: 10 }, 32, 32)
      const color = new Uint8Array(32 * 32 * 4), depth = new Float32Array(32 * 32)
      const fwd = new Vector3(); cam.getWorldDirection(fwd)
      const dir = new Vector3()
      for (let y = 0; y < 32; y++) for (let xx = 0; xx < 32; xx++) {
        dir.set(((xx + 0.5) / 32) * 2 - 1, 1 - ((y + 0.5) / 32) * 2, 0.5).unproject(cam).sub(cam.position).normalize()
        const t = -cam.position.y / dir.y
        const p = cam.position.clone().addScaledVector(dir, t)
        if (Math.abs(p.x) > 0.3 || Math.abs(p.z) > 0.3) continue
        const i = y * 32 + xx
        depth[i] = t * dir.dot(fwd)
        color.set([rgb[0] * 255, rgb[1] * 255, rgb[2] * 255, 255], i * 4)
      }
      return { width: 32, height: 32, color, depth, cameraMatrix: cam.matrixWorld.elements, projectionInverse: cam.projectionMatrixInverse.elements }
    }
    const views2 = [mk(-2, [0.9, 0.2, 0.2]), mk(2, [0.2, 0.2, 0.9])]
    const { cloud } = fuseViews(views2, { spacing: 0.1, viewDependent: true })
    expect(cloud.sh?.degree).toBe(1)
    const i = 0
    const p: [number, number, number] = [cloud.positions[0]!, cloud.positions[1]!, cloud.positions[2]!]
    const from = (x: number) => { const d: [number, number, number] = [p[0] - x, p[1] - 2, p[2]]; const l = Math.hypot(...d); return d.map((v) => v / l) as [number, number, number] }
    const left = splatColorFrom(cloud, i, from(-2)), right = splatColorFrom(cloud, i, from(2))
    expect(left[0]).toBeGreaterThan(right[0] + 0.2)
    expect(right[2]).toBeGreaterThan(left[2] + 0.2)
  })

  it('builds right-handed rotations from a basis', () => {
    const q = quatFromBasis([0, 0, -1], [0, 1, 0], [1, 0, 0])
    expect(Math.hypot(...q)).toBeCloseTo(1)
    // Rotating x gives the first column.
    const [x, y, z, w] = q
    expect(1 - 2 * (y * y + z * z)).toBeCloseTo(0)
    expect(2 * (x * z - w * y)).toBeCloseTo(-1)
  })

  it('plans views around content, and inside wide content', () => {
    expect(planCaptureViews(bounds).length).toBe(21)
    const wide = { min: [-50, 0, -50] as [number, number, number], max: [50, 8, 50] as [number, number, number] }
    const plan = planCaptureViews(wide, { groundAt: () => 0 })
    expect(plan.filter((v) => v.kind === 'inside').length).toBe(64)
  })
})
