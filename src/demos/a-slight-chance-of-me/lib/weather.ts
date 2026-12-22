// What comes out of the storm: rain with splashes, vapour on its way up, and the lightning bolt.
import * as THREE from 'three'

const M = new THREE.Matrix4()
const Q = new THREE.Quaternion()
const P = new THREE.Vector3()
const S = new THREE.Vector3()
const UP = new THREE.Vector3(0, 1, 0)
const D = new THREE.Vector3()

const DIR = new THREE.Vector3()
const LEAN = new THREE.Quaternion()
export function rainfall(scene: THREE.Object3D, max: number) {
  const drops = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.012, 0.034, 0.62, 5),
    new THREE.MeshBasicMaterial({ color: '#bfeaf6', transparent: true, opacity: 0.85 }),
    max,
  )
  const splash = new THREE.InstancedMesh(
    new THREE.RingGeometry(0.7, 1, 12).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#e6fbff', transparent: true, opacity: 0.5, depthWrite: false }),
    90,
  )
  for (const m of [drops, splash]) {
    m.frustumCulled = false
    m.castShadow = false
    scene.add(m)
  }
  const a = Array.from({ length: max }, () => ({ x: 0, y: 0, z: 0, g: 0, on: false }))
  const b = Array.from({ length: 90 }, () => ({ x: 0, y: 0, z: 0, t: 1 }))
  let next = 0
  let owed = 0
  return {
    update(
      dt: number,
      raining: boolean,
      x: number,
      y: number,
      z: number,
      radius: number,
      vx: number,
      vz: number,
      ground: (x: number, z: number) => number,
      color: THREE.Color,
      sx = 0,
      sz = 0,
    ) {
      const tall = Math.max(1, y - ground(x + sx, z + sz))
      const lean = LEAN.setFromUnitVectors(UP, DIR.set(-sx, tall, -sz).normalize()) // sx, sz: how far the wind of your will carries it
      ;(drops.material as THREE.MeshBasicMaterial).color.copy(color)
      owed = raining ? Math.min(12, owed + dt * (90 + radius * 120)) : 0
      for (let i = 0; i < max; i++) {
        const d = a[i]!
        if (!d.on && owed >= 1) {
          owed--
          const t = Math.random() * 6.283
          const r = Math.sqrt(Math.random()) * radius
          d.x = x + Math.cos(t) * r
          d.z = z + Math.sin(t) * r
          d.y = y - Math.random() * 0.6
          d.g = ground(d.x + sx, d.z + sz)
          d.on = true
        }
        if (d.on) {
          d.y -= dt * 17
          d.x += (vx * 0.35 + (sx * 17) / tall) * dt
          d.z += (vz * 0.35 + (sz * 17) / tall) * dt
          if (d.y < d.g + 0.2) {
            d.on = false
            const s = b[(next = (next + 1) % 90)]!
            s.x = d.x
            s.y = d.g + 0.06
            s.z = d.z
            s.t = 0
          }
        }
        drops.setMatrixAt(i, d.on ? M.compose(P.set(d.x, d.y, d.z), lean, S.setScalar(1)) : M.makeScale(0, 0, 0))
      }
      for (let i = 0; i < 90; i++) {
        const s = b[i]!
        s.t += dt * 3.4
        splash.setMatrixAt(i, s.t < 1 ? M.compose(P.set(s.x, s.y, s.z), Q.identity(), S.setScalar(0.04 + s.t * 0.17)) : M.makeScale(0, 0, 0))
      }
      drops.instanceMatrix.needsUpdate = splash.instanceMatrix.needsUpdate = true
    },
    destroy() {
      drops.removeFromParent()
      splash.removeFromParent()
    },
  }
}

export function vapour(scene: THREE.Object3D) {
  const n = 46
  const mesh = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshBasicMaterial({ color: '#dff6f6', transparent: true, opacity: 0.42, depthWrite: false }),
    n,
  )
  mesh.frustumCulled = false
  scene.add(mesh)
  const p = Array.from({ length: n }, () => ({ t: 2, a: 0, r: 0, s: 0 }))
  let owed = 0
  return {
    /** `within`: the drinking bowl. Every wisp starts from its surface, never from its rim or beside it. */
    update(
      dt: number,
      on: boolean,
      x: number,
      y0: number,
      y1: number,
      z: number,
      radius: number,
      color: string,
      within: { x: number; z: number; r: number },
    ) {
      ;(mesh.material as THREE.MeshBasicMaterial).color.set(color)
      owed = on ? Math.min(3, owed + dt * 34) : 0
      for (let i = 0; i < n; i++) {
        const d = p[i]!
        d.t += dt * 1.25
        if (d.t >= 1 && owed >= 1) {
          owed--
          d.t = 0
          d.a = Math.random() * 6.283
          d.r = 0.5 + Math.random() * 0.9
          d.s = 0.07 + Math.random() * 0.12
        }
        const k = d.t
        const r = radius * d.r * (1 - k * 0.72)
        const a = d.a + k * 3.2
        let px = x + Math.cos(a) * r - within.x
        let pz = z + Math.sin(a) * r - within.z
        const out = Math.hypot(px, pz) / within.r
        if (out > 1) {
          px /= out
          pz /= out
        }
        mesh.setMatrixAt(
          i,
          k < 1
            ? M.compose(
                P.set(within.x + px, y0 + (y1 - y0) * k * k * (1.6 - 0.6 * k), within.z + pz),
                Q.identity(),
                S.setScalar(d.s * Math.sin(k * Math.PI) * (1 + radius * 0.35)),
              )
            : M.makeScale(0, 0, 0),
        )
      }
      mesh.instanceMatrix.needsUpdate = true
    },
    destroy() {
      mesh.removeFromParent()
    },
  }
}

export function lightning(scene: THREE.Object3D) {
  const max = 90
  const core = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(1, 1, 1, 5),
    new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff3b8').multiplyScalar(3.2) }),
    max,
  )
  const halo = new THREE.InstancedMesh(
    core.geometry,
    new THREE.MeshBasicMaterial({ color: '#ffc93a', transparent: true, opacity: 0.36, depthWrite: false, blending: THREE.AdditiveBlending }),
    max,
  )
  const light = new THREE.PointLight('#ffe9a0', 0, 26, 1.6)
  for (const m of [core, halo]) {
    m.frustumCulled = false
    m.visible = false
    scene.add(m)
  }
  scene.add(light)
  let life = 0
  let total = 0.34
  let redraw = 0
  let width = 1
  const from = new THREE.Vector3()
  const to = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  let used = 0
  const segment = (p: THREE.Vector3, q: THREE.Vector3, w: number) => {
    if (used >= max) return
    D.subVectors(q, p)
    const len = D.length()
    if (len < 1e-4) return
    Q.setFromUnitVectors(UP, D.divideScalar(len))
    P.addVectors(p, q).multiplyScalar(0.5)
    core.setMatrixAt(used, M.compose(P, Q, S.set(w, len * 1.06, w)))
    halo.setMatrixAt(used, M.compose(P, Q, S.set(w * 3.6, len * 1.06, w * 3.6)))
    used++
  }
  const path = (p: THREE.Vector3, q: THREE.Vector3, n: number, jag: number, w: number, forks: number) => {
    const last = p.clone()
    for (let i = 1; i <= n; i++) {
      const k = i / n
      const spot = new THREE.Vector3().lerpVectors(p, q, k)
      if (i < n) spot.add(a.set(Math.random() - 0.5, (Math.random() - 0.5) * 0.4, Math.random() - 0.5).multiplyScalar(jag))
      segment(last, spot, w * (1 - 0.35 * k))
      if (forks > 0 && i > 1 && i < n - 1 && Math.random() < 0.4) {
        forks--
        path(
          spot,
          b
            .copy(spot)
            .add(a.set((Math.random() - 0.5) * 3, -1 - Math.random() * 1.6, (Math.random() - 0.5) * 3))
            .clone(),
          4,
          jag * 0.6,
          w * 0.45,
          0,
        )
      }
      last.copy(spot)
    }
  }
  const draw = () => {
    used = 0
    path(from, to, 9, 1.15, 0.045 * width, 3)
    core.count = halo.count = used
    core.instanceMatrix.needsUpdate = halo.instanceMatrix.needsUpdate = true
  }
  return {
    strike(p: THREE.Vector3, q: THREE.Vector3, power: number) {
      from.copy(p)
      to.copy(q)
      width = power
      life = total
      redraw = 0
      light.position.copy(q).y += 1.6
    },
    update(dt: number) {
      life = Math.max(0, life - dt)
      const on = life > 0
      core.visible = halo.visible = on && Math.sin(life * 70) > -0.55
      light.intensity = on ? 260 * width * (life / total) : 0
      if (on && (redraw -= dt) <= 0) {
        draw()
        redraw = 0.07
      }
    },
    destroy() {
      core.removeFromParent()
      halo.removeFromParent()
      light.removeFromParent()
    },
  }
}
