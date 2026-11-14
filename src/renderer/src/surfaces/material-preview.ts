/**
 * Pictures of a material by itself, drawn by the engine off screen: on a
 * sphere, a cube and a patch of ground under the open scene's sun and
 * ambient light (the AI's `material_preview`), or as a lit sphere (Assets
 * tiles). One small renderer and material library of its own, so it never
 * disturbs the viewport; requests run one at a time.
 */
import {
  AmbientLight,
  BoxGeometry,
  Color,
  DirectionalLight,
  Euler,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from 'three'
import { configureRenderer, createEnvironment } from '@runtime/render/look'
import { MaterialLibrary } from '@runtime/render/materials/library'
import { findSunEntity } from '@shared/look/moods'
import type { LightComponent, SceneDoc } from '@shared/scene'
import { projectFileUrl } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { bridge } from '@/lib/bridge'

let renderer: WebGLRenderer | null = null
let library: MaterialLibrary | null = null
let failed = false
let queue: Promise<unknown> = Promise.resolve()
const problems: string[] = []

function setup(): { renderer: WebGLRenderer; library: MaterialLibrary } | null {
  if (failed) return null
  if (renderer && library) return { renderer, library }
  try {
    const canvas = document.createElement('canvas')
    renderer = new WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, alpha: false })
    configureRenderer(renderer)
    renderer.shadowMap.autoUpdate = true
    library = new MaterialLibrary({ url: projectFileUrl, onError: (m) => problems.push(m) })
    if (typeof window !== 'undefined' && window.bridge) bridge.on('project:fileChanged', (event) => library?.invalidate(event.path))
    return { renderer, library }
  } catch {
    failed = true
    return null
  }
}

/** A project file changed: previews made from it are drawn again next time. */
export function invalidateMaterialPreview(path: string): void {
  library?.invalidate(path)
}

interface Lighting {
  direction: Vector3
  color: Color
  intensity: number
  ambient: Color
  ambientIntensity: number
  background: Color
}

/** The open scene's sun and ambient light (a pleasant afternoon light without a scene). */
function sceneLighting(doc: SceneDoc | null): Lighting {
  const light: Lighting = { direction: new Vector3(-0.5, -0.8, -0.35).normalize(), color: new Color('#fff4e0'), intensity: 2.2, ambient: new Color('#b8c4d8'), ambientIntensity: 0.5, background: new Color('#2a2e36') }
  if (!doc || doc.mode !== '3d') return light
  light.ambient.set(doc.environment.ambientColor)
  light.ambientIntensity = Math.max(0.2, doc.environment.ambientIntensity)
  light.background.set(doc.environment.background)
  const sun = findSunEntity(doc)
  const component = sun?.components.light as LightComponent | undefined
  if (sun && component) {
    const r = sun.transform.rotation
    light.direction.set(0, 0, -1).applyEuler(new Euler((r[0] * Math.PI) / 180, (r[1] * Math.PI) / 180, (r[2] * Math.PI) / 180, 'XYZ')).normalize()
    if (light.direction.y > -0.15) light.direction.y = -0.15
    light.direction.normalize()
    light.color.set(component.color)
    light.intensity = Math.min(6, Math.max(0.8, component.intensity))
  }
  return light
}

async function waitReady(lib: MaterialLibrary, refs: string[], ms: number): Promise<void> {
  const start = performance.now()
  while (performance.now() - start < ms && refs.some((r) => !lib.isReady(r))) await new Promise((r) => setTimeout(r, 30))
  // Image textures finish decoding a moment later.
  await new Promise((r) => setTimeout(r, 60))
}

export interface MaterialPreviewResult {
  /** PNG data URL. */
  url: string
  problems: string[]
}

/**
 * Draws a material. `set`: a sphere, a cube and a patch of ground (meters to
 * scale, the tile size shows), `sphere`: one lit ball for thumbnails.
 */
export function renderMaterialPreview(ref: string, options: { view?: 'set' | 'sphere'; width?: number; height?: number } = {}): Promise<MaterialPreviewResult | null> {
  const run = async (): Promise<MaterialPreviewResult | null> => {
    const ctx = setup()
    if (!ctx) return null
    const { renderer: r, library: lib } = ctx
    problems.length = 0
    const view = options.view ?? 'set'
    const width = options.width ?? (view === 'set' ? 768 : 128)
    const height = options.height ?? (view === 'set' ? 432 : 128)
    r.setPixelRatio(1)
    r.setSize(width, height, false)
    const scene = new Scene()
    const lighting = sceneLighting(sceneStore.getState().doc)
    scene.background = view === 'sphere' ? new Color('#1d2026') : lighting.background
    const env = createEnvironment(r)
    scene.environment = env.texture
    scene.environmentIntensity = 0.32
    const sun = new DirectionalLight(lighting.color, lighting.intensity)
    sun.position.copy(lighting.direction).multiplyScalar(-12)
    sun.castShadow = view === 'set'
    sun.shadow.mapSize.set(1024, 1024)
    sun.shadow.camera.left = sun.shadow.camera.bottom = -5
    sun.shadow.camera.right = sun.shadow.camera.top = 5
    sun.shadow.bias = -0.0005
    sun.shadow.normalBias = 0.02
    scene.add(sun, new AmbientLight(lighting.ambient, lighting.ambientIntensity))
    const material = lib.get(ref)
    const geometries = [new SphereGeometry(0.6, 96, 48), new BoxGeometry(1.1, 1.1, 1.1), new PlaneGeometry(1, 1).rotateX(-Math.PI / 2)]
    const camera = new PerspectiveCamera(view === 'set' ? 38 : 30, width / height, 0.05, 100)
    if (view === 'set') {
      const ball = new Mesh(geometries[0], material)
      ball.position.set(-0.9, 0.6, 0.2)
      const cube = new Mesh(geometries[1], material)
      cube.position.set(0.85, 0.55, -0.25)
      cube.rotation.y = 0.55
      const ground = new Mesh(geometries[2], lib.get(ref, true))
      ground.scale.set(7, 1, 5)
      ground.position.set(0, 0, -0.5)
      for (const m of [ball, cube, ground]) {
        m.castShadow = true
        m.receiveShadow = true
        scene.add(m)
      }
      camera.position.set(0.35, 2.1, 4.1)
      camera.lookAt(0, 0.45, -0.2)
    } else {
      const ball = new Mesh(geometries[0], material)
      scene.add(ball)
      camera.position.set(0, 0.35, 2.75)
      camera.lookAt(0, 0, 0)
      sun.position.set(-4, 5, 6)
    }
    await waitReady(lib, [ref], 4000)
    r.render(scene, camera)
    const url = r.domElement.toDataURL('image/png')
    env.dispose()
    for (const g of geometries) g.dispose()
    return { url, problems: [...new Set(problems)] }
  }
  const next = queue.then(run, run)
  queue = next.catch(() => null)
  return next
}
