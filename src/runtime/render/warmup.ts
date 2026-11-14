/**
 * Shaders compiled before they are needed, in the background.
 *
 * WebGL compiles a material's program the first time it is drawn, and the
 * page waits for it: a big world opens with tens of seconds of frozen
 * window, and the first explosion stutters. `compileAsync` asks for the
 * programs without waiting (the browser compiles them on its own threads,
 * several at once) and says when they are ready; drawing can wait for that
 * instead.
 */
import type { Material, Mesh, Object3D, Camera, WebGLRenderer, WebGLRenderTarget } from 'three'

/** How many of these meshes' materials this renderer has never compiled. */
export function uncompiledMaterials(renderer: WebGLRenderer, meshes: readonly Mesh[]): number {
  const properties = (renderer as unknown as { properties?: { get(object: object): { currentProgram?: unknown } } }).properties
  if (!properties) return 0
  let count = 0
  for (const mesh of meshes) {
    const material = mesh.material as Material | Material[]
    if (Array.isArray(material)) {
      for (const m of material) if (!properties.get(m).currentProgram) count++
    } else if (material && !properties.get(material).currentProgram) count++
  }
  return count
}

/**
 * Starts compiling every material of `scene` for drawing it into `target` (null: the screen) with the
 * renderer's current lights, fog and environment. The state must be set up as for drawing; it may be
 * undone as soon as this returns. Resolves when the programs are ready (or after `timeoutMs`).
 */
export function compileInBackground(renderer: WebGLRenderer, scene: Object3D, camera: Camera, target: WebGLRenderTarget | null, timeoutMs = 120_000): Promise<void> {
  if (typeof renderer.compileAsync !== 'function') return Promise.resolve()
  const saved = renderer.getRenderTarget()
  let pending: Promise<unknown>
  try {
    renderer.setRenderTarget(target)
    pending = renderer.compileAsync(scene, camera)
  } catch {
    pending = Promise.resolve()
  } finally {
    renderer.setRenderTarget(saved)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([pending, new Promise((resolve) => (timer = setTimeout(resolve, timeoutMs)))]).then(
    () => clearTimeout(timer),
    () => clearTimeout(timer),
  )
}
