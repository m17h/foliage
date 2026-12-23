/**
 * The terrain's water: a surface at the water level, colored by how deep the
 * water is above the ground there (read from the terrain's height texture).
 *
 *   - depth: clear and see-through in the shallows (the bed shows), turquoise,
 *     then the deep color; the sky's reflection takes over at grazing angles
 *     (Fresnel through the standard material and the sky's environment)
 *   - the shore: a soft edge where water meets land, and bands of foam that
 *     run in toward it and break up
 *   - waves: two layers of ripples drifting with the scene's wind (stronger,
 *     faster and choppier when it blows), small facets that catch the sun
 *   - rivers flow: in channels narrower than about 40 m the ripples move
 *     along the channel (the same way along the whole river)
 *   - rain rings when it rains (surfaces/wetness carries the rain amount)
 *   - under water: a deep tint over the view (`underwater`)
 *
 * The surface is a large square that follows the camera (a sea reaches the
 * horizon instead of ending), so an island sits in an ocean.
 */
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  NormalBlending,
  PlaneGeometry,
  ShaderMaterial,
  Sphere,
  Vector3,
  Vector4,
  type DataTexture,
} from 'three'
import type { Water } from '@shared/terrain/format'
import { latticeHashGlsl } from '../render/lattice-hash'
import { injectWorldFog } from '../render/world/fog'
import { sceneWindUniform } from '../effects/wind'
import { sharedSurfaceUniforms } from '../render/surfaces/features'
import { waterDetailUniform } from './quality'

export interface WaterUniforms {
  tHeight: { value: DataTexture | null }
  /** The terrain's paint and layers (the bed seen through the water): its own uniform objects, set by the terrain view. */
  bed: Record<string, { value: unknown }>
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
uniform vec3 uSceneWind;
uniform vec4 uSurfWeather;
uniform float uWaterDetail;
uniform sampler2D tSplat0;
uniform sampler2D tSplat1;
uniform highp sampler2DArray tLayers;
uniform float uLayerTiling[8];
uniform vec3 uLayerTint[8];
varying vec3 vWaterLocal;
float waterFoamHere = 0.0;
float waterDepthHere = 0.0;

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
${latticeHashGlsl('waterHash', 41.3, 289.1, 15731.7)}
float waterNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(waterHash(i), waterHash(i + vec2(1, 0)), f.x), mix(waterHash(i + vec2(0, 1)), waterHash(i + vec2(1, 1)), f.x), f.y);
}
// Wind: the weather's (stronger, faster) or a light breeze.
vec2 waterWindDir() { return uSceneWind.z > 0.0 ? uSceneWind.xy : normalize(vec2(0.8, 0.45)); }
float waterWindK() { return 0.35 + uSceneWind.z * 1.4; }
// The flow along a channel: across it the ground rises on both sides.
vec2 waterFlow(vec2 p, float depth) {
  // Deep open water is no river (and costs nothing here); Low quality has no flow.
  if (depth > max(6.0, uDepth * 1.5) || uWaterDetail < 0.5) return vec2(0.0);
  float e = 6.0;
  vec2 g = vec2(waterGround(p + vec2(e, 0.0)) - waterGround(p - vec2(e, 0.0)), waterGround(p + vec2(0.0, e)) - waterGround(p - vec2(0.0, e)));
  float gl = length(g);
  if (gl < 0.02) return vec2(0.0);
  vec2 n = g / gl;
  // Land on both sides within 20 m: a river.
  float l1 = waterGround(p + n * 20.0) - uWaterLevel;
  float l2 = waterGround(p - n * 20.0) - uWaterLevel;
  float channel = smoothstep(-0.5, 0.5, min(l1, l2) + 0.6);
  vec2 along = vec2(-n.y, n.x);
  // The same way along the whole river (toward +Z, or +X for rivers across).
  along *= abs(along.y) > 0.2 ? sign(along.y) : sign(along.x + 1e-4);
  return along * channel * 1.2;
}
// Height of the ripples at p (two layers drifting with the wind, plus the river's flow).
float waterRipples(vec2 p, vec2 flow, float phase) {
  vec2 w = waterWindDir();
  float k = waterWindK();
  vec2 drift = w * uTime * (0.25 + 0.6 * k) + flow * phase;
  float a = waterNoise(p * 0.35 + drift * 0.35) * 0.6 + waterNoise(p * 0.9 - vec2(drift.y, -drift.x) * 0.4 + drift * 0.5) * 0.4;
  if (uWaterDetail < 0.5) return a * k;
  float b = waterNoise(p * 2.7 + drift * 1.3 + 7.1) * 0.5 + waterNoise(p * 6.1 - drift * 1.7 + 3.3) * 0.5;
  return a * k + b * (0.25 + 0.35 * k);
}
float waterHeightAt(vec2 p, vec2 flow) {
  if (dot(flow, flow) < 1e-6) return waterRipples(p, flow, 0.0);
  // Flowing: two phases half a cycle apart, faded so the stretch never shows.
  float t = uTime * 0.45;
  float f0 = fract(t);
  float f1 = fract(t + 0.5);
  float w0 = 1.0 - abs(f0 * 2.0 - 1.0);
  return waterRipples(p, flow, f0 * 2.2) * w0 + waterRipples(p + 13.7, flow, f1 * 2.2) * (1.0 - w0);
}
// The terrain's own ground at a point (its painted layers), for the bed seen through the water.
vec3 waterBed(vec2 q) {
  vec2 uv = (q + uTerrain.z) / (2.0 * uTerrain.z);
  vec4 s0 = texture(tSplat0, uv);
  vec4 s1 = texture(tSplat1, uv);
  float w[8] = float[8](s0.r, s0.g, s0.b, s0.a, s1.r, s1.g, s1.b, s1.a);
  vec3 c = vec3(0.0);
  float t = 0.0;
  for (int i = 0; i < 8; i++) {
    if (w[i] < 0.02) continue;
    c += texture(tLayers, vec3(q / uLayerTiling[i], float(i))).rgb * uLayerTint[i] * w[i];
    t += w[i];
  }
  return c / max(t, 1e-4);
}
vec2 waterRain(vec2 p, float time) {
  vec2 acc = vec2(0.0);
  for (int g = 0; g < 2; g++) {
    vec2 q = p * (g == 0 ? 2.2 : 3.4) + float(g) * 17.3;
    vec2 cell = floor(q);
    vec2 f = fract(q);
    float h = waterHash(cell);
    float t = fract(time * 0.9 + h);
    vec2 c = vec2(waterHash(cell + 3.0), waterHash(cell + 9.0)) * 0.5 + 0.25;
    vec2 d = f - c;
    float r = length(d);
    float ring = r - t * 0.3;
    float wave = sin(ring * 70.0) * smoothstep(0.05, 0.0, abs(ring)) * (1.0 - t) * (1.0 - t);
    acc += (r > 1e-4 ? d / r : vec2(0.0)) * wave;
  }
  return acc * 0.5;
}
`

const MAP = /* glsl */ `
  float ground = waterGround(vWaterLocal.xz);
  float depth = uWaterLevel - ground;
  waterDepthHere = depth;
  // Soft edge: the water thins to nothing where it meets the land (no hard line).
  if (depth < -0.02) discard;
  float deep = smoothstep(0.0, uDepth, depth);
  vec3 water = mix(uShallow, uDeep, pow(deep, 0.7));
  // Foam: bands that run in toward the shore and break up, and a thin line at the edge.
  float n1 = waterNoise(vWaterLocal.xz * 1.3 + uTime * 0.15);
  float n2 = waterNoise(vWaterLocal.xz * 4.1 - uTime * 0.3);
  float band = sin(depth * 9.0 + uTime * 1.6 + n1 * 3.0) * 0.5 + 0.5;
  float shoreZone = 1.0 - smoothstep(0.05, 0.9 + n1 * 0.5, depth);
  float foam = smoothstep(0.55, 0.85, band * (0.6 + n2 * 0.6)) * shoreZone;
  foam = max(foam, (1.0 - smoothstep(0.0, 0.12 + n2 * 0.12, depth)) * 0.9);
  foam *= min(1.0, 0.75 + 0.25 * waterWindK());
  waterFoamHere = foam;
  if (uWaterDetail > 0.5 && depth < uDepth * 1.5) {
    // Medium and high: the bed is drawn here, seen along the refracted view ray (the water looks shallower
    // than it is and the bed wavers with the ripples), lit by moving caustics, tinted and hidden by depth.
    vec3 vdir = normalize(-vViewPosition) * mat3(viewMatrix);
    vec3 rd = refract(vdir, vec3(0.0, 1.0, 0.0), 1.0 / 1.333);
    vec2 wob = (vec2(waterNoise(vWaterLocal.xz * 1.7 + uTime * 0.6), waterNoise(vWaterLocal.xz * 1.7 + 5.3 - uTime * 0.5)) - 0.5) * 0.35 * min(depth, 1.5);
    vec2 bedP = vWaterLocal.xz + rd.xz * depth / max(0.25, -rd.y) + wob;
    vec3 bed = waterBed(bedP);
    float caustic = waterNoise(bedP * 2.3 + uTime * 0.6) * waterNoise(bedP * 3.1 - uTime * 0.5 + 4.1);
    bed *= 1.0 + smoothstep(0.22, 0.55, caustic) * (1.0 - smoothstep(0.15, 2.5, depth)) * 0.6;
    vec3 seen = bed * mix(vec3(1.0), uShallow * 2.2, smoothstep(0.0, 1.2, depth));
    vec3 through = mix(seen, water, 1.0 - exp(-depth * 2.6 / uDepth));
    diffuseColor.rgb = mix(through, vec3(0.9, 0.94, 0.95), foam);
    // Ankle-deep water stays partly see-through (feet, stones); deeper it is drawn whole.
    diffuseColor.a = clamp(mix(0.4, 0.97, smoothstep(0.0, 0.5, depth)) + foam * 0.5, 0.0, 1.0) * smoothstep(-0.02, 0.06, depth);
  } else {
    diffuseColor.rgb = mix(water, vec3(0.9, 0.94, 0.95), foam);
    // See-through in the shallows: the bed shows, slowly hidden by depth; the edge fades in over a few cm.
    float clear = mix(0.32, 0.94, smoothstep(0.0, max(0.8, uDepth * 0.45), depth));
    diffuseColor.a = clamp(clear + foam * 0.6, 0.0, 1.0) * smoothstep(-0.02, 0.06, depth);
  }
`

const NORMAL = /* glsl */ `
  {
    vec2 p = vWaterLocal.xz;
    vec2 flow = waterFlow(p, waterDepthHere);
    float e = uWaterDetail < 0.5 ? 0.6 : 0.25;
    float h0 = waterHeightAt(p, flow);
    float hx = waterHeightAt(p + vec2(e, 0.0), flow);
    float hz = waterHeightAt(p + vec2(0.0, e), flow);
    // Ripples calm with distance (no shimmer far away), the sky's reflection takes over.
    float amp = 0.08 * (1.0 - smoothstep(30.0, 220.0, length(vViewPosition)) * 0.7);
    vec3 wn = normalize(vec3((h0 - hx) / e * amp, 1.0, (h0 - hz) / e * amp));
    // Rain: rings on the water.
    if (uSurfWeather.z > 0.0) {
      vec2 rp = waterRain(p, uTime) * uSurfWeather.z * 1.8 * (1.0 - smoothstep(18.0, 70.0, length(vViewPosition)));
      wn = normalize(wn + vec3(rp.x, 0.0, rp.y));
    }
    // Foam is flat.
    wn = normalize(mix(wn, vec3(0.0, 1.0, 0.0), waterFoamHere * 0.6));
    if (!gl_FrontFacing) wn.y = -wn.y;
    normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
  }
`

/** Foam is rough and dull; open water smooth (sharp sun glints), a little rougher when the wind blows. */
const ROUGHNESS = /* glsl */ `
  float roughnessFactor = mix(0.035 + 0.04 * uSceneWind.z, 0.85, waterFoamHere);
`

const UNDERWATER_VERTEX = /* glsl */ `
  void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`
const UNDERWATER_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAmount;
  void main() { gl_FragColor = vec4(uColor, uAmount); }
`

export interface TerrainWater {
  mesh: Mesh
  /** A tint over the whole view while the camera is under the water. */
  underwater: Mesh
  uniforms: WaterUniforms
  apply(water: Water, size: number): void
  /** Keeps the surface under the camera (terrain-local) and tints the view under water. */
  follow(camera: Vector3): void
}

/** Side of the water square (meters): far past where the fog hides it. */
const EXTENT = 24000

export function createWater(): TerrainWater {
  const uniforms: WaterUniforms = {
    tHeight: { value: null },
    bed: {},
    uTerrain: { value: new Vector4(2, 1, 0.5, 32) },
    uWaterLevel: { value: 0 },
    uShallow: { value: new Color('#2f7f8f') },
    uDeep: { value: new Color('#0d2f45') },
    uDepth: { value: 6 },
    uTime: { value: 0 },
  }
  // Where the surface sits under the camera (terrain-local x, z): ripples stay put in terrain space.
  const shift = { value: new Vector3() }
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, transparent: true, side: DoubleSide })
  material.name = 'Terrain water'
  material.onBeforeCompile = (shader) => {
    const { bed, ...own } = uniforms
    Object.assign(shader.uniforms, own, bed, { uSceneWind: sceneWindUniform, uSurfWeather: sharedSurfaceUniforms.uSurfWeather, uWaterShift: shift, uWaterDetail: waterDetailUniform })
    injectWorldFog(shader)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uWaterShift;\nvarying vec3 vWaterLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWaterLocal = position + uWaterShift;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${DECLS}`)
      .replace('#include <map_fragment>', MAP)
      .replace('#include <roughnessmap_fragment>', ROUGHNESS)
      .replace('#include <normal_fragment_maps>', NORMAL)
  }
  material.customProgramCacheKey = () => 'terrain-water-v3'
  const geometry = new PlaneGeometry(EXTENT, EXTENT, 1, 1).rotateX(-Math.PI / 2)
  const mesh = new Mesh(geometry, material)
  mesh.name = 'Water'
  mesh.renderOrder = 1
  mesh.receiveShadow = true
  mesh.castShadow = false
  mesh.frustumCulled = false
  // Not pickable: clicks go to the ground under it.
  mesh.raycast = () => {}

  const veilMaterial = new ShaderMaterial({
    vertexShader: UNDERWATER_VERTEX,
    fragmentShader: UNDERWATER_FRAGMENT,
    uniforms: { uColor: { value: new Color() }, uAmount: { value: 0 } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: NormalBlending,
    fog: false,
    toneMapped: false,
  })
  const veilGeometry = new BufferGeometry()
  veilGeometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
  const underwater = new Mesh(veilGeometry, veilMaterial)
  underwater.name = 'Under water'
  underwater.frustumCulled = false
  underwater.renderOrder = 1e7 + 10
  underwater.visible = false
  underwater.raycast = () => {}

  let enabled = false
  let level = 0
  return {
    mesh,
    underwater,
    uniforms,
    apply(water: Water, size: number) {
      // Bounds (scene fitting, shadows) as before: the terrain and around it, not the whole sea.
      geometry.boundingBox = new Box3(new Vector3(-size * 1.5, -0.1, -size * 1.5), new Vector3(size * 1.5, 0.1, size * 1.5))
      geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new Sphere())
      enabled = water.enabled
      mesh.visible = water.enabled
      level = water.level
      mesh.position.y = water.level
      uniforms.uWaterLevel.value = water.level
      uniforms.uShallow.value.set(water.color)
      uniforms.uDeep.value.set(water.deepColor)
      uniforms.uDepth.value = water.depth
      ;(veilMaterial.uniforms.uColor!.value as Color).set(water.deepColor).lerp(new Color(water.color), 0.35)
    },
    follow(camera: Vector3) {
      // Whole 64 m steps under the camera.
      mesh.position.x = Math.round(camera.x / 64) * 64
      mesh.position.z = Math.round(camera.z / 64) * 64
      shift.value.set(mesh.position.x, 0, mesh.position.z)
      const below = enabled && camera.y < level - 0.05
      underwater.visible = below
      veilMaterial.uniforms.uAmount!.value = below ? Math.min(0.9, 0.72 + (level - camera.y) * 0.03) : 0
    },
  }
}
