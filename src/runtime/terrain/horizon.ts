/**
 * Distant land: a low ring of ground around a terrain, from its edge out to
 * the horizon (8 km), so the world does not stop at a hard edge with haze
 * under it. At the edge it continues the terrain's own heights and colors;
 * farther out it settles into gentle rolling land at the terrain's low
 * level, colored like its first layer, and the fog takes it. One draw call,
 * a few thousand vertices; it casts no shadows and cannot be picked.
 * Under a terrain's sea it is simply under the water.
 */
import { Box3, BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial, Sphere, Vector3 } from 'three'
import { injectWorldFog } from '../render/world/fog'
import type { TerrainUniforms } from './material'

/** How far out the ring reaches (meters from the terrain's center). */
const OUTER = 8000
const ANGLES = 192
const RINGS = 18

const VERTEX_PARS = /* glsl */ `
uniform sampler2D tHeight;
uniform vec4 uTerrain;
uniform vec2 uHorizon;
varying vec3 vHorizonLocal;
varying float vHorizonOut;
float horizonHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float horizonNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(horizonHash(i), horizonHash(i + vec2(1.0, 0.0)), f.x), mix(horizonHash(i + vec2(0.0, 1.0)), horizonHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float horizonEdge(vec2 p) {
  vec2 c = clamp(p, -uTerrain.zz, uTerrain.zz);
  vec2 g = (c + uTerrain.z) / uTerrain.y;
  ivec2 ig = clamp(ivec2(floor(g + 0.5)), ivec2(0), ivec2(int(uTerrain.x) - 1));
  return texelFetch(tHeight, ig, 0).r;
}
// uHorizon: x the low level the land settles to, y how tall its rolling hills are.
float horizonHeight(vec2 p) {
  vec2 c = clamp(p, -uTerrain.zz, uTerrain.zz);
  float outside = length(p - c);
  float s = smoothstep(0.0, max(200.0, uTerrain.z * 1.5), outside);
  float hills = (horizonNoise(p / 420.0) * 0.65 + horizonNoise(p / 150.0 + 3.1) * 0.35) * uHorizon.y;
  return mix(horizonEdge(p), uHorizon.x + hills, s) - 0.4;
}
`

const FRAGMENT_PARS = /* glsl */ `
uniform sampler2D tSplat0;
uniform sampler2D tSplat1;
uniform highp sampler2DArray tLayers;
uniform vec3 uLayerTint[8];
uniform vec4 uTerrain;
varying vec3 vHorizonLocal;
varying float vHorizonOut;
float horizonFHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float horizonFNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(horizonFHash(i), horizonFHash(i + vec2(1.0, 0.0)), f.x), mix(horizonFHash(i + vec2(0.0, 1.0)), horizonFHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`

/** The layers' average colors (top mip), weighted by the paint at the nearest edge point; then the first layer farther out. */
const MAP = /* glsl */ `
{
  vec3 base = textureLod(tLayers, vec3(0.5, 0.5, 0.0), 12.0).rgb * uLayerTint[0];
  float s = smoothstep(0.0, max(200.0, uTerrain.z * 1.2), vHorizonOut);
  vec3 col = base;
  // Near the edge: the colors painted at the nearest edge point (farther out only the first layer).
  if (s < 0.999) {
    vec2 c = clamp(vHorizonLocal.xz, -uTerrain.zz, uTerrain.zz);
    vec2 uv = (c + uTerrain.z) / (2.0 * uTerrain.z);
    vec4 s0 = texture(tSplat0, uv);
    vec4 s1 = texture(tSplat1, uv);
    float w[8] = float[8](s0.r, s0.g, s0.b, s0.a, s1.r, s1.g, s1.b, s1.a);
    vec3 edge = vec3(0.0);
    float total = 0.0;
    for (int i = 0; i < 8; i++) {
      if (w[i] <= 0.003) continue;
      edge += textureLod(tLayers, vec3(0.5, 0.5, float(i)), 12.0).rgb * uLayerTint[i] * w[i];
      total += w[i];
    }
    col = mix(edge / max(total, 1e-4), base, s);
  }
  // Broad patches (woods, meadows) so the far land is not one flat color.
  float n = horizonFNoise(vHorizonLocal.xz / 260.0) * 0.6 + horizonFNoise(vHorizonLocal.xz / 70.0) * 0.4;
  col *= mix(0.78, 1.12, n);
  col = mix(col, col * vec3(0.7, 0.85, 0.7), smoothstep(0.55, 0.75, horizonFNoise(vHorizonLocal.xz / 180.0 + 7.0)) * s);
  diffuseColor.rgb *= col;
}
`

function ringGeometry(half: number): BufferGeometry {
  const positions: number[] = []
  for (let k = 0; k <= RINGS; k++) {
    const t = Math.pow(k / RINGS, 2.2)
    for (let a = 0; a < ANGLES; a++) {
      const th = (a / ANGLES) * Math.PI * 2
      const cx = Math.cos(th)
      const cz = Math.sin(th)
      const m = Math.max(Math.abs(cx), Math.abs(cz))
      const sx = (cx / m) * half
      const sz = (cz / m) * half
      positions.push(sx + (cx * OUTER - sx) * t, 0, sz + (cz * OUTER - sz) * t)
    }
  }
  const index: number[] = []
  for (let k = 0; k < RINGS; k++) {
    for (let a = 0; a < ANGLES; a++) {
      const i0 = k * ANGLES + a
      const i1 = k * ANGLES + ((a + 1) % ANGLES)
      const j0 = i0 + ANGLES
      const j1 = i1 + ANGLES
      index.push(i0, i1, j0, i1, j1, j0)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3))
  g.setIndex(index)
  return g
}

export class TerrainHorizon {
  readonly mesh: Mesh
  private half = -1
  private readonly settings = { value: [0, 4] as [number, number] }

  constructor(uniforms: TerrainUniforms) {
    const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 })
    material.name = 'Terrain horizon'
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        tHeight: uniforms.tHeight,
        uTerrain: uniforms.uTerrain,
        tSplat0: uniforms.tSplat0,
        tSplat1: uniforms.tSplat1,
        tLayers: uniforms.tLayers,
        uLayerTint: uniforms.uLayerTint,
        uHorizon: this.settings,
      })
      injectWorldFog(shader)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
        .replace(
          '#include <beginnormal_vertex>',
          /* glsl */ `
          vec2 hp = position.xz;
          float hh = horizonHeight(hp);
          float he = 6.0;
          vec3 objectNormal = normalize(vec3(horizonHeight(hp - vec2(he, 0.0)) - horizonHeight(hp + vec2(he, 0.0)), 2.0 * he, horizonHeight(hp - vec2(0.0, he)) - horizonHeight(hp + vec2(0.0, he))));
          vHorizonLocal = vec3(hp.x, hh, hp.y);
          vHorizonOut = length(hp - clamp(hp, -uTerrain.zz, uTerrain.zz));
          `,
        )
        .replace('#include <begin_vertex>', 'vec3 transformed = vec3(hp.x, hh, hp.y);')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
        .replace('#include <map_fragment>', MAP)
    }
    material.customProgramCacheKey = () => 'terrain-horizon-v1'
    this.mesh = new Mesh(new BufferGeometry(), material)
    this.mesh.name = 'Distant land'
    this.mesh.castShadow = false
    this.mesh.receiveShadow = true
    this.mesh.frustumCulled = false
    this.mesh.raycast = () => {}
  }

  /** The terrain's half size, its low level and its relief: the ring is rebuilt when the size changes. */
  set(half: number, low: number, relief: number): void {
    this.settings.value = [low, Math.max(2, Math.min(60, relief * 0.18))]
    if (half === this.half) return
    this.half = half
    this.mesh.geometry.dispose()
    this.mesh.geometry = ringGeometry(half)
    // Bounds (scene fitting, shadows) as the terrain's own: not the 8 km ring.
    this.mesh.geometry.boundingBox = new Box3(new Vector3(-half * 1.5, -1, -half * 1.5), new Vector3(half * 1.5, 1, half * 1.5))
    this.mesh.geometry.boundingSphere = new Sphere(new Vector3(), half * 1.5)
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    ;(this.mesh.material as MeshStandardMaterial).dispose()
  }
}
