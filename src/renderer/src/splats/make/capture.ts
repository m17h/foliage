/**
 * Pictures of the open scene for "Turn into a splat": colour exactly as the
 * viewport draws it (the scene's sky light, sun and shadows, materials and
 * the Look's tone mapping and grade) but without fog, plus linear depth, from
 * any number of cameras. Fusion into Gaussians is `@shared/splat/from-mesh`.
 *
 * The viewport engine calls this with its own parts (`ViewportEngine.captureForSplat`).
 * Only the objects asked for are drawn (the rest are hidden for the capture
 * and shown again after); the sky, helpers and gizmos are never in it.
 */
import {
  DepthTexture,
  FloatType,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderTarget,
  NearestFilter,
  SRGBColorSpace,
  Color,
  type Object3D,
  type WebGLRenderer,
} from 'three'
import type { CameraSpec } from '@shared/splat/capture-plan'
import type { CaptureView } from '@shared/splat/from-mesh'
import type { SceneDoc } from '@shared/scene'
import { compileInBackground } from '@runtime/render/warmup'
import { sunAmong, type WorldLook } from '@runtime/render/world/world-look'
import type { SceneScan } from '@runtime/render/scan'
import type { CrowdRenderer } from '@runtime/render/crowd'

/** What the viewport engine lends for a capture. */
export interface SplatCaptureContext {
  renderer: WebGLRenderer
  scene: Scene
  root: Object3D
  look: WorldLook
  scan: SceneScan
  crowd: CrowdRenderer
  doc: SceneDoc | null
  casterRadius: number
  /** The scene layer cameras draw (the sky and helpers are on others). */
  sceneLayer: number
  /** Entity id -> its group (objects of children are inside). */
  groups: ReadonlyMap<string, Object3D>
  prepareTerrains(camera: PerspectiveCamera): void
  /** Shaders still compiling in the background. */
  compiling(): Promise<void> | null
  /** After the capture: shadows and the view are drawn again. */
  done(): void
}

export interface SplatCaptureRequest {
  cameras: CameraSpec[]
  /** Pixels per side of each square view. */
  size: number
  /** Objects to keep (with everything under them); the whole scene when missing. */
  only?: string[]
  onProgress?: (done: number, total: number) => void
  signal?: AbortSignal
}

const depthToLinear = new ShaderMaterial({
  uniforms: { tDepth: { value: null }, near: { value: 0.1 }, far: { value: 100 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDepth; uniform float near; uniform float far; varying vec2 vUv;
    void main() {
      float d = texture2D(tDepth, vUv).x;
      if (d >= 0.999999) { gl_FragColor = vec4(0.0); return; }
      float z = d * 2.0 - 1.0;
      float linear = (2.0 * near * far) / (far + near - z * (far - near));
      gl_FragColor = vec4(linear, 0.0, 0.0, 1.0);
    }`,
  depthTest: false,
  depthWrite: false,
})
const quadScene = new Scene()
const quad = new Mesh(new PlaneGeometry(2, 2), depthToLinear)
quad.frustumCulled = false
quadScene.add(quad)
const quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)

function isDrawable(o: Object3D): boolean {
  const any = o as Object3D & { isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isSprite?: boolean }
  return !!(any.isMesh || any.isPoints || any.isLine || any.isSprite)
}

/** Hides what is not part of `only` (and its children); returns the undo. */
function isolate(ctx: SplatCaptureContext, only: string[] | undefined): () => void {
  const changed: Object3D[] = []
  const hide = (o: Object3D) => {
    if (o.visible) {
      o.visible = false
      changed.push(o)
    }
  }
  if (only?.length) {
    const keep = new Set<Object3D>()
    for (const id of only) {
      const group = ctx.groups.get(id)
      if (group) keep.add(group)
    }
    const owners = new Map<Object3D, string>()
    for (const [id, group] of ctx.groups) owners.set(group, id)
    ctx.root.traverse((o) => {
      if (!isDrawable(o)) return
      // Kept when one of the kept groups is above it.
      let p: Object3D | null = o
      while (p && p !== ctx.root) {
        if (keep.has(p)) return
        p = p.parent
      }
      hide(o)
    })
  }
  // Particles and other see-through effects would only cloud the surfaces: not captured.
  ctx.root.traverse((o) => {
    const m = (o as Mesh).material as { transparent?: boolean; depthWrite?: boolean } | undefined
    if (isDrawable(o) && o.userData?.effect) hide(o)
    else if (isDrawable(o) && m && !Array.isArray(m) && m.transparent && m.depthWrite === false && !o.userData?.water) hide(o)
  })
  return () => {
    for (const o of changed) o.visible = true
  }
}

// Not requestAnimationFrame: a hidden or covered window may not run frames at all.
const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Renders every camera; views come back in the order of `cameras`. */
export async function captureSceneViews(ctx: SplatCaptureContext, request: SplatCaptureRequest): Promise<CaptureView[]> {
  const doc = ctx.doc
  if (!doc) throw new Error('No scene is open.')
  if (doc.mode === '2d') throw new Error('Splats are made from 3D scenes.')
  const { renderer, scene, look } = ctx
  const size = Math.max(64, Math.min(4096, Math.round(request.size)))
  const linear = new WebGLRenderTarget(size, size, { samples: 4 })
  const srgb = new WebGLRenderTarget(size, size, { samples: 4 })
  srgb.texture.colorSpace = SRGBColorSpace
  const depthTarget = new WebGLRenderTarget(size, size, { depthTexture: new DepthTexture(size, size, FloatType) })
  depthTarget.depthTexture!.minFilter = NearestFilter
  depthTarget.depthTexture!.magFilter = NearestFilter
  const depthOut = new WebGLRenderTarget(size, size, { type: FloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter })
  const pixels = new Uint8Array(size * size * 4)
  const floats = new Float32Array(size * size * 4)
  // No fog: splats get the scene's fog when they are drawn.
  const env = doc.environment
  const noFog = { ...env, fog: env.fog ? { ...env.fog, amount: 0, ground: 0 } : env.fog }
  const unhide = isolate(ctx, request.only)
  const views: CaptureView[] = []
  const clear = new Color(0, 0, 0)
  try {
    look.setEnvironment(noFog, '3d')
    const total = request.cameras.length
    for (let k = 0; k < total; k++) {
      if (request.signal?.aborted) throw new Error('Stopped.')
      const spec = request.cameras[k]!
      const cam = new PerspectiveCamera(spec.fov, 1, spec.near, spec.far)
      cam.position.set(...spec.position)
      cam.up.set(0, 1, 0)
      cam.lookAt(new Vector3(...spec.target))
      cam.layers.set(ctx.sceneLayer)
      cam.updateMatrixWorld(true)
      cam.updateProjectionMatrix()
      for (let w = 0; ctx.compiling() && w < 40; w++) await Promise.race([ctx.compiling(), new Promise((r) => setTimeout(r, 100))])
      ctx.prepareTerrains(cam)
      ctx.scan.update(ctx.root)
      const sun = sunAmong(ctx.scan.directional, doc.environment.sky?.sun)
      // Compile what this view needs without freezing the window, then draw it.
      look.beginFrame(cam, sun, ctx.casterRadius)
      ctx.crowd.begin(cam, ctx.scan)
      // At most a few seconds: drawing compiles whatever is still missing.
      const compiled = compileInBackground(renderer, scene, cam, look.previewTarget(linear, srgb), 4000)
      ctx.crowd.end()
      look.endFrame()
      await compiled
      ctx.prepareTerrains(cam)
      ctx.scan.update(ctx.root)
      renderer.shadowMap.needsUpdate = true
      look.beginFrame(cam, sun, ctx.casterRadius)
      ctx.crowd.begin(cam, ctx.scan)
      let target: WebGLRenderTarget
      try {
        target = look.drawPreview(cam, clear, linear, srgb)
        renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels)
        // Depth of the same objects, without the sky.
        cam.layers.set(ctx.sceneLayer)
        renderer.setRenderTarget(depthTarget)
        renderer.setClearColor(clear, 1)
        renderer.clear(true, true, true)
        renderer.render(scene, cam)
      } finally {
        ctx.crowd.end()
        look.endFrame()
      }
      depthToLinear.uniforms.tDepth!.value = depthTarget.depthTexture
      depthToLinear.uniforms.near!.value = spec.near
      depthToLinear.uniforms.far!.value = spec.far
      renderer.setRenderTarget(depthOut)
      renderer.render(quadScene, quadCamera)
      renderer.readRenderTargetPixels(depthOut, 0, 0, size, size, floats)
      renderer.setRenderTarget(null)
      // Rows come bottom-up: flip to top-down.
      const color = new Uint8Array(size * size * 4)
      const depth = new Float32Array(size * size)
      for (let row = 0; row < size; row++) {
        const src = (size - 1 - row) * size
        color.set(pixels.subarray(src * 4, (src + size) * 4), row * size * 4)
        for (let x = 0; x < size; x++) depth[row * size + x] = floats[(src + x) * 4]!
      }
      views.push({ width: size, height: size, color, depth, cameraMatrix: cam.matrixWorld.elements.slice(), projectionInverse: cam.projectionMatrixInverse.elements.slice() })
      request.onProgress?.(k + 1, total)
      // Let the window breathe between views.
      await nextFrame()
    }
  } finally {
    unhide()
    const current = ctx.doc ?? doc
    look.setEnvironment(current.environment, current.mode)
    linear.dispose()
    srgb.dispose()
    depthTarget.depthTexture?.dispose()
    depthTarget.dispose()
    depthOut.dispose()
    renderer.setRenderTarget(null)
    ctx.done()
  }
  return views
}

/** A height map from captured views: the lowest surface seen in each cell of a grid over `bounds` (for eye-height views). */
export function groundFromViews(views: CaptureView[], bounds: { min: number[]; max: number[] }, cells = 48): (x: number, z: number) => number | null {
  const w = bounds.max[0]! - bounds.min[0]!, d = bounds.max[2]! - bounds.min[2]!
  const grid = new Float32Array(cells * cells).fill(Infinity)
  const tmp = new Vector3()
  for (const v of views) {
    const step = Math.max(1, Math.floor(v.width / 256))
    for (let y = 0; y < v.height; y += step) {
      for (let x = 0; x < v.width; x += step) {
        const dep = v.depth[y * v.width + x]!
        if (!(dep > 0)) continue
        // Unproject (view space at linear depth), then to the world.
        const inv = v.projectionInverse
        const nx = ((x + 0.5) / v.width) * 2 - 1, ny = 1 - ((y + 0.5) / v.height) * 2
        tmp.set(nx, ny, -1)
        const ww = inv[3]! * tmp.x + inv[7]! * tmp.y + inv[11]! * tmp.z + inv[15]!
        const vx = (inv[0]! * tmp.x + inv[4]! * tmp.y + inv[8]! * tmp.z + inv[12]!) / ww
        const vy = (inv[1]! * tmp.x + inv[5]! * tmp.y + inv[9]! * tmp.z + inv[13]!) / ww
        const vz = (inv[2]! * tmp.x + inv[6]! * tmp.y + inv[10]! * tmp.z + inv[14]!) / ww
        const s = -dep / vz
        const px = vx * s, py = vy * s, pz = -dep
        const m = v.cameraMatrix
        const wx = m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!
        const wy = m[1]! * px + m[5]! * py + m[9]! * pz + m[13]!
        const wz = m[2]! * px + m[6]! * py + m[10]! * pz + m[14]!
        const i = Math.floor(((wx - bounds.min[0]!) / w) * cells), j = Math.floor(((wz - bounds.min[2]!) / d) * cells)
        if (i < 0 || j < 0 || i >= cells || j >= cells) continue
        if (wy < grid[j * cells + i]!) grid[j * cells + i] = wy
      }
    }
  }
  return (x, z) => {
    const i = Math.floor(((x - bounds.min[0]!) / w) * cells), j = Math.floor(((z - bounds.min[2]!) / d) * cells)
    if (i < 0 || j < 0 || i >= cells || j >= cells) return null
    const g = grid[j * cells + i]!
    return Number.isFinite(g) ? g : null
  }
}

/** A terrain as world-space triangles (at most `most` samples per side), for a splat's collider. */
export function terrainSoup(
  data: { n: number; cell: number; half: number; heightAt(x: number, z: number): number },
  matrixWorld: { elements: ArrayLike<number> },
  most = 384,
): { positions: Float32Array; indices: number[] } {
  const step = Math.max(1, Math.ceil(data.n / most))
  const n = Math.ceil(data.n / step)
  const positions = new Float32Array(n * n * 3)
  const m = matrixWorld.elements
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = Math.min(data.half, -data.half + i * step * data.cell), z = Math.min(data.half, -data.half + j * step * data.cell)
      const y = data.heightAt(x, z)
      const k = (j * n + i) * 3
      positions[k] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!
      positions[k + 1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!
      positions[k + 2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!
    }
  }
  const indices: number[] = []
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1
    indices.push(a, c, b, b, c, d)
  }
  return { positions, indices }
}
