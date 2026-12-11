/**
 * Rounded foliage for the 3D pixel look (environment.pixels `round`). Low-poly
 * crowns, bushes and hedges are a few big flat faces; under stepped light each
 * face takes its own tone and the tree reads as a faceted gem. Pixel artists
 * shade a crown as one soft ball of leaf clusters: lit on top toward the
 * light, darker underneath. So meshes whose material is foliage (its name says
 * leaf, foliage, bush, crown, hedge, fern, moss...) get, once, a `pixelRound`
 * attribute: the direction from the middle of the mesh (a little below it, so
 * tops face up) to each vertex. The materials get the WORLD_PIXEL_ROUND define,
 * and while the look draws, pixel-light.ts blends the surface's normal toward
 * that direction. Geometry and files are not changed; without the look (or at
 * `round` 0) everything is lit as before.
 */
import { BufferAttribute, Vector3, type BufferGeometry, type Material, type Mesh } from 'three'

/** Material (or mesh) names that mean leaves and plants. */
export const FOLIAGE_NAME = /leaf|leaves|foliage|bush|shrub|hedge|crown|canopy|frond|fern|moss|ivy|vine|treetop|tree.?top|pine.?needle|needles/i

/** Larger than this (meters across) a mesh is not one plant (a whole forest merged into one mesh): left as it is. */
const MAX_RADIUS = 9

const seen = new WeakSet<Material>()
const foliage = new WeakSet<Material>()
const _v = new Vector3()

/** Is this material foliage (by its name, or failing that its mesh's)? */
export function isFoliageMaterial(material: Material, meshName = ''): boolean {
  return FOLIAGE_NAME.test(material.name ?? '') || (!material.name && FOLIAGE_NAME.test(meshName))
}

/** The direction from just below the middle of the geometry to each vertex (object space). */
export function roundDirections(geometry: BufferGeometry): Float32Array | null {
  const position = geometry.getAttribute('position')
  if (!position) return null
  if (!geometry.boundingSphere) geometry.computeBoundingSphere()
  const sphere = geometry.boundingSphere
  if (!sphere || !(sphere.radius > 0) || sphere.radius > MAX_RADIUS) return null
  const cx = sphere.center.x
  const cy = sphere.center.y - sphere.radius * 0.3
  const cz = sphere.center.z
  const out = new Float32Array(position.count * 3)
  for (let i = 0; i < position.count; i++) {
    _v.set(position.getX(i) - cx, position.getY(i) - cy, position.getZ(i) - cz)
    if (_v.lengthSq() < 1e-10) _v.set(0, 1, 0)
    _v.normalize()
    out[i * 3] = _v.x
    out[i * 3 + 1] = _v.y
    out[i * 3 + 2] = _v.z
  }
  return out
}

/**
 * Prepares the foliage of these meshes (cheap after the first time): every mesh using a foliage
 * material gets the attribute, so the define never meets a mesh without it.
 */
export function roundFoliageForPixels(meshes: readonly Mesh[]): void {
  for (const mesh of meshes) {
    const list = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
    let any = false
    for (const m of list) {
      if (!seen.has(m)) {
        seen.add(m)
        if (isFoliageMaterial(m, mesh.name)) foliage.add(m)
      }
      if (foliage.has(m)) any = true
    }
    if (!any) continue
    const geometry = mesh.geometry
    if (!geometry.getAttribute('pixelRound')) {
      const dirs = roundDirections(geometry)
      if (!dirs) {
        // Too big to be one plant: its materials stay plain wherever they are used.
        for (const m of list) foliage.delete(m)
        continue
      }
      geometry.setAttribute('pixelRound', new BufferAttribute(dirs, 3))
    }
    for (const m of list) {
      if (!foliage.has(m)) continue
      const defines = ((m as Material & { defines?: Record<string, unknown> }).defines ??= {})
      if (!('WORLD_PIXEL_ROUND' in defines)) {
        defines.WORLD_PIXEL_ROUND = ''
        m.needsUpdate = true
      }
    }
  }
}
