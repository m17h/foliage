/**
 * How scenes look: renderer configuration, environment lighting, materials,
 * lights and directional shadow fitting. Shared by the editor viewport and the
 * game runtime so a scene looks the same in both. Change it here only.
 */
import {
  AmbientLight,
  DirectionalLight,
  DoubleSide,
  MathUtils,
  NeutralToneMapping,
  Object3D,
  PCFShadowMap,
  PMREMGenerator,
  PointLight,
  SRGBColorSpace,
  SpotLight,
  Vector3,
  type Light,
  type Mesh,
  type MeshStandardMaterial,
  type Sphere,
  type WebGLRenderTarget,
  type WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import type { LightComponent, LightKind, MeshComponent } from '@shared/scene'
import { makeTransparentSort } from './sprites/stand-sort'
import { ProgramGate } from './warmup'
// World fog replaces three's fog chunks before any material compiles (no effect without scene fog).
import './world/fog'
import './light-chunks'

/** Strength of the neutral studio environment used for PBR reflections. */
export const ENVIRONMENT_INTENSITY = 0.32
/** Maximum device pixel ratio used for rendering. */
export const MAX_PIXEL_RATIO = 2

/** Color space, tone mapping, shadow settings and the draw order of see-through things (sprites). Does not touch `shadowMap.autoUpdate`. */
export function configureRenderer(renderer: WebGLRenderer): void {
  renderer.outputColorSpace = SRGBColorSpace
  renderer.toneMapping = NeutralToneMapping
  renderer.toneMappingExposure = 1
  renderer.shadowMap.enabled = true
  // PCFShadowMap is the soft (Vogel disk) filter in current three; `radius` controls softness.
  renderer.shadowMap.type = PCFShadowMap
  // Back to front by depth, then `renderOrder` (a sprite's `order`): see spriteDepthSort.
  // Scenes sorted by where things stand (`sort2d: "feet"`) sort by stand lines first: see stand-sort.ts.
  renderer.setTransparentSort(makeTransparentSort(renderer) as unknown as Parameters<WebGLRenderer['setTransparentSort']>[0])
}

/** Neutral studio-like environment map. The caller owns (and disposes) the target. */
export function createEnvironment(renderer: WebGLRenderer): WebGLRenderTarget {
  const pmrem = new PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const target = pmrem.fromScene(room, 0.04)
  room.dispose()
  pmrem.dispose()
  return target
}

/** `createEnvironment` with its shaders made in the background first (render/warmup.ts). */
export async function prepareEnvironment(renderer: WebGLRenderer, timeoutMs = 30_000): Promise<WebGLRenderTarget> {
  const pmrem = new PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const gate = ProgramGate.of(renderer)
  gate.dryRun(() => pmrem.fromScene(room, 0.04).dispose())
  await gate.whenReady(timeoutMs, undefined, { quiet: false })
  const target = pmrem.fromScene(room, 0.04)
  room.dispose()
  pmrem.dispose()
  return target
}

// --- meshes -------------------------------------------------------------------

/**
 * Applies a `mesh` component's material and shadow flags. A material owned
 * by a MaterialLibrary (the component names `material`) is shared and keeps
 * its own values: only the shadow flags apply.
 */
export function applyMeshComponent(mesh: Mesh, material: MeshStandardMaterial, component: MeshComponent): void {
  mesh.castShadow = component.castShadow
  mesh.receiveShadow = component.receiveShadow
  if (material.userData.sharedMaterial) return
  material.color.set(component.color)
  material.metalness = component.metalness
  material.roughness = component.roughness
  // Single-sided quads still need both sides in the shadow pass to cast shadows.
  material.shadowSide = component.shape === 'plane' ? DoubleSide : null
  mesh.castShadow = component.castShadow
  mesh.receiveShadow = component.receiveShadow
}

// --- lights -------------------------------------------------------------------

export interface LightObjects {
  light: Light
  /** Directional and spot lights aim at this child of the entity (local -Z). */
  target: Object3D | null
}

/**
 * Creates the three.js light for a light kind. Add both objects to the
 * entity's object; the light sits at the entity origin and shines along the
 * entity's local -Z axis.
 */
export function createLight(kind: LightKind): LightObjects {
  let light: Light
  switch (kind) {
    case 'directional': {
      const dir = new DirectionalLight()
      dir.shadow.mapSize.set(2048, 2048)
      dir.shadow.radius = 3
      light = dir
      break
    }
    case 'spot': {
      const spot = new SpotLight()
      spot.penumbra = 0.2
      spot.decay = 2
      spot.shadow.mapSize.set(1024, 1024)
      spot.shadow.radius = 2
      spot.shadow.bias = -0.0004
      spot.shadow.normalBias = 0.02
      light = spot
      break
    }
    case 'point': {
      const point = new PointLight()
      point.decay = 2
      point.shadow.mapSize.set(1024, 1024)
      point.shadow.radius = 2
      point.shadow.bias = -0.0005
      point.shadow.normalBias = 0.02
      light = point
      break
    }
    case 'ambient':
      light = new AmbientLight()
      break
  }
  // three places directional/spot lights at (0, 1, 0) by default; the entity transform is the light's.
  light.position.set(0, 0, 0)
  defineLightShadows(light)
  let target: Object3D | null = null
  if (light instanceof DirectionalLight || light instanceof SpotLight) {
    target = new Object3D()
    target.position.set(0, 0, -1)
    light.target = target
  }
  return { light, target }
}

/** Applies a `light` component to a light created by `createLight` for the same kind. */
export function applyLightComponent(light: Light, component: LightComponent): void {
  light.color.set(component.color)
  light.intensity = component.intensity
  if (light instanceof PointLight) {
    light.distance = component.range
  } else if (light instanceof SpotLight) {
    light.distance = component.range
    // The document stores the full cone angle; three uses the half angle.
    light.angle = MathUtils.degToRad(Math.min(179, Math.max(1, component.angle)) / 2)
  }
  light.castShadow = component.kind !== 'ambient' && component.castShadow
  // How the light falls in 2D scenes with layers (layers2d compositor).
  light.userData.light2d = { softness: component.softness, flicker: component.flicker, shadows: component.shadows }
}

/**
 * Game code's `entity.light.shadows` (2D): whether the light casts shadows
 * from things that block light (when the scene's shadows are on). Reads and
 * writes what the 2D renderer reads (`userData.light2d.shadows`).
 */
function defineLightShadows(light: Light): void {
  Object.defineProperty(light, 'shadows', {
    configurable: true,
    enumerable: false,
    get(this: Light): boolean {
      return (this.userData.light2d as { shadows?: boolean } | undefined)?.shadows !== false
    },
    set(this: Light, value: boolean) {
      const extra = (this.userData.light2d ??= {}) as { shadows?: boolean }
      extra.shadows = value !== false
    },
  })
}

// --- directional shadows ---------------------------------------------------------

const _c = new Vector3()
const _s = new Vector3()

/**
 * Fits a directional light's orthographic shadow camera around `casters`,
 * extending its depth range to cover `scene` (everything that receives).
 * With `stable`, the frustum size is quantized and its center snapped to
 * shadow-map texels so shadows do not shimmer while things move.
 */
export function fitDirectionalShadow(light: DirectionalLight, casters: Sphere, scene: Sphere, stable = false): void {
  const shadow = light.shadow
  const camera = shadow.camera
  shadow.updateMatrices(light)
  camera.updateMatrixWorld()
  const inv = camera.matrixWorldInverse
  const c = _c.copy(casters.center).applyMatrix4(inv)
  let half = Math.min(150, Math.max(3, casters.radius * 1.05 + 0.25))
  if (stable) {
    // Grow in 10% steps so small changes in the bounds do not resize the map.
    half = Math.min(150, 3 * Math.pow(1.1, Math.ceil(Math.log(half / 3) / Math.log(1.1))))
    const texel = (half * 2) / shadow.mapSize.x
    c.x = Math.round(c.x / texel) * texel
    c.y = Math.round(c.y / texel) * texel
  }
  camera.left = c.x - half
  camera.right = c.x + half
  camera.bottom = c.y - half
  camera.top = c.y + half
  camera.near = -c.z - casters.radius - 1
  const s = _s.copy(scene.center).applyMatrix4(inv)
  camera.far = Math.max(-s.z + scene.radius + 1, -c.z + casters.radius + 1)
  camera.updateProjectionMatrix()

  const texel = (half * 2) / shadow.mapSize.x
  shadow.normalBias = texel * (shadow.radius + 1.5)
  shadow.bias = -0.00015
}
