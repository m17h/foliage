/**
 * Pictures of reusable objects (Assets tiles, the brush rail, pickers):
 * the object drawn by the viewport's own code (SceneSync: Shapes,
 * materials, models) in a small off-screen renderer, three-quarter view
 * from slightly above, one at a time. Cached per object version and size.
 */
import { AmbientLight, Box3, DirectionalLight, HemisphereLight, PerspectiveCamera, Scene, Sphere, Vector3, WebGLRenderer, type WebGLRenderTarget } from 'three'
import { configureRenderer, createEnvironment } from '@runtime/render/look'
import { createEmptyScene } from '@shared/scene'
import { projectFileUrl } from '@/lib/project-files'
import { editorModelAssets } from '@/lib/model-assets'
import { SceneSync } from '../viewport/engine/sceneSync'
import { ensureObjects } from './library'
import { isKitPath } from '@shared/objects/kit'
import { newCopyEntities } from './actions'

let renderer: WebGLRenderer | null = null
let envTarget: WebGLRenderTarget | null = null
let failed = false
const cache = new Map<string, string | null>()
const queue: { key: string; path: string; size: number; resolve: (url: string | null) => void }[] = []
const pending = new Map<string, Promise<string | null>>()
let running = false

export function cachedObjectThumb(path: string, version: number, size: number): string | null | undefined {
  return cache.get(`${path}|${version}|${size}`)
}

export function requestObjectThumb(path: string, version: number, size: number): Promise<string | null> {
  const key = `${path}|${version}|${size}`
  if (cache.has(key)) return Promise.resolve(cache.get(key)!)
  const existing = pending.get(key)
  if (existing) return existing
  const promise = new Promise<string | null>((resolve) => queue.push({ key, path, size, resolve }))
  pending.set(key, promise)
  void pump()
  return promise
}

async function pump(): Promise<void> {
  if (running) return
  running = true
  try {
    while (queue.length) {
      const job = queue.pop()!
      let url: string | null = null
      try {
        url = await render(job.path, job.size)
      } catch (error) {
        console.warn(`Could not draw ${job.path}:`, error)
      }
      cache.set(job.key, url)
      if (cache.size > 300) cache.delete(cache.keys().next().value!)
      pending.delete(job.key)
      job.resolve(url)
      await new Promise((r) => requestAnimationFrame(() => r(null)))
    }
  } finally {
    running = false
  }
}

function setup(): WebGLRenderer | null {
  if (renderer || failed) return renderer
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
    configureRenderer(renderer)
    renderer.setClearColor(0x000000, 0)
    renderer.shadowMap.enabled = false
    envTarget = createEnvironment(renderer)
    return renderer
  } catch {
    failed = true
    return null
  }
}

async function render(path: string, size: number): Promise<string | null> {
  const gl = setup()
  if (!gl) return null
  if (!isKitPath(path)) await ensureObjects([path])
  const entities = newCopyEntities(path, { position: [0, 0, 0] })
  if (!entities) return null
  let changes = 0
  const sync = new SceneSync({ url: (p) => projectFileUrl(p), models: editorModelAssets(), onMaterialChange: () => changes++, onModelChange: () => changes++ })
  try {
    sync.sync({ ...createEmptyScene('thumb'), entities })
    // Let materials and models arrive (quiet for a moment, or at most 2 s).
    const started = performance.now()
    let last = -1
    let quietSince = performance.now()
    while (performance.now() - started < 2000) {
      const loading = [...sync.views.values()].some((v) => v.model?.state === 'loading')
      if (changes !== last) {
        last = changes
        quietSince = performance.now()
      }
      if (!loading && performance.now() - quietSince > 160) break
      await new Promise((r) => setTimeout(r, 40))
    }
    const scene = new Scene()
    scene.environment = envTarget?.texture ?? null
    scene.environmentIntensity = 0.45
    scene.add(new HemisphereLight(0xdfe8ff, 0x4a4236, 1.1), new AmbientLight(0xffffff, 0.25))
    const sun = new DirectionalLight(0xfff1e0, 2.4)
    sun.position.set(3, 6, 4)
    scene.add(sun)
    scene.add(sync.root)
    sync.root.updateMatrixWorld(true)
    const box = new Box3()
    if (!sync.contentBounds(box) || box.isEmpty()) box.setFromCenterAndSize(new Vector3(), new Vector3(1, 1, 1))
    const sphere = box.getBoundingSphere(new Sphere())
    const camera = new PerspectiveCamera(30, 1, 0.01, 1000)
    const distance = Math.max(0.5, sphere.radius) / Math.sin((15 * Math.PI) / 180)
    const yaw = (35 * Math.PI) / 180
    const pitch = (22 * Math.PI) / 180
    camera.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(distance).add(sphere.center)
    camera.lookAt(sphere.center)
    camera.updateMatrixWorld()
    gl.setPixelRatio(1)
    gl.setSize(size, size, false)
    gl.clear()
    gl.render(scene, camera)
    const url = gl.domElement.toDataURL('image/png')
    scene.remove(sync.root)
    return url
  } finally {
    sync.dispose()
  }
}
