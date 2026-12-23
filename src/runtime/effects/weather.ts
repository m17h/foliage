/**
 * Weather drawn around the camera, the same in the editor and in Play.
 *
 * 3D: rain, snow, leaves and dust are instanced quads whose positions are
 * computed on the GPU from a seed and the time, wrapped in a box that
 * follows the camera, so they are everywhere the camera goes at no CPU
 * cost. Roofs: a small height map of the surfaces around the camera (a
 * top-down render of the scene's meshes at low resolution, plus the
 * terrain's heights) is redrawn only when the camera has moved a few
 * meters (or a second has passed in the game); drops below the surface
 * above them are not drawn, and splashes and ripples land on top of
 * whatever is there (roofs, ground, terrain). Mist is a few dozen big soft
 * sprites drifting just above that same surface.
 *
 * 2D: the same kinds as layers in front of the scene, drawn on the art's
 * pixel grid when the camera is pixel-perfect.
 */
import {
  BufferAttribute,
  Color,
  CustomBlending,
  DataTexture,
  DoubleSide,
  FloatType,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NearestFilter,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  RedFormat,
  RGBAFormat,
  ShaderMaterial,
  SkinnedMesh,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
  type WebGLRenderer,
} from 'three'
import type { Quality } from '@shared/look/schema'
import { WEATHER_QUALITY, type Weather, type WeatherKind } from '@shared/effects/weather'
import type { EffectPictures } from './pictures'
import { worldFogUniforms } from '../render/world/fog'
import { effectDepth, effectLighting, particleAtlasTexture, SOFT_DEPTH_GLSL } from './material'
import { ATLAS_COLUMNS, ATLAS_ROWS, SHAPE_TILES } from './shapes'
import type { SceneWind } from './wind'

/** Heights are stored lifted by this much, so 0 (the cleared value) means no surface. */
const SURFACE_OFFSET = 10000
const NO_SURFACE = -SURFACE_OFFSET
const _clear = new Color()
const _screen = new Vector2()

/** How each kind looks and moves. Speeds in m/s, sizes in meters. */
interface KindLook {
  tile: number
  box: [number, number, number]
  fall: number
  size: [number, number]
  stretch: number
  color: [number, number, number]
  alpha: number
  /** Sideways wobble (snow, leaves), meters. */
  wobble: number
  /** How strongly the wind carries it (0..1). */
  windK: number
  spin: number
  /** Budget key in WEATHER_QUALITY and share of it at amount 1. */
  budget: 'rain' | 'snow'
  share: number
}

const LOOKS: Partial<Record<WeatherKind, KindLook>> = {
  rain: { tile: SHAPE_TILES.drop.tile, box: [20, 12, 20], fall: 9, size: [0.02, 0.03], stretch: 0.065, color: [0.78, 0.82, 0.9], alpha: 0.6, wobble: 0, windK: 0.6, spin: 0, budget: 'rain', share: 0.5 },
  'heavy-rain': { tile: SHAPE_TILES.drop.tile, box: [18, 12, 18], fall: 11, size: [0.022, 0.034], stretch: 0.07, color: [0.78, 0.82, 0.9], alpha: 0.7, wobble: 0, windK: 0.6, spin: 0, budget: 'rain', share: 1 },
  snow: { tile: SHAPE_TILES.snow.tile, box: [18, 12, 18], fall: 1.1, size: [0.03, 0.06], stretch: 0, color: [1, 1, 1], alpha: 1, wobble: 0.6, windK: 0.9, spin: 0, budget: 'snow', share: 1 },
  leaves: { tile: SHAPE_TILES.leaf.tile, box: [22, 10, 22], fall: 0.9, size: [0.11, 0.17], stretch: 0, color: [0.8, 0.48, 0.18], alpha: 1, wobble: 1.2, windK: 1, spin: 3, budget: 'snow', share: 0.12 },
  dust: { tile: SHAPE_TILES.streak.tile, box: [22, 6, 22], fall: -0.05, size: [0.025, 0.05], stretch: 0.09, color: [0.85, 0.72, 0.52], alpha: 0.75, wobble: 0.4, windK: 1, spin: 0, budget: 'snow', share: 0.4 },
}

const rgb01 = (hex: string): [number, number, number] => {
  const c = new Color(hex)
  return [c.r, c.g, c.b]
}

// --- the 3D falling layer ------------------------------------------------------------------

// A picture of the project's own instead of the engine's shapes: its frames, one per piece.
const OWN_PICTURE_GLSL = /* glsl */ `
uniform vec4 uOwn; // columns, rows, frames, on
vec2 weatherUv( vec2 uv, float tile, float pick ) {
  if ( uOwn.w > 0.5 ) {
    float frame = min( floor( pick * uOwn.z ), uOwn.z - 1.0 );
    vec2 cell = vec2( mod( frame, uOwn.x ), floor( frame / uOwn.x ) );
    return ( cell + vec2( uv.x, 1.0 - uv.y ) ) / uOwn.xy;
  }
  vec2 cell = vec2( mod( tile, ${ATLAS_COLUMNS}.0 ), floor( tile / ${ATLAS_COLUMNS}.0 ) );
  return ( cell + vec2( uv.x, 1.0 - uv.y ) ) / vec2( ${ATLAS_COLUMNS}.0, ${ATLAS_ROWS}.0 );
}
`

const fallVertex = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 seed;
uniform float uTime;
uniform vec3 uBox;
uniform vec3 uCenter;
uniform vec3 uVelocity;
uniform vec2 uSize;
uniform float uStretch;
uniform float uWobble;
uniform float uSpin;
uniform float uCount;
uniform sampler2D uSurface;
uniform sampler2D uTerrain;
uniform vec4 uSurfaceArea; // center x, z, size, on
uniform float uScreenH;
uniform float uNearBoost;
uniform float uAspect;
varying vec2 vUv;
varying float vAlpha;
varying float vTint;
varying float vViewZ;
varying float vSize;

float surfaceAt( vec2 xz ) {
  if ( uSurfaceArea.w < 0.5 ) return ${NO_SURFACE.toFixed(1)};
  vec2 uv = ( xz - uSurfaceArea.xy ) / uSurfaceArea.z + 0.5;
  if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) return ${NO_SURFACE.toFixed(1)};
  return max( texture2D( uSurface, vec2( uv.x, 1.0 - uv.y ) ).r, texture2D( uTerrain, uv ).r ) - ${SURFACE_OFFSET.toFixed(1)};
}

void main() {
  // Only as many as the amount asks for.
  if ( float( gl_InstanceID ) >= uCount ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
  float speedK = 0.8 + 0.4 * seed.w;
  vec3 vel = uVelocity * speedK;
  vec3 p = seed.xyz * uBox + vel * uTime;
  float phase = seed.w * 6.2831;
  p.x += sin( uTime * 1.3 + phase ) * uWobble;
  p.z += cos( uTime * 1.1 + phase * 1.7 ) * uWobble;
  // Wrap into the box around the camera.
  vec3 origin = uCenter - uBox * 0.5;
  p = origin + mod( p - origin, uBox );
  float height = surfaceAt( p.xz );
  vAlpha = 1.0;
  if ( p.y < height ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
  // Fade toward the box edges so wrapping never pops.
  vec3 d = abs( p - uCenter ) / ( uBox * 0.5 );
  vAlpha *= 1.0 - smoothstep( 0.7, 1.0, max( d.x, max( d.y, d.z ) ) );
  vAlpha *= smoothstep( 0.5, 2.0, distance( p, cameraPosition ) );
  float size = mix( uSize.x, uSize.y, fract( seed.w * 7.31 ) );
  float dist = distance( p, cameraPosition );
  // Close to the camera things look bigger (big snowflakes drifting past the lens).
  size *= 1.0 + uNearBoost * ( 1.0 - smoothstep( 1.5, 6.0, dist ) );
  // At least about a pixel and a half wide, so far rain stays a fine texture instead of vanishing;
  // thinner than that it fades instead of shrinking.
  float pixelWorld = projectionMatrix[ 3 ][ 3 ] == 1.0 ? 2.0 / ( projectionMatrix[ 1 ][ 1 ] * uScreenH ) : 2.0 * dist / ( projectionMatrix[ 1 ][ 1 ] * uScreenH );
  float minSize = pixelWorld * 0.75;
  if ( size < minSize ) { vAlpha *= mix( 0.45, 1.0, size / minSize ); size = minSize; }
  vec3 toCam = normalize( cameraPosition - p );
  vec3 camRight = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
  vec3 camUp = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
  vec3 right;
  vec3 up;
  if ( uStretch > 0.0 ) {
    vec3 flatVel = vel - dot( vel, toCam ) * toCam;
    float s = length( flatVel );
    vec3 dir = s > 1e-4 ? flatVel / s : vec3( 0.0, 1.0, 0.0 );
    up = dir * ( size + length( vel ) * uStretch );
    right = normalize( cross( dir, toCam ) ) * size;
  } else {
    float a = uSpin * uTime * ( seed.w - 0.5 ) * 2.0 + phase;
    float c = cos( a );
    float s = sin( a );
    right = ( camRight * c + camUp * s ) * size;
    up = ( -camRight * s + camUp * c ) * size;
  }
  vec3 world = p + right * position.x * uAspect + up * position.y;
  vUv = position.xy + 0.5;
  vTint = fract( seed.x * 13.7 + seed.z * 7.1 );
  vec4 mvPosition = viewMatrix * vec4( world, 1.0 );
  vViewZ = -mvPosition.z;
  vSize = size;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`

const fallFragment = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uAtlas;
uniform float uTile;
uniform vec3 uColor;
uniform float uAlpha;
uniform vec3 uLight;
uniform float uPalette;
varying vec2 vUv;
varying float vAlpha;
varying float vTint;
varying float vViewZ;
varying float vSize;
${SOFT_DEPTH_GLSL}
${OWN_PICTURE_GLSL}
void main() {
  vec2 inset = clamp( vUv, 0.02, 0.98 );
  vec4 tex = texture2D( uAtlas, weatherUv( inset, uTile, vTint ) );
  vec3 color = uColor;
  if ( uPalette > 0.5 ) {
    // Autumn leaves: a few browns, oranges and yellows.
    color = vTint < 0.33 ? vec3( 0.72, 0.3, 0.1 ) : vTint < 0.66 ? vec3( 0.85, 0.55, 0.16 ) : vec3( 0.55, 0.36, 0.14 );
  }
  // Drops catch the sky's light: a little brighter than the sky behind them, never black.
  color *= tex.rgb * min( uLight * 2.2 + vec3( 0.07 ), vec3( 1.25 ) );
  float alpha = tex.a * uAlpha * vAlpha * effectSoftDepth( vViewZ, vSize * 0.4 );
  if ( alpha < 0.004 ) discard;
  #ifdef USE_FOG
    vec3 fogRay = vFogWorld - cameraPosition;
    float fogDist = length( fogRay );
    vec3 fogDir = fogRay / max( fogDist, 1e-4 );
    #ifdef FOG_EXP2
      float fogFactor = 1.0 - exp( - worldFogDepth( cameraPosition, fogDir, fogDist, fogDensity, worldFogParams ) );
      vec3 fogTint = worldFogTint( fogColor, fogDir, worldFogSun, worldFogRayleigh, worldFogMie );
    #else
      float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
      vec3 fogTint = fogColor;
    #endif
    color = mix( color, fogTint, fogFactor );
  #endif
  gl_FragColor = vec4( color, alpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4( gl_FragColor.rgb * alpha, alpha );
}
`

// --- splashes and ripples on top surfaces -------------------------------------------------------

const splashVertex = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 seed;
uniform float uTime;
uniform vec3 uCenter;
uniform float uArea;
uniform float uCount;
uniform float uRipple;
uniform sampler2D uSurface;
uniform sampler2D uTerrain;
uniform vec4 uSurfaceArea;
varying vec2 vUv;
varying float vAlpha;
varying float vCycle;

float hash12( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}

void main() {
  if ( float( gl_InstanceID ) >= uCount ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
  float period = 0.45 + seed.w * 0.5;
  float t = uTime / period + seed.z * 7.0;
  float cycle = floor( t );
  float cycle01 = fract( t );
  vCycle = cycle01;
  // A new place every cycle, around the camera.
  vec2 r = vec2( hash12( seed.xy * 91.7 + cycle * 1.37 ), hash12( seed.yx * 53.1 + cycle * 2.11 ) );
  vec2 xz = uCenter.xz + ( r - 0.5 ) * uArea;
  vec2 uv = ( xz - uSurfaceArea.xy ) / uSurfaceArea.z + 0.5;
  float height = max( texture2D( uSurface, vec2( uv.x, 1.0 - uv.y ) ).r, texture2D( uTerrain, uv ).r ) - ${SURFACE_OFFSET.toFixed(1)};
  if ( uSurfaceArea.w < 0.5 || height < ${(NO_SURFACE + 1).toFixed(1)} || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
  vec3 p = vec3( xz.x, height + 0.01, xz.y );
  float d = distance( p, cameraPosition );
  vAlpha = 1.0 - smoothstep( uArea * 0.32, uArea * 0.5, distance( p.xz, uCenter.xz ) );
  vec3 world;
  if ( uRipple > 0.5 ) {
    // A ring spreading on the surface.
    float size = mix( 0.08, 0.55, cycle01 );
    world = p + vec3( position.x, 0.0, -position.y ) * size;
    vAlpha *= ( 1.0 - cycle01 ) * ( 1.0 - cycle01 ) * 0.6;
  } else {
    // A small crown of spray, upright, only at the start of the cycle.
    if ( cycle01 > 0.28 ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
    float k = cycle01 / 0.28;
    vec3 toCam = normalize( cameraPosition - p );
    vec3 side = normalize( cross( vec3( 0.0, 1.0, 0.0 ), toCam ) );
    float w = mix( 0.06, 0.2, k );
    float h = mix( 0.05, 0.16, sin( k * 3.14159 ) );
    world = p + side * position.x * w + vec3( 0.0, ( position.y + 0.5 ) * h, 0.0 );
    vAlpha *= ( 1.0 - k ) * 0.9;
  }
  vAlpha *= smoothstep( 0.5, 2.0, d );
  vUv = position.xy + 0.5;
  vec4 mvPosition = viewMatrix * vec4( world, 1.0 );
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`

const splashFragment = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uAtlas;
uniform float uTile;
uniform vec3 uLight;
varying vec2 vUv;
varying float vAlpha;
varying float vCycle;
void main() {
  vec2 cell = vec2( mod( uTile, ${ATLAS_COLUMNS}.0 ), floor( uTile / ${ATLAS_COLUMNS}.0 ) );
  vec2 inset = clamp( vUv, 0.02, 0.98 );
  vec4 tex = texture2D( uAtlas, ( cell + vec2( inset.x, 1.0 - inset.y ) ) / vec2( ${ATLAS_COLUMNS}.0, ${ATLAS_ROWS}.0 ) );
  float alpha = tex.a * vAlpha;
  if ( alpha < 0.004 ) discard;
  vec3 color = vec3( 0.85, 0.88, 0.94 ) * min( uLight * 2.2 + vec3( 0.07 ), vec3( 1.25 ) ) * tex.rgb;
  #ifdef USE_FOG
    vec3 fogRay = vFogWorld - cameraPosition;
    float fogDist = length( fogRay );
    vec3 fogDir = fogRay / max( fogDist, 1e-4 );
    #ifdef FOG_EXP2
      float fogFactor = 1.0 - exp( - worldFogDepth( cameraPosition, fogDir, fogDist, fogDensity, worldFogParams ) );
      vec3 fogTint = worldFogTint( fogColor, fogDir, worldFogSun, worldFogRayleigh, worldFogMie );
    #else
      float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
      vec3 fogTint = fogColor;
    #endif
    color = mix( color, fogTint, fogFactor );
  #endif
  gl_FragColor = vec4( color, alpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4( gl_FragColor.rgb * alpha, alpha );
}
`

// --- the 2D layer ----------------------------------------------------------------------------------

const flatVertex = /* glsl */ `
attribute vec4 seed;
uniform float uTime;
uniform vec4 uView; // center x, y, half width, half height
uniform float uZ;
uniform vec2 uVelocity;
uniform vec2 uSize;
uniform float uStretch;
uniform float uWobble;
uniform float uCount;
uniform vec2 uPixel; // on, pixels per unit
varying vec2 vUv;
varying float vAlpha;
varying float vDepth;
varying float vPick;
uniform float uAspect;
void main() {
  vPick = fract( seed.x * 13.7 + seed.w * 7.1 );
  if ( float( gl_InstanceID ) >= uCount ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
  // Two depths: far layers are smaller, slower and fainter (parallax).
  float depth = seed.z < 0.6 ? 0.55 : 1.0;
  vDepth = depth;
  vec2 area = uView.zw * 2.0 + vec2( 2.0 );
  vec2 vel = uVelocity * depth * ( 0.85 + 0.3 * seed.w );
  vec2 p = seed.xy * area + vel * uTime;
  p.x += sin( uTime * 1.4 + seed.w * 6.28 ) * uWobble * depth;
  vec2 origin = uView.xy - area * 0.5;
  // The layer drifts with the camera a little less than the world (it is between camera and scene).
  p = origin + mod( p - origin + uView.xy * ( 1.0 - depth ) * 0.3, area );
  float size = mix( uSize.x, uSize.y, fract( seed.w * 7.31 ) ) * depth;
  vec2 dir = length( vel ) > 1e-4 ? normalize( vel ) : vec2( 0.0, 1.0 );
  vec2 right = vec2( dir.y, -dir.x );
  float len = size + length( vel ) * uStretch;
  if ( uPixel.x > 0.5 ) {
    float ppu = uPixel.y;
    p = floor( p * ppu ) / ppu;
    size = max( 1.0, floor( size * ppu + 0.5 ) ) / ppu;
    len = max( size, floor( len * ppu + 0.5 ) / ppu );
  }
  vec2 world = uStretch > 0.0 ? p + right * position.x * size * uAspect + dir * position.y * len : p + vec2( position.x * uAspect, position.y ) * size;
  vUv = position.xy + 0.5;
  vAlpha = depth;
  gl_Position = projectionMatrix * viewMatrix * vec4( world, uZ, 1.0 );
}
`

const flatFragment = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uTile;
uniform vec3 uColor;
uniform float uAlpha;
uniform vec2 uPixel;
uniform float uPalette;
varying vec2 vUv;
varying float vAlpha;
varying float vDepth;
varying float vPick;
${OWN_PICTURE_GLSL}
void main() {
  vec2 inset = clamp( vUv, 0.02, 0.98 );
  vec2 atlasUv = weatherUv( inset, uTile, vPick );
  // Pixel art reads the shape sharp (a one-pixel drop would otherwise get a blurred, faint mip level).
  vec4 tex = uPixel.x > 0.5 && uOwn.w < 0.5 ? texture2D( uAtlas, atlasUv, -4.0 ) : texture2D( uAtlas, atlasUv );
  float alpha = tex.a * uAlpha * vAlpha;
  vec3 color = uColor * mix( 0.75, 1.0, vDepth );
  if ( uOwn.w > 0.5 ) color *= tex.rgb;
  if ( uPalette > 0.5 ) color = vDepth < 0.8 ? vec3( 0.62, 0.32, 0.14 ) : vec3( 0.86, 0.52, 0.18 );
  // Pixel art: the shape decides which pixels are drawn (not its opacity, or faint rain would draw none), solid.
  if ( uPixel.x > 0.5 ) alpha = tex.a * vAlpha > 0.3 ? uAlpha * ( vDepth < 0.8 ? 0.6 : 1.0 ) : 0.0;
  if ( alpha < 0.004 ) discard;
  gl_FragColor = vec4( color, alpha );
  #include <colorspace_fragment>
  gl_FragColor = vec4( gl_FragColor.rgb * alpha, alpha );
}
`

function blend(material: ShaderMaterial): ShaderMaterial {
  material.side = DoubleSide
  material.transparent = true
  material.depthWrite = false
  material.blending = CustomBlending
  material.blendSrc = OneFactor
  material.blendDst = OneMinusSrcAlphaFactor
  material.blendSrcAlpha = OneFactor
  material.blendDstAlpha = OneMinusSrcAlphaFactor
  return material
}

const QUAD = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0])

function instancedQuads(count: number, seedOffset: number): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(QUAD, 3))
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  const seeds = new Float32Array(count * 4)
  // Deterministic seeds (the same rain every time).
  let s = 0x2545f491 + seedOffset
  const next = () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  for (let i = 0; i < seeds.length; i++) seeds[i] = next()
  geometry.setAttribute('seed', new InstancedBufferAttribute(seeds, 4))
  geometry.instanceCount = count
  return geometry
}

// --- the surface (roof) map -------------------------------------------------------------------

const heightVertex = /* glsl */ `
varying float vHeight;
void main() {
  vec4 p = vec4( position, 1.0 );
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
  #endif
  vec4 world = modelMatrix * p;
  vHeight = world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`
const heightFragment = /* glsl */ `
// Heights lifted by SURFACE_OFFSET (0 = nothing here).
varying float vHeight;
void main() { gl_FragColor = vec4( vHeight + ${SURFACE_OFFSET.toFixed(1)}, 0.0, 0.0, 1.0 ); }
`

class SurfaceMap {
  readonly target: WebGLRenderTarget
  readonly terrain: DataTexture
  private readonly terrainData: Float32Array
  readonly area = new Vector4(0, 0, 1, 0)
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 2000)
  private readonly material = new ShaderMaterial({ vertexShader: heightVertex, fragmentShader: heightFragment })
  private lastCenter = new Vector2(Infinity, Infinity)
  private lastTime = -Infinity
  private static readonly TERRAIN_RES = 64

  constructor(readonly resolution: number, readonly size: number) {
    this.target = new WebGLRenderTarget(resolution, resolution, { type: FloatType, format: RGBAFormat, depthBuffer: true, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false })
    const n = SurfaceMap.TERRAIN_RES
    this.terrainData = new Float32Array(n * n)
    this.terrain = new DataTexture(this.terrainData, n, n, RedFormat, FloatType)
    this.terrain.minFilter = NearestFilter
    this.terrain.magFilter = NearestFilter
    this.terrain.needsUpdate = true
  }

  /** Redraws when the camera moved far enough (or `interval` seconds passed, when given). */
  update(renderer: WebGLRenderer, scene: Scene, center: Vector3, now: number, interval: number, heightAt: ((x: number, z: number) => number | null) | null, force: boolean): boolean {
    const moved = Math.hypot(center.x - this.lastCenter.x, center.z - this.lastCenter.y)
    if (!force && moved < this.size / 8 && (interval <= 0 || now - this.lastTime < interval)) return false
    // Snap to texels so the map does not shimmer as it follows.
    const texel = this.size / this.resolution
    const cx = Math.round(center.x / texel) * texel
    const cz = Math.round(center.z / texel) * texel
    this.lastCenter.set(cx, cz)
    this.lastTime = now
    this.area.set(cx, cz, this.size, 1)
    const half = this.size / 2
    const top = center.y + 400
    const cam = this.camera
    cam.left = -half
    cam.right = half
    cam.top = half
    cam.bottom = -half
    cam.near = 0.1
    cam.far = 1200
    cam.position.set(cx, top, cz)
    // Looking straight down with +X right and +Z down the image (v = z).
    cam.up.set(0, 0, -1)
    cam.lookAt(cx, top - 1, cz)
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
    // Meshes only: no terrain ground (its shape lives in a texture, added below), effects, weather or characters.
    const hidden: Object3D[] = []
    scene.traverseVisible((object) => {
      const mesh = object as Mesh
      if (!mesh.isMesh) return
      if (object.userData.effectPart || object.userData.weatherPart || object.name === 'Terrain ground' || object.name === 'Water' || (object as SkinnedMesh).isSkinnedMesh || (object as unknown as { isSprite?: boolean }).isSprite) {
        object.visible = false
        hidden.push(object)
      }
    })
    const previousTarget = renderer.getRenderTarget()
    const previousOverride = scene.overrideMaterial
    const previousBackground = scene.background
    const previousFog = scene.fog
    const autoClear = renderer.autoClear
    const shadowAuto = renderer.shadowMap.autoUpdate
    renderer.shadowMap.autoUpdate = false
    scene.overrideMaterial = this.material
    scene.background = null
    scene.fog = null
    const clearColor = renderer.getClearColor(_clear)
    const clearAlpha = renderer.getClearAlpha()
    renderer.setRenderTarget(this.target)
    // Heights are stored lifted by SURFACE_OFFSET, so the cleared 0 means "no surface".
    renderer.setClearColor(0x000000, 0)
    renderer.clear(true, true, true)
    renderer.render(scene, cam)
    renderer.setRenderTarget(previousTarget)
    renderer.setClearColor(clearColor, clearAlpha)
    scene.overrideMaterial = previousOverride
    scene.background = previousBackground
    scene.fog = previousFog
    renderer.autoClear = autoClear
    renderer.shadowMap.autoUpdate = shadowAuto
    for (const object of hidden) object.visible = true
    // The terrain's heights over the same area.
    const n = SurfaceMap.TERRAIN_RES
    const data = this.terrainData
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = cx - half + ((i + 0.5) / n) * this.size
        const z = cz - half + ((j + 0.5) / n) * this.size
        const h = heightAt ? heightAt(x, z) : null
        data[j * n + i] = h === null ? 0 : h + SURFACE_OFFSET
      }
    }
    this.terrain.needsUpdate = true
    return true
  }

  dispose(): void {
    this.target.dispose()
    this.terrain.dispose()
    this.material.dispose()
  }
}

// --- the weather view ------------------------------------------------------------------------------

const EMPTY_SURFACE = (() => {
  const t = new DataTexture(new Float32Array([0]), 1, 1, RedFormat, FloatType)
  t.needsUpdate = true
  return t
})()

export interface WeatherFrame {
  camera: Camera
  /** Seconds of weather time (game time in Play; wall time in the editor). */
  time: number
  wind: SceneWind
  quality: Quality
  mode: '2d' | '3d'
  /** 2D pixel-perfect cameras: art pixels per meter (0 smooth). */
  pixelsPerUnit: number
  renderer: WebGLRenderer | null
  scene: Scene | null
  heightAt: ((x: number, z: number) => number | null) | null
  /** Seconds between roof-map refreshes while the camera stays put (game: 1; editor: 0, only on moves and changes). */
  surfaceInterval: number
  /** The scene changed: redraw the roof map. */
  surfaceDirty: boolean
}

export class WeatherView {
  readonly object = new Group()
  private fall: Mesh<InstancedBufferGeometry, ShaderMaterial> | null = null
  private splashes: Mesh<InstancedBufferGeometry, ShaderMaterial> | null = null
  private ripples: Mesh<InstancedBufferGeometry, ShaderMaterial> | null = null
  private mist: Mesh<InstancedBufferGeometry, ShaderMaterial> | null = null
  private flat: Mesh<InstancedBufferGeometry, ShaderMaterial> | null = null
  private surface: SurfaceMap | null = null
  private key = ''
  private weather: Weather | null = null
  private capacity = 0
  /** Where the project's own pictures come from (weather.picture). */
  pictures: EffectPictures | null = null

  constructor() {
    this.object.name = 'Weather'
    this.object.userData.weatherPart = true
  }

  /** Objects drawn by the effects pass (soft against every surface): the low mist. */
  passObjects(out: Object3D[]): void {
    if (this.mist && this.weather) {
      this.mist.userData.effectHeavy = true
      out.push(this.mist)
    }
  }

  /** Weather to show (null: none). */
  set(weather: Weather | null | undefined): void {
    this.weather = weather && weather.kind !== 'none' ? weather : null
    if (!this.weather) this.clear()
  }

  get active(): boolean {
    return !!this.weather
  }

  get kind(): WeatherKind {
    return this.weather?.kind ?? 'none'
  }

  /** The weather's own piece picture, color, size and speed, over its kind's. Returns the picture to draw, if it is in. */
  private dress(u: Record<string, { value: unknown }>, look: KindLook, pixel: boolean): void {
    const w = this.weather!
    const entry = w.picture && this.pictures ? this.pictures.picture({ file: w.picture, columns: w.columns ?? 1, rows: w.rows ?? 1 }) : null
    const texture = entry?.texture(pixel) ?? null
    const own = u.uOwn!.value as Vector4
    if (texture && entry?.data) {
      const d = entry.data
      u.uAtlas!.value = texture
      own.set(d.columns, d.rows, d.frames, 1)
      u.uAspect!.value = d.frameWidth / d.frameHeight
    } else {
      u.uAtlas!.value = particleAtlasTexture()
      own.set(1, 1, 1, 0)
      u.uAspect!.value = 1
    }
    if (w.tint) u.uColor!.value = (u.uColor!.value as Vector3).set(...rgb01(w.tint))
    else if (texture) (u.uColor!.value as Vector3).set(1, 1, 1)
    else if (!this.flat) (u.uColor!.value as Vector3).set(...look.color)
    if (texture) {
      u.uAlpha!.value = 1
      if (!this.flat) u.uStretch!.value = 0
    }
    u.uPalette!.value = w.kind === 'leaves' && !texture && !w.tint ? 1 : 0
    const size = w.size ?? 1
    // A picture reads as one from about a hand's size; the engine's drops and flakes are far smaller.
    const [least, most] = texture ? [Math.max(0.08, look.size[0]), Math.max(0.14, look.size[1])] : look.size
    if (!this.flat) (u.uSize!.value as Vector2).set(least * size, most * size)
  }

  private clear(): void {
    for (const mesh of [this.fall, this.splashes, this.ripples, this.mist, this.flat]) {
      if (!mesh) continue
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
    this.fall = this.splashes = this.ripples = this.mist = this.flat = null
    this.key = ''
  }

  private build(frame: WeatherFrame): void {
    const weather = this.weather!
    const q = WEATHER_QUALITY[frame.quality]
    const key = `${weather.kind},${frame.mode},${frame.quality}`
    if (key === this.key) return
    this.clear()
    this.key = key
    const kind = weather.kind
    const look = LOOKS[kind]
    const atlas = particleAtlasTexture()
    const fogUniforms = () => ({ ...UniformsUtils.merge([UniformsLib.fog]), ...worldFogUniforms, ...effectDepth })
    if (frame.mode === '2d') {
      const count = kind === 'mist' ? 40 : Math.round((look ? q[look.budget] * look.share : 0) * 0.25)
      this.capacity = count
      const material = blend(new ShaderMaterial({
        vertexShader: flatVertex,
        fragmentShader: flatFragment,
        uniforms: {
          uAtlas: { value: atlas },
          uOwn: { value: new Vector4(1, 1, 1, 0) },
          uAspect: { value: 1 },
          uTile: { value: kind === 'mist' ? SHAPE_TILES.smoke.tile : (look?.tile ?? 0) },
          uTime: { value: 0 },
          uView: { value: new Vector4() },
          uZ: { value: 0 },
          uVelocity: { value: new Vector2() },
          uSize: { value: new Vector2() },
          uStretch: { value: 0 },
          uWobble: { value: 0 },
          uCount: { value: 0 },
          uColor: { value: new Vector3() },
          uAlpha: { value: 1 },
          uPixel: { value: new Vector2() },
          uPalette: { value: kind === 'leaves' ? 1 : 0 },
        },
      }))
      material.depthTest = false
      const mesh = new Mesh(instancedQuads(count, 11), material)
      mesh.frustumCulled = false
      mesh.renderOrder = 10_000
      mesh.userData.weatherPart = true
      mesh.raycast = () => {}
      this.flat = mesh
      this.object.add(mesh)
      return
    }
    if (look) {
      const count = Math.round(q[look.budget] * look.share)
      this.capacity = count
      const material = blend(new ShaderMaterial({
        vertexShader: fallVertex,
        fragmentShader: fallFragment,
        fog: true,
        uniforms: {
          ...fogUniforms(),
          uAtlas: { value: atlas },
          uOwn: { value: new Vector4(1, 1, 1, 0) },
          uAspect: { value: 1 },
          uTile: { value: look.tile },
          uTime: { value: 0 },
          uBox: { value: new Vector3(...look.box) },
          uCenter: { value: new Vector3() },
          uVelocity: { value: new Vector3() },
          uSize: { value: new Vector2(...look.size) },
          uStretch: { value: look.stretch },
          uWobble: { value: look.wobble },
          uSpin: { value: look.spin },
          uCount: { value: 0 },
          uColor: { value: new Vector3(...look.color) },
          uAlpha: { value: look.alpha },
          uLight: effectLighting,
          uPalette: { value: kind === 'leaves' ? 1 : 0 },
          uScreenH: { value: 1000 },
          uNearBoost: { value: kind === 'snow' ? 0.9 : kind === 'leaves' ? 0.6 : 0 },
          uSurface: { value: EMPTY_SURFACE },
          uTerrain: { value: EMPTY_SURFACE },
          uSurfaceArea: { value: new Vector4() },
        },
      }))
      const mesh = new Mesh(instancedQuads(count, 1), material)
      mesh.frustumCulled = false
      mesh.userData.weatherPart = true
      mesh.raycast = () => {}
      mesh.renderOrder = 5
      this.fall = mesh
      this.object.add(mesh)
    }
    if (kind === 'rain' || kind === 'heavy-rain') {
      const count = Math.round(q.splashes * (kind === 'rain' ? 0.5 : 1))
      const make = (ripple: boolean) => {
        const material = blend(new ShaderMaterial({
          vertexShader: splashVertex,
          fragmentShader: splashFragment,
          fog: true,
          uniforms: {
            ...fogUniforms(),
            uAtlas: { value: atlas },
            uTile: { value: ripple ? SHAPE_TILES.ring.tile : SHAPE_TILES.drop.tile },
            uTime: { value: 0 },
            uCenter: { value: new Vector3() },
            uArea: { value: 22 },
            uCount: { value: 0 },
            uRipple: { value: ripple ? 1 : 0 },
            uLight: effectLighting,
            uSurface: { value: EMPTY_SURFACE },
            uTerrain: { value: EMPTY_SURFACE },
            uSurfaceArea: { value: new Vector4() },
          },
        }))
        const mesh = new Mesh(instancedQuads(count, ripple ? 7 : 5), material)
        mesh.frustumCulled = false
        mesh.userData.weatherPart = true
        mesh.raycast = () => {}
        mesh.renderOrder = 4
        this.object.add(mesh)
        return mesh
      }
      this.splashes = make(false)
      if (kind === 'heavy-rain') this.ripples = make(true)
    }
    if (kind === 'mist' || kind === 'dust' || kind === 'heavy-rain') {
      // Low drifting clouds (mist), haze (dust) or sheets of spray (heavy rain).
      const count = kind === 'mist' ? (frame.quality === 'low' ? 45 : 90) : 30
      const material = blend(new ShaderMaterial({
        vertexShader: fallVertex,
        fragmentShader: fallFragment,
        fog: true,
        uniforms: {
          ...fogUniforms(),
          uAtlas: { value: atlas },
          uOwn: { value: new Vector4(1, 1, 1, 0) },
          uAspect: { value: 1 },
          uTile: { value: SHAPE_TILES.smoke.tile },
          uTime: { value: 0 },
          uBox: { value: new Vector3(kind === 'mist' ? 50 : 60, kind === 'mist' ? 2.5 : 6, kind === 'mist' ? 50 : 60) },
          uCenter: { value: new Vector3() },
          uVelocity: { value: new Vector3() },
          uSize: { value: new Vector2(kind === 'mist' ? 5 : kind === 'heavy-rain' ? 7 : 5, kind === 'mist' ? 9 : kind === 'heavy-rain' ? 13 : 9) },
          uStretch: { value: 0 },
          uWobble: { value: 1.5 },
          uSpin: { value: 0.05 },
          uCount: { value: 0 },
          uColor: { value: new Vector3(...(kind === 'dust' ? [0.78, 0.66, 0.5] : [0.92, 0.94, 0.97])) },
          uAlpha: { value: 0.14 },
          uLight: effectLighting,
          uPalette: { value: 0 },
          uScreenH: { value: 1000 },
          uNearBoost: { value: 0 },
          uSurface: { value: EMPTY_SURFACE },
          uTerrain: { value: EMPTY_SURFACE },
          uSurfaceArea: { value: new Vector4() },
        },
      }))
      const mesh = new Mesh(instancedQuads(count, 3), material)
      mesh.frustumCulled = false
      mesh.userData.weatherPart = true
      mesh.raycast = () => {}
      mesh.renderOrder = 3
      this.mist = mesh
      this.object.add(mesh)
    }
  }

  /** Before drawing: follow the camera, advance time, refresh the roof map when needed. */
  prepare(frame: WeatherFrame): void {
    const weather = this.weather
    if (!weather) return
    this.build(frame)
    const camera = frame.camera
    const center = camera.getWorldPosition(new Vector3())
    const kind = weather.kind
    const look = LOOKS[kind]
    const amount = Math.max(0.02, weather.amount)
    if (frame.mode === '2d') {
      const mesh = this.flat
      if (!mesh) return
      const u = mesh.material.uniforms
      const ortho = camera as OrthographicCamera
      const halfW = ortho.isOrthographicCamera ? (ortho.right - ortho.left) / 2 / ortho.zoom : 10
      const halfH = ortho.isOrthographicCamera ? (ortho.top - ortho.bottom) / 2 / ortho.zoom : 6
      u.uView!.value.set(center.x, center.y, halfW, halfH)
      // In front of every sprite, but well past the near plane (2D layer cameras may differ slightly).
      u.uZ!.value = center.z - Math.max((ortho.near ?? 0.1) + 0.5, (ortho.far ?? 100) * 0.005)
      u.uTime!.value = frame.time
      const scale = halfH / 6
      const windX = frame.wind.x * 0.35 * scale
      if (kind === 'mist') {
        u.uVelocity!.value.set(windX + 0.3 * scale, 0)
        u.uSize!.value.set(2.5 * scale, 5 * scale)
        u.uStretch!.value = 0
        u.uWobble!.value = 0.3 * scale
        u.uColor!.value.set(0.9, 0.92, 0.96)
        u.uAlpha!.value = 0.12 * amount
      } else if (look) {
        u.uVelocity!.value.set(windX * look.windK, -look.fall * (weather.fall ?? 1) * scale * (look.stretch > 0 ? 1.4 : 1))
        u.uSize!.value.set(look.size[0] * scale * (look.stretch > 0 ? 3 : 1.6), look.size[1] * scale * (look.stretch > 0 ? 3 : 1.6))
        u.uStretch!.value = look.stretch * 1.6
        u.uWobble!.value = look.wobble * 0.6 * scale
        u.uColor!.value.set(...(kind === 'rain' || kind === 'heavy-rain' ? [0.7, 0.78, 0.92] : look.color))
        u.uAlpha!.value = look.stretch > 0 ? 0.55 : look.alpha
        this.dress(u, look, frame.pixelsPerUnit > 0)
        const size = weather.size ?? 1
        if ((u.uOwn!.value as Vector4).w > 0.5) {
          u.uStretch!.value = 0
          const data = this.pictures!.picture({ file: weather.picture!, columns: weather.columns ?? 1, rows: weather.rows ?? 1 }).data!
          // About a twentieth of the view; small pixel art keeps its own pixels (a big picture is no bigger there).
          const height = frame.pixelsPerUnit > 0 ? Math.min(data.frameHeight / frame.pixelsPerUnit, 0.8 * scale) : 0.6 * scale
          u.uSize!.value.set(height * size * (frame.pixelsPerUnit > 0 ? 1 : 0.6), height * size)
        } else u.uSize!.value.multiplyScalar(size)
      }
      u.uCount!.value = Math.round(this.capacity * amount)
      u.uPixel!.value.set(frame.pixelsPerUnit > 0 ? 1 : 0, Math.max(1, frame.pixelsPerUnit))
      return
    }
    // Roofs and surfaces under the weather.
    const q = WEATHER_QUALITY[frame.quality]
    let surfaceTex: DataTexture | WebGLRenderTarget['texture'] = EMPTY_SURFACE
    let terrainTex: DataTexture = EMPTY_SURFACE
    const area = new Vector4(0, 0, 1, 0)
    if (frame.renderer && frame.scene && q.roofs > 0) {
      if (!this.surface || this.surface.resolution !== q.roofs) {
        this.surface?.dispose()
        this.surface = new SurfaceMap(q.roofs, q.roofArea)
        frame.surfaceDirty = true
      }
      this.surface.update(frame.renderer, frame.scene, center, frame.time, frame.surfaceInterval, frame.heightAt, frame.surfaceDirty)
      surfaceTex = this.surface.target.texture
      terrainTex = this.surface.terrain
      area.copy(this.surface.area)
    } else if (frame.heightAt) {
      // Low quality: no roof map; splashes and the snow line follow the terrain only.
      if (!this.surface || this.surface.resolution !== 1) {
        this.surface?.dispose()
        this.surface = null
      }
    }
    const t = frame.time
    const windK = look?.windK ?? 1
    const setCommon = (mesh: Mesh<InstancedBufferGeometry, ShaderMaterial> | null) => {
      if (!mesh) return
      const u = mesh.material.uniforms
      u.uTime!.value = t
      u.uCenter!.value.copy(center)
      if (u.uScreenH && frame.renderer) u.uScreenH.value = frame.renderer.getDrawingBufferSize(_screen).y
      if (u.uSurface) {
        u.uSurface.value = surfaceTex
        u.uTerrain!.value = terrainTex
        ;(u.uSurfaceArea!.value as Vector4).copy(area)
      }
    }
    if (this.fall && look) {
      setCommon(this.fall)
      const u = this.fall.material.uniforms
      u.uStretch!.value = look.stretch
      u.uAlpha!.value = look.alpha
      this.dress(u, look, frame.pixelsPerUnit > 0)
      u.uVelocity!.value.set(frame.wind.x * windK, -look.fall * (weather.fall ?? 1), frame.wind.z * windK)
      u.uCount!.value = Math.round(this.capacity * amount)
      // The box is lifted a little: more falls ahead and above the camera than below it.
      u.uCenter!.value.y += look.box[1] * 0.12
    }
    for (const mesh of [this.splashes, this.ripples]) {
      if (!mesh) continue
      setCommon(mesh)
      mesh.material.uniforms.uCount!.value = Math.round(mesh.geometry.instanceCount * amount)
      mesh.visible = area.w > 0.5
    }
    if (this.mist) {
      setCommon(this.mist)
      const u = this.mist.material.uniforms
      u.uVelocity!.value.set(frame.wind.x * 0.5 + 0.2, 0.02, frame.wind.z * 0.5 + 0.1)
      u.uCount!.value = Math.round(this.mist.geometry.instanceCount * (kind === 'mist' ? Math.max(0.3, amount) : amount))
      u.uAlpha!.value = kind === 'mist' ? 0.26 + 0.24 * amount : kind === 'dust' ? 0.12 + 0.16 * amount : 0.08 + 0.12 * amount
      // Mist sits on the ground near the camera (terrain or the floor under it).
      const ground = frame.heightAt?.(center.x, center.z) ?? null
      const base = ground ?? center.y - 1.7
      u.uCenter!.value.y = Math.min(center.y + 1, base + (kind === 'mist' ? 0.9 : 2.5))
    }
  }

  dispose(): void {
    this.clear()
    this.surface?.dispose()
    this.surface = null
  }
}

/** For hosts: true when a camera is perspective. */
export function isPerspective(camera: Camera): camera is PerspectiveCamera {
  return (camera as PerspectiveCamera).isPerspectiveCamera === true
}
