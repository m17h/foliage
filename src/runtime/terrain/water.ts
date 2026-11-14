/**
 * The terrain's water: a plane at the water level, colored by how deep the
 * water is above the ground there (read from the terrain's height texture),
 * so shallows near the shore are clear and turquoise, deep water dark, with
 * foam where it meets the land and small animated ripples.
 *
 * TODO(3D look): when the shared water material lands, use it here and keep
 * only the depth-from-terrain part.
 */
import { Color, DoubleSide, Mesh, MeshStandardMaterial, PlaneGeometry, Vector4, type DataTexture } from 'three'
import type { Water } from '@shared/terrain/format'

export interface WaterUniforms {
  tHeight: { value: DataTexture | null }
  uTerrain: { value: Vector4 }
  uWaterLevel: { value: number }
  uShallow: { value: Color }
  uDeep: { value: Color }
  uDepth: { value: number }
  uTime: { value: number }
}

const DECLS = /* glsl */ `
uniform sampler2D tHeight;
uniform vec4 uTerrain;
uniform float uWaterLevel;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform float uDepth;
uniform float uTime;
varying vec3 vWaterLocal;

float waterGround(vec2 local) {
  vec2 g = clamp((local + uTerrain.z) / uTerrain.y, vec2(0.0), vec2(uTerrain.x - 1.001));
  ivec2 i = ivec2(floor(g));
  vec2 f = fract(g);
  ivec2 m = ivec2(int(uTerrain.x) - 1);
  float a = texelFetch(tHeight, min(i, m), 0).r;
  float b = texelFetch(tHeight, min(i + ivec2(1, 0), m), 0).r;
  float c = texelFetch(tHeight, min(i + ivec2(0, 1), m), 0).r;
  float d = texelFetch(tHeight, min(i + ivec2(1, 1), m), 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float waterHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 15731.7); }
float waterNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(waterHash(i), waterHash(i + vec2(1, 0)), f.x), mix(waterHash(i + vec2(0, 1)), waterHash(i + vec2(1, 1)), f.x), f.y);
}
float waterWaves(vec2 p) {
  return waterNoise(p * 0.35 + vec2(uTime * 0.12, uTime * 0.07)) * 0.6 + waterNoise(p * 0.9 - vec2(uTime * 0.2, -uTime * 0.15)) * 0.4;
}
`

export function createWater(): { mesh: Mesh; uniforms: WaterUniforms; apply(water: Water, size: number): void } {
  const uniforms: WaterUniforms = {
    tHeight: { value: null },
    uTerrain: { value: new Vector4(2, 1, 0.5, 32) },
    uWaterLevel: { value: 0 },
    uShallow: { value: new Color('#2f7f8f') },
    uDeep: { value: new Color('#0d2f45') },
    uDepth: { value: 6 },
    uTime: { value: 0 },
  }
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, metalness: 0, transparent: true, side: DoubleSide })
  material.name = 'Terrain water'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWaterLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWaterLocal = position;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${DECLS}`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        float ground = waterGround(vWaterLocal.xz);
        float depth = uWaterLevel - ground;
        if (depth < -0.05) discard;
        float deep = smoothstep(0.0, uDepth, depth);
        vec3 water = mix(uShallow, uDeep, deep);
        float foamNoise = waterWaves(vWaterLocal.xz * 2.5);
        float foam = (1.0 - smoothstep(0.0, 0.45 + foamNoise * 0.35, depth)) * 0.85;
        diffuseColor.rgb = mix(water, vec3(0.92, 0.96, 0.97), foam);
        diffuseColor.a = clamp(mix(0.45, 0.94, smoothstep(0.0, 2.5, depth)) + foam * 0.5, 0.0, 1.0);
        `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        {
          float e = 0.6;
          vec2 p = vWaterLocal.xz;
          float h0 = waterWaves(p);
          float hx = waterWaves(p + vec2(e, 0.0));
          float hz = waterWaves(p + vec2(0.0, e));
          vec3 wn = normalize(vec3((h0 - hx) * 0.45, 1.0, (h0 - hz) * 0.45));
          normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
        }
        `,
      )
  }
  material.customProgramCacheKey = () => 'terrain-water-v1'
  const geometry = new PlaneGeometry(1, 1, 1, 1).rotateX(-Math.PI / 2)
  const mesh = new Mesh(geometry, material)
  mesh.name = 'Water'
  mesh.renderOrder = 1
  mesh.receiveShadow = true
  mesh.castShadow = false
  // Not pickable: clicks go to the ground under it.
  mesh.raycast = () => {}
  return {
    mesh,
    uniforms,
    apply(water: Water, size: number) {
      mesh.visible = water.enabled
      // Reaches well past the terrain so an island sits in a sea.
      const extent = size * 3
      const box = mesh.geometry.boundingBox ?? (mesh.geometry.computeBoundingBox(), mesh.geometry.boundingBox!)
      if (Math.abs(box.max.x - box.min.x - extent) > 1e-3) {
        mesh.geometry.dispose()
        mesh.geometry = new PlaneGeometry(extent, extent, 1, 1).rotateX(-Math.PI / 2)
      }
      mesh.position.y = water.level
      uniforms.uWaterLevel.value = water.level
      uniforms.uShallow.value.set(water.color)
      uniforms.uDeep.value.set(water.deepColor)
      uniforms.uDepth.value = water.depth
    },
  }
}
