/**
 * The terrain's look: three.js's standard (PBR) material, lit and shadowed
 * like everything else, with its vertex stage reading heights from a
 * texture (one grid mesh drawn per LOD chunk, see lod.ts) and its surface
 * blending up to eight painted layers:
 *
 *   - height blending: where two layers meet, the one whose texture is
 *     higher there wins (rock shows through grass at its cracks first)
 *   - no visible tiling: each layer is sampled at two scales and rotations,
 *     mixed more with distance, plus large, slow color variation
 *   - steep ground samples from the side (no stretched cliffs)
 *   - bump detail from the layers' heights, fading with distance
 *   - the brush cursor drawn right on the ground (ring + falloff)
 *
 * Shadows use depth materials with the same vertex stage.
 */
import {
  Color,
  MeshDepthMaterial,
  MeshDistanceMaterial,
  MeshStandardMaterial,
  RGBADepthPacking,
  Vector2,
  Vector3,
  Vector4,
  type DataArrayTexture,
  type DataTexture,
  type WebGLProgramParametersWithUniforms,
} from 'three'
import { MAX_LAYERS } from '@shared/terrain/format'
import { GRID } from './lod'

export const MAX_LOD_LEVELS = 16

export interface TerrainUniforms {
  tHeight: { value: DataTexture | null }
  tNormalMap: { value: DataTexture | null }
  tSplat0: { value: DataTexture | null }
  tSplat1: { value: DataTexture | null }
  tLayers: { value: DataArrayTexture | null }
  /** n (samples per side), cell (m), half size (m), GRID. */
  uTerrain: { value: Vector4 }
  /** Camera position in terrain-local space (LOD morphing; the same in every pass). */
  uLodCamera: { value: Vector3 }
  uMorph: { value: Vector2[] }
  uLayerTiling: { value: number[] }
  uLayerRough: { value: number[] }
  uLayerBump: { value: number[] }
  uLayerTint: { value: Color[] }
  /** Brush cursor: x, z (local), radius (0 hides it), falloff. */
  uBrush: { value: Vector4 }
  /** Brush color (rgb) and strength (a). */
  uBrushColor: { value: Vector4 }
  /** Second brush point (ramp): x, z, on (1/0). */
  uBrushB: { value: Vector3 }
}

export function createTerrainUniforms(): TerrainUniforms {
  return {
    tHeight: { value: null },
    tNormalMap: { value: null },
    tSplat0: { value: null },
    tSplat1: { value: null },
    tLayers: { value: null },
    uTerrain: { value: new Vector4(2, 1, 0.5, GRID) },
    uLodCamera: { value: new Vector3() },
    uMorph: { value: Array.from({ length: MAX_LOD_LEVELS }, () => new Vector2(1e9, 1e-9)) },
    uLayerTiling: { value: new Array(MAX_LAYERS).fill(4) },
    uLayerRough: { value: new Array(MAX_LAYERS).fill(0.9) },
    uLayerBump: { value: new Array(MAX_LAYERS).fill(1) },
    uLayerTint: { value: Array.from({ length: MAX_LAYERS }, () => new Color(1, 1, 1)) },
    uBrush: { value: new Vector4(0, 0, 0, 0.5) },
    uBrushColor: { value: new Vector4(1, 1, 1, 1) },
    uBrushB: { value: new Vector3(0, 0, 0) },
  }
}

/** Declarations shared by the vertex stage of every terrain material. */
const VERTEX_DECLS = /* glsl */ `
attribute vec4 chunk;
uniform sampler2D tHeight;
uniform vec4 uTerrain;
uniform vec3 uLodCamera;
uniform vec2 uMorph[${MAX_LOD_LEVELS}];
varying vec2 vTerrainUv;
varying vec3 vTerrainLocal;

float terrainHeightAt(vec2 local) {
  vec2 g = (local + uTerrain.z) / uTerrain.y;
  ivec2 ig = clamp(ivec2(floor(g + 0.5)), ivec2(0), ivec2(int(uTerrain.x) - 1));
  return texelFetch(tHeight, ig, 0).r;
}

vec3 terrainPosition() {
  // position.xz in [0, 1] across the chunk; position.y = -1 on the skirt ring.
  vec2 gridPos = position.xz * uTerrain.w;
  vec2 local = chunk.xy + position.xz * chunk.z;
  float h0 = terrainHeightAt(local);
  int level = int(chunk.w + 0.5);
  vec2 morph = uMorph[level];
  float dist = distance(uLodCamera, vec3(local.x, h0, local.y));
  float k = clamp((dist - morph.x) * morph.y, 0.0, 1.0);
  local -= fract(gridPos * 0.5) * 2.0 * (chunk.z / uTerrain.w) * k;
  local = clamp(local, -uTerrain.zz, uTerrain.zz);
  float h = terrainHeightAt(local);
  // Skirts hang below the chunk's border to hide any hairline gap.
  h += min(position.y, 0.0) * max(0.5, chunk.z / uTerrain.w);
  vTerrainUv = (local + uTerrain.z) / (2.0 * uTerrain.z);
  vTerrainLocal = vec3(local.x, h, local.y);
  return vec3(local.x, h, local.y);
}

vec3 terrainNormalAt(vec2 local) {
  float e = uTerrain.y;
  float hx = terrainHeightAt(local + vec2(e, 0.0)) - terrainHeightAt(local - vec2(e, 0.0));
  float hz = terrainHeightAt(local + vec2(0.0, e)) - terrainHeightAt(local - vec2(0.0, e));
  return normalize(vec3(-hx, 2.0 * e, -hz));
}
`

const FRAGMENT_DECLS = /* glsl */ `
uniform sampler2D tNormalMap;
uniform sampler2D tSplat0;
uniform sampler2D tSplat1;
uniform highp sampler2DArray tLayers;
uniform vec4 uTerrain;
uniform float uLayerTiling[${MAX_LAYERS}];
uniform float uLayerRough[${MAX_LAYERS}];
uniform float uLayerBump[${MAX_LAYERS}];
uniform vec3 uLayerTint[${MAX_LAYERS}];
uniform vec4 uBrush;
uniform vec4 uBrushColor;
uniform vec3 uBrushB;
varying vec2 vTerrainUv;
varying vec3 vTerrainLocal;

float terrainHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float terrainValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = terrainHash(i);
  float b = terrainHash(i + vec2(1.0, 0.0));
  float c = terrainHash(i + vec2(0.0, 1.0));
  float d = terrainHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

vec4 terrainSampleLayer(int i, vec3 p, vec3 n, float dist) {
  float tile = uLayerTiling[i];
  float layer = float(i);
  vec2 uv = p.xz / tile;
  vec4 a = texture(tLayers, vec3(uv, layer));
  // A second, larger and rotated sample hides the repeat; it takes over with distance.
  vec2 uv2 = mat2(0.8, -0.6, 0.6, 0.8) * p.xz / (tile * 3.7) + 0.37;
  vec4 b = texture(tLayers, vec3(uv2, layer));
  float far = smoothstep(tile * 3.0, tile * 20.0, dist);
  vec4 c = mix(a, b, 0.2 + 0.6 * far);
  // Steep ground: project from the side instead of stretching from above.
  float steep = smoothstep(0.45, 0.75, 1.0 - n.y);
  if (steep > 0.0) {
    vec2 side = abs(n.x) > abs(n.z) ? p.zy : p.xy;
    vec4 s = texture(tLayers, vec3(side / tile, layer));
    vec4 s2 = texture(tLayers, vec3(side / (tile * 3.7) + 0.61, layer));
    c = mix(c, mix(s, s2, 0.2 + 0.6 * far), steep);
  }
  c.rgb *= uLayerTint[i];
  return c;
}

vec3 terrainPerturb(vec3 surfPos, vec3 surfNorm, vec2 dHdxy, float faceDirection) {
  vec3 sx = normalize(dFdx(surfPos));
  vec3 sy = normalize(dFdy(surfPos));
  vec3 r1 = cross(sy, surfNorm);
  vec3 r2 = cross(surfNorm, sx);
  float det = dot(sx, r1) * faceDirection;
  vec3 grad = sign(det) * (dHdxy.x * r1 + dHdxy.y * r2);
  return normalize(abs(det) * surfNorm - grad);
}

float terrainRough = 0.9;
float terrainBumpHeight = 0.0;
vec3 terrainLocalNormal = vec3(0.0, 1.0, 0.0);
`

/** Replaces the standard surface with the painted layers. */
const MAP_FRAGMENT = /* glsl */ `
{
  vec3 nl = texture(tNormalMap, vTerrainUv).xyz * 2.0 - 1.0;
  terrainLocalNormal = normalize(nl);
  float dist = length(vViewPosition);
  vec4 s0 = texture(tSplat0, vTerrainUv);
  vec4 s1 = texture(tSplat1, vTerrainUv);
  float w[8] = float[8](s0.r, s0.g, s0.b, s0.a, s1.r, s1.g, s1.b, s1.a);
  vec4 samples[8];
  float top = -10.0;
  for (int i = 0; i < 8; i++) {
    if (w[i] > 0.003) {
      samples[i] = terrainSampleLayer(i, vTerrainLocal, terrainLocalNormal, dist);
      top = max(top, w[i] + samples[i].a * 0.6);
    } else {
      samples[i] = vec4(0.0);
    }
  }
  vec3 color = vec3(0.0);
  float rough = 0.0;
  float bump = 0.0;
  float total = 0.0;
  for (int i = 0; i < 8; i++) {
    if (w[i] <= 0.003) continue;
    float b = max(w[i] + samples[i].a * 0.6 - top + 0.22, 0.0);
    color += samples[i].rgb * b;
    rough += uLayerRough[i] * b;
    bump += samples[i].a * uLayerBump[i] * b;
    total += b;
  }
  color /= max(total, 1e-4);
  terrainRough = rough / max(total, 1e-4);
  terrainBumpHeight = bump / max(total, 1e-4);
  // Large, slow variation in brightness and hue (breaks up big painted areas).
  float macro = terrainValueNoise(vTerrainLocal.xz / 37.0) * 0.6 + terrainValueNoise(vTerrainLocal.xz / 131.0) * 0.4;
  color *= mix(0.86, 1.12, macro);
  color = mix(color, color * vec3(1.04, 1.0, 0.92), terrainValueNoise(vTerrainLocal.xz / 83.0 + 7.0) * 0.6);
  diffuseColor.rgb *= color;
}
`

const NORMAL_FRAGMENT = /* glsl */ `
float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
vec3 normal = normalize((viewMatrix * vec4(terrainLocalNormal, 0.0)).xyz);
{
  float fade = 1.0 - smoothstep(8.0, 60.0, length(vViewPosition));
  if (fade > 0.0) {
    float bh = terrainBumpHeight * 0.035 * fade;
    normal = terrainPerturb(-vViewPosition, normal, vec2(dFdx(bh), dFdy(bh)), faceDirection);
  }
}
vec3 nonPerturbedNormal = normal;
`

const BRUSH_FRAGMENT = /* glsl */ `
#include <emissivemap_fragment>
if (uBrush.z > 0.0) {
  vec2 rel = vTerrainLocal.xz - uBrush.xy;
  float d = length(rel) / uBrush.z;
  float px = max(fwidth(d), 1e-5);
  float ring = 1.0 - smoothstep(0.0, 1.6 * px, abs(d - 1.0));
  float core = 1.0 - clamp(uBrush.w, 0.0, 1.0);
  float inner = core > 0.02 && core < 0.98 ? (1.0 - smoothstep(0.0, 1.2 * px, abs(d - core))) * 0.45 : 0.0;
  // Falloff shown as a faint fill.
  float t = clamp((d - core) / max(1e-3, 1.0 - core), 0.0, 1.0);
  float fall = d < 1.0 ? (d <= core ? 1.0 : 1.0 - t * t * (3.0 - 2.0 * t)) : 0.0;
  float dotCenter = 1.0 - smoothstep(0.0, 2.0 * px, d - 0.015);
  float glow = max(max(ring, inner), dotCenter) + fall * 0.10;
  if (uBrushB.z > 0.5) {
    // Ramp: a line from the start point to the cursor.
    vec2 a = uBrushB.xy;
    vec2 ab = uBrush.xy - a;
    float u = clamp(dot(vTerrainLocal.xz - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
    float ld = length(vTerrainLocal.xz - (a + ab * u)) / uBrush.z;
    glow = max(glow, (1.0 - smoothstep(0.0, 1.6 * px, abs(ld - 1.0))) * 0.8);
  }
  totalEmissiveRadiance += uBrushColor.rgb * glow * uBrushColor.a;
  diffuseColor.rgb *= 1.0 - glow * 0.35;
}
`

function patchVertexDepth(shader: WebGLProgramParametersWithUniforms, uniforms: TerrainUniforms): void {
  Object.assign(shader.uniforms, uniforms)
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERTEX_DECLS}`)
    .replace('#include <begin_vertex>', 'vec3 transformed = terrainPosition();')
}

export function createTerrainMaterial(uniforms: TerrainUniforms): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 })
  material.name = 'Terrain'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_DECLS}`)
      .replace('#include <beginnormal_vertex>', 'vec3 terrainPos = terrainPosition();\nvec3 objectNormal = terrainNormalAt(terrainPos.xz);')
      .replace('#include <begin_vertex>', 'vec3 transformed = terrainPos;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_DECLS}`)
      .replace('#include <map_fragment>', MAP_FRAGMENT)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * terrainRough;')
      .replace('#include <normal_fragment_begin>', NORMAL_FRAGMENT)
      .replace('#include <normal_fragment_maps>', '')
      .replace('#include <emissivemap_fragment>', BRUSH_FRAGMENT)
  }
  material.customProgramCacheKey = () => 'terrain-v1'
  return material
}

export function createTerrainDepthMaterial(uniforms: TerrainUniforms): MeshDepthMaterial {
  const material = new MeshDepthMaterial({ depthPacking: RGBADepthPacking })
  material.onBeforeCompile = (shader) => patchVertexDepth(shader, uniforms)
  material.customProgramCacheKey = () => 'terrain-depth-v1'
  return material
}

export function createTerrainDistanceMaterial(uniforms: TerrainUniforms): MeshDistanceMaterial {
  const material = new MeshDistanceMaterial()
  material.onBeforeCompile = (shader) => patchVertexDepth(shader, uniforms)
  material.customProgramCacheKey = () => 'terrain-distance-v1'
  return material
}
