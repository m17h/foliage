/**
 * Rendered thumbnails of splat files (Assets tiles and rows, the inspector's
 * file picker): one small off-screen renderer draws them with the engine's
 * own splat renderer, one at a time, newest request first, cached per
 * (file, version, size). The view is three-quarter front, slightly from
 * above, framed on the splat's robust bounds (stray floaters ignored), the
 * file stood upright from what it says about itself.
 */
import { Box3, PerspectiveCamera, Group, Scene, Vector3, WebGLRenderer } from 'three'
import { normalizeSplat } from '@shared/splat/component'
import { SplatSystem } from '@runtime/render/splats/system'
import { readProjectFile } from './editor-splats'
import { projectFileUrl } from '@/lib/project-files'
import { installSplatDecoder } from './decoder'

const CACHE_MAX = 200
const cache = new Map<string, ImageBitmap | null>()
const waiting = new Map<string, { resolve(b: ImageBitmap | null): void; promise: Promise<ImageBitmap | null>; path: string; size: number }>()
const order: string[] = []
let running = false

interface Stage {
  renderer: WebGLRenderer
  scene: Scene
  camera: PerspectiveCamera
  system: SplatSystem
}
let stage: Stage | null = null
let failed = false

const keyOf = (path: string, version: number | string, size: number) => `${path}|${version}|${size}`

export function cachedSplatThumb(path: string, version: number | string, size: number): ImageBitmap | null | undefined {
  return cache.get(keyOf(path, version, size))
}

export function requestSplatThumb(path: string, version: number | string, size: number): Promise<ImageBitmap | null> {
  const key = keyOf(path, version, size)
  if (cache.has(key)) return Promise.resolve(cache.get(key)!)
  let entry = waiting.get(key)
  if (!entry) {
    let resolve!: (b: ImageBitmap | null) => void
    const promise = new Promise<ImageBitmap | null>((r) => (resolve = r))
    entry = { resolve, promise, path, size }
    waiting.set(key, entry)
  }
  const at = order.indexOf(key)
  if (at >= 0) order.splice(at, 1)
  order.push(key)
  void pump()
  return entry.promise
}

export function cancelSplatThumb(path: string, version: number | string, size: number): void {
  const at = order.indexOf(keyOf(path, version, size))
  if (at >= 0) order.splice(at, 1)
}

function getStage(): Stage | null {
  if (stage || failed) return stage
  try {
    installSplatDecoder()
    const canvas = document.createElement('canvas')
    const renderer = new WebGLRenderer({ canvas, antialias: false, alpha: true, preserveDrawingBuffer: true })
    renderer.setClearColor(0x000000, 0)
    const scene = new Scene()
    const camera = new PerspectiveCamera(32, 1, 0.01, 5000)
    const system = new SplatSystem({ read: (path) => readProjectFile(projectFileUrl(path)) })
    scene.add(system.object)
    stage = { renderer, scene, camera, system }
  } catch {
    failed = true
  }
  return stage
}

async function pump(): Promise<void> {
  if (running) return
  running = true
  try {
    while (order.length) {
      const key = order.pop()!
      const entry = waiting.get(key)
      if (!entry) continue
      let bitmap: ImageBitmap | null = null
      try {
        bitmap = await render(entry.path, entry.size)
      } catch (error) {
        console.warn(`Splat thumbnail of "${entry.path}" failed:`, error)
      }
      waiting.delete(key)
      cache.set(key, bitmap)
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!)
      entry.resolve(bitmap)
      // Let a frame through between thumbnails.
      await new Promise((r) => setTimeout(r, 16))
    }
  } finally {
    running = false
  }
}

const _box = new Box3()
const _c = new Vector3()

async function render(path: string, size: number): Promise<ImageBitmap | null> {
  const s = getStage()
  if (!s) return null
  const draft = normalizeSplat({ file: path })!
  const entry = s.system.acquire(draft)
  try {
    for (let i = 0; i < 600 && entry.state !== 'ready' && entry.state !== 'error'; i++) await new Promise((r) => setTimeout(r, 50))
    if (entry.state !== 'ready' || !entry.data) return null
    // A picture needs all of it on the GPU now (the viewport sends big files a slice per frame).
    while (entry.pumpUpload()) {
      // queue every slice
    }
    const owner = new Group()
    s.scene.add(owner)
    const component = { ...draft, fix: { ...draft.fix, up: entry.data.up.up } }
    const instance = s.system.add(owner, component, 'thumbnail')
    try {
      instance.worldBounds(_box)
      _box.getCenter(_c)
      const radius = Math.max(0.05, _box.getSize(new Vector3()).length() / 2)
      const camera = s.camera
      const dist = radius / Math.sin((camera.fov * Math.PI) / 360) * 0.95
      const yaw = (35 * Math.PI) / 180, pitch = (20 * Math.PI) / 180
      camera.position.set(_c.x + Math.sin(yaw) * Math.cos(pitch) * dist, _c.y + Math.sin(pitch) * dist, _c.z + Math.cos(yaw) * Math.cos(pitch) * dist)
      camera.near = Math.max(0.01, dist - radius * 2)
      camera.far = dist + radius * 4
      camera.lookAt(_c)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      s.renderer.setSize(size, size, false)
      instance.appearAt = 0
      s.system.prepare(camera, { quality: 'high', toneRow: -1, exposure: 1, mood: [1, 1, 1], time: 10, viewportHeight: size }, { sync: true })
      s.renderer.clear()
      s.renderer.render(s.scene, camera)
      return await createImageBitmap(s.renderer.domElement)
    } finally {
      instance.dispose()
      owner.removeFromParent()
    }
  } finally {
    s.system.release(entry)
  }
}
