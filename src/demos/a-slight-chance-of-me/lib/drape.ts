// A soft round mark that lies on the ground whatever its shape: the storm's shadow, and the ring under its aim.
import * as THREE from 'three'

export function drape(color: string, stops: readonly [number, number][], segments = 64) {
  const rings = stops.length
  const pos = new Float32Array(rings * segments * 3)
  const col = new Float32Array(rings * segments * 4)
  const index: number[] = []
  for (let r = 0; r < rings - 1; r++)
    for (let s = 0; s < segments; s++) {
      const a = r * segments + s
      const b = r * segments + ((s + 1) % segments)
      index.push(a, b, a + segments, b, b + segments, a + segments)
    }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(col, 4))
  geometry.setIndex(index)
  for (let r = 0; r < rings; r++) for (let s = 0; s < segments; s++) col.set([1, 1, 1, stops[r]![1]], (r * segments + s) * 4)
  const material = new THREE.MeshBasicMaterial({
    color,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.renderOrder = 2
  return {
    mesh,
    material,
    place(x: number, z: number, radius: number, height: (x: number, z: number) => number, wave = 0, turn = 0) {
      const middle = height(x, z)
      for (let r = 0; r < rings; r++)
        for (let s = 0; s < segments; s++) {
          const a = (s / segments) * Math.PI * 2 + turn
          const rr = stops[r]![0] * radius * (1 + wave * Math.sin(a * 5 + turn * 3) * 0.02)
          // Where the ground falls away (over the dish's edge) the mark ends instead of hanging down.
          let out = rr
          let h = height(x + Math.cos(a) * out, z + Math.sin(a) * out)
          const gone = Math.abs(h - middle) > 1.3
          for (let i = 0; i < 5 && Math.abs(h - middle) > 1.3; i++) h = height(x + Math.cos(a) * (out *= 0.75), z + Math.sin(a) * out)
          const k = (r * segments + s) * 3
          pos[k] = x + Math.cos(a) * out
          pos[k + 1] = h + 0.05
          pos[k + 2] = z + Math.sin(a) * out
          col[(r * segments + s) * 4 + 3] = gone ? 0 : stops[r]![1]
        }
      geometry.attributes.position!.needsUpdate = true
      geometry.attributes.color!.needsUpdate = true
    },
  }
}
