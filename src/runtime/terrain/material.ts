/**
 * The terrain's look: three.js's standard (PBR) material, lit and shadowed
 * like everything else, with its vertex stage reading heights from a
 * texture (one grid mesh drawn per LOD chunk, see lod.ts) and its surface
 * blending up to eight painted layers:
 *
 *   - height blending: where two layers meet, the one whose texture is
 *     higher there wins (rock shows through grass at its cracks first)
 *   - no visible tiling: each layer is sampled from two differently shifted
 *     copies chosen by smooth noise and, where they meet, by height (a stone
 *     comes whole from one copy), plus a larger rotated sample mixed in with
 *     distance, and slow color variation at two scales
 *   - close-up grain: fine color and bump noise near the camera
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
import { LATTICE_HASH } from '../render/lattice-hash'
import { injectWorldFog } from '../render/world/fog'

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
  /** 1 where a layer is rock (beds show on its steep faces), 0 for soft ground. */
  uLayerStrata: { value: number[] }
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
    uLayerStrata: { value: new Array(MAX_LAYERS).fill(0) },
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
uniform float uLayerStrata[${MAX_LAYERS}];
uniform vec4 uBrush;
uniform vec4 uBrushColor;
uniform vec3 uBrushB;
varying vec2 vTerrainUv;
varying vec3 vTerrainLocal;

${LATTICE_HASH}
float terrainValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = latticeHash(i);
  float b = latticeHash(i + vec2(1.0, 0.0));
  float c = latticeHash(i + vec2(0.0, 1.0));
  float d = latticeHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Two differently shifted copies chosen by smooth noise; where they meet the higher texel wins (after Inigo Quilez).
vec4 terrainNoRepeat(vec2 uv, float layer) {
  vec2 dx = dFdx(uv);
  vec2 dy = dFdy(uv);
  float k = terrainValueNoise(uv * 0.45 + layer * 7.3) * 8.0;
  float ia = floor(k);
  float f = fract(k);
  vec2 oa = sin(vec2(3.0, 7.0) * ia + layer);
  vec2 ob = sin(vec2(3.0, 7.0) * (ia + 1.0) + layer);
  vec4 a = textureGrad(tLayers, vec3(uv + oa, layer), dx, dy);
  vec4 b = textureGrad(tLayers, vec3(uv + ob, layer), dx, dy);
  float t = smoothstep(0.2, 0.8, f);
  return mix(a, b, clamp((b.a - a.a) * 5.0 + (t - 0.5) * 6.0 + 0.5, 0.0, 1.0));
}

vec4 terrainSampleLayer(int i, vec3 p, vec3 n, float dist) {
  float tile = uLayerTiling[i];
  float layer = float(i);
  vec2 uv = p.xz / tile;
  vec4 a = terrainNoRepeat(uv, layer);
  // A second, larger and rotated sample hides the repeat; it takes over with distance.
  vec2 uv2 = mat2(0.8, -0.6, 0.6, 0.8) * p.xz / (tile * 3.7) + 0.37;
  vec4 b = texture(tLayers, vec3(uv2, layer));
  float far = smoothstep(tile * 3.0, tile * 20.0, dist);
  vec4 c = mix(a, b, 0.2 + 0.6 * far);
  // Steep ground: projected from the two sides it faces, blended (no stretching, no seam where a cliff turns).
  float steep = smoothstep(0.35, 0.7, 1.0 - n.y);
  if (steep > 0.0) {
    vec2 wxz = pow(abs(n.xz) + 1e-3, vec2(4.0));
    wxz /= wxz.x + wxz.y;
    vec4 s = vec4(0.0);
    if (wxz.x > 0.02) s += mix(texture(tLayers, vec3(p.zy / tile, layer)), texture(tLayers, vec3(p.zy / (tile * 3.7) + 0.61, layer)), 0.2 + 0.6 * far) * wxz.x;
    if (wxz.y > 0.02) s += mix(texture(tLayers, vec3(p.xy / tile, layer)), texture(tLayers, vec3(p.xy / (tile * 3.7) + 0.61, layer)), 0.2 + 0.6 * far) * wxz.y;
    c = mix(c, s, steep);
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
float terrainStrata = 0.0;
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
  // How wide the band where two layers mix is: soft, or (the crisp pixel look) a hard edge that follows
  // the layers' heights, the way pixel art draws a path into grass.
  float terrainBand = 0.22;
  #ifdef WORLD_PIXEL_LIGHT
    terrainBand = mix(0.22, 0.025, min(1.0, worldPixelCrisp * 2.5));
  #endif
  for (int i = 0; i < 8; i++) {
    if (w[i] <= 0.003) continue;
    float b = max(w[i] + samples[i].a * 0.6 - top + terrainBand, 0.0);
    color += samples[i].rgb * b;
    rough += uLayerRough[i] * b;
    bump += samples[i].a * uLayerBump[i] * b;
    terrainStrata += uLayerStrata[i] * b;
    total += b;
  }
  color /= max(total, 1e-4);
  terrainRough = rough / max(total, 1e-4);
  terrainBumpHeight = bump / max(total, 1e-4);
  terrainStrata /= max(total, 1e-4);
  // Large, slow variation in brightness and hue (breaks up big painted areas), and a mid scale between.
  // Variation in ground position bent by height: on steep faces it varies up the face too (no vertical streaks).
  vec2 vq = vTerrainLocal.xz + vTerrainLocal.y * vec2(0.71, -0.69);
  float macro = terrainValueNoise(vq / 37.0) * 0.6 + terrainValueNoise(vq / 131.0) * 0.4;
  float mid = terrainValueNoise(vq / 7.0 + 3.1) * 0.65 + terrainValueNoise(vq / 2.3 + 9.7) * 0.35;
  color *= mix(0.82, 1.14, macro) * mix(0.92, 1.07, mid);
  color = mix(color, color * vec3(1.05, 1.0, 0.9), terrainValueNoise(vq / 83.0 + 7.0) * 0.7);
  // Cliffs: rock beds meters thick running level along the face (bent a little), each its own shade, with dark seams between.
  // (Faded with distance: far away the beds would read as contour lines.)
  float cliffK = smoothstep(0.45, 0.8, 1.0 - terrainLocalNormal.y) * (1.0 - smoothstep(60.0, 220.0, dist)) * terrainStrata;
  if (cliffK > 0.0) {
    float yb = vTerrainLocal.y / 2.6 + terrainValueNoise(vTerrainLocal.xz / 23.0) * 2.2 + terrainValueNoise(vTerrainLocal.xz / 6.0) * 0.35;
    float bed = fract(sin(dot(vec2(floor(yb), 3.7), vec2(127.1, 311.7))) * 43758.5453); // (Only ever its own bed's: no seams.)
    float t = fract(yb);
    float seam = smoothstep(0.07, 0.0, t) + smoothstep(0.93, 1.0, t) * 0.5;
    // Beds break off along the face (not endless stripes).
    float run = smoothstep(0.35, 0.6, terrainValueNoise(vec2(dot(vTerrainLocal.xz, vec2(0.7, 0.7)) / 9.0, floor(yb) * 1.7)));
    color *= mix(1.0, (0.86 + bed * 0.24) * (1.0 - seam * 0.3 * run) * (0.95 + smoothstep(0.0, 0.25, t) * 0.07), cliffK);
    color = mix(color, color * vec3(1.06, 1.0, 0.92), cliffK * step(0.7, bed) * 0.6);
    terrainBumpHeight += (smoothstep(0.0, 0.2, t) - seam * 0.8) * 1.2 * cliffK;
  }
  // Close-up grain: fine speckle in color and relief, fading in near the camera.
  float near = 1.0 - smoothstep(3.0, 18.0, dist);
  if (near > 0.0) {
    vec2 q = vq;
    float grain = terrainValueNoise(q * 17.0) * 0.5 + terrainValueNoise(q * 41.0 + 5.0) * 0.32 + terrainValueNoise(q * 97.0 + 11.0) * 0.18;
    color *= mix(1.0, 0.7 + grain * 0.6, near);
    terrainBumpHeight += (grain - 0.5) * 1.5 * near;
  }
  diffuseColor.rgb *= color;
}
`

const NORMAL_FRAGMENT = /* glsl */ `
float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
vec3 normal = normalize((viewMatrix * vec4(terrainLocalNormal, 0.0)).xyz);
{
  float fade = 1.0 - smoothstep(6.0, 60.0, length(vViewPosition));
  if (fade > 0.0) {
    float bh = terrainBumpHeight * 0.05 * fade;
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
    // Ground fog and cloud shadows (shared world uniforms; this replaces the default onBeforeCompile that adds them).
    injectWorldFog(shader)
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
  material.customProgramCacheKey = () => 'terrain-v3'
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
