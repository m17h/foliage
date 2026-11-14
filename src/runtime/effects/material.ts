/**
 * The particle material: instanced quads that face the camera, stretch along
 * their motion, lie on the ground or stand upright; pictures from the
 * engine's atlas (flipbooks blend between frames); soft edges where they
 * meet the ground; the world fog (additive particles fade out with distance,
 * covering ones melt into the fog color); lit particles take the scene's
 * light color; HDR brightness glows through the post stack's bloom.
 *
 * Pixel art: positions and sizes snap to the art's pixel grid, the picture is
 * sampled once per art pixel with a hard (dithered) edge and gradients keep
 * few colors, so effects in 2D look drawn, never blurry.
 *
 * Instance layout (16 floats): position xyz + size, color rgb + alpha,
 * velocity xyz + rotation, life 0..1, random, ground height, spare.
 */
import {
  ClampToEdgeWrapping,
  Color,
  CustomBlending,
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RGBAFormat,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  UnsignedByteType,
  Vector3,
  Vector4,
  Vector2,
  type Texture,
} from 'three'
import type { BlendMode, ParticleAlign, ParticleShape } from '@shared/effects/format'
import { worldFogUniforms, WORLD_FOG_FUNCTIONS } from '../render/world/fog'
import { ATLAS_COLUMNS, ATLAS_HEIGHT, ATLAS_ROWS, ATLAS_WIDTH, particleAtlas, SHAPE_TILES } from './shapes'

export const INSTANCE_FLOATS = 16

const ALIGN_INDEX: Record<ParticleAlign, number> = { camera: 0, velocity: 1, ground: 2, upright: 3 }

let atlasTexture: DataTexture | null = null

/** The shared particle atlas texture (built on first use). */
export function particleAtlasTexture(): DataTexture {
  if (atlasTexture) return atlasTexture
  const texture = new DataTexture(particleAtlas(), ATLAS_WIDTH, ATLAS_HEIGHT, RGBAFormat, UnsignedByteType)
  texture.flipY = false
  texture.wrapS = ClampToEdgeWrapping
  texture.wrapT = ClampToEdgeWrapping
  texture.magFilter = LinearFilter
  texture.minFilter = LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  atlasTexture = texture
  return texture
}

/**
 * Light that lit particles take (linear RGB), shared by every lit particle
 * material; the effects host sets it once per frame from the scene's lights.
 */
export const effectLighting = { value: new Color(1, 1, 1) }

/**
 * The scene's depth while the effects pass draws (pass.ts): soft particles
 * fade where they meet any surface. `uDepthInfo`: near, far, orthographic,
 * on (0 outside the pass, so particles drawn with the scene ignore it).
 */
export const effectDepth = {
  uSceneDepth: { value: null as Texture | null },
  uDepthInfo: { value: new Vector4(0.1, 1000, 0, 0) },
  uDepthSize: { value: new Vector2(1, 1) },
}

/** GLSL: fades `alpha` where the particle (view depth `viewZ`, size `size`) nears the scene's surface. */
export const SOFT_DEPTH_GLSL = /* glsl */ `
uniform sampler2D uSceneDepth;
uniform vec4 uDepthInfo;
uniform vec2 uDepthSize;
float effectSceneDepth() {
  float d = texture2D( uSceneDepth, gl_FragCoord.xy / uDepthSize ).r;
  if ( uDepthInfo.z > 0.5 ) return uDepthInfo.x + d * ( uDepthInfo.y - uDepthInfo.x );
  float z = d * 2.0 - 1.0;
  return 2.0 * uDepthInfo.x * uDepthInfo.y / ( uDepthInfo.y + uDepthInfo.x - z * ( uDepthInfo.y - uDepthInfo.x ) );
}
float effectSoftDepth( float viewZ, float size ) {
  if ( uDepthInfo.w < 0.5 ) return 1.0;
  float gap = effectSceneDepth() - viewZ;
  return smoothstep( 0.0, 1.0, clamp( gap / max( 0.06, size * 0.5 ), 0.0, 1.0 ) );
}
`

const vertexShader = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 iPos;
attribute vec4 iColor;
attribute vec4 iVel;
attribute vec4 iMisc;
uniform float uStretch;
uniform float uAspect;
uniform vec3 uPixel; // on, art pixels per meter, screen pixels per art pixel (unused)
uniform float uLocal;
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vWorld;
varying float vGround;
varying float vLife;
varying float vRand;
varying float vSizePx;
varying float vSize;
varying float vViewZ;

void main() {
  vec3 center = ( modelMatrix * vec4( iPos.xyz, 1.0 ) ).xyz;
  float size = iPos.w;
  float ppu = uPixel.y;
  if ( uPixel.x > 0.5 ) {
    center = floor( center * ppu + 0.5 ) / ppu;
    size = max( 1.0, floor( size * ppu + 0.5 ) ) / ppu;
  }
  vSizePx = size * ppu;
  vSize = size;
  vec2 c = position.xy;
  float rot = iVel.w;
  float cr = cos( rot );
  float sr = sin( rot );
  vec3 camRight = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
  vec3 camUp = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
  bool ortho = projectionMatrix[ 3 ][ 3 ] == 1.0;
  vec3 toCam = ortho ? vec3( viewMatrix[ 0 ][ 2 ], viewMatrix[ 1 ][ 2 ], viewMatrix[ 2 ][ 2 ] ) : normalize( cameraPosition - center );
  vec3 right;
  vec3 up;
  #if ALIGN == 1
    vec3 vel = uLocal > 0.5 ? mat3( modelMatrix ) * iVel.xyz : iVel.xyz;
    vec3 flatVel = vel - dot( vel, toCam ) * toCam;
    float speed = length( flatVel );
    vec3 dir = speed > 1e-4 ? flatVel / speed : camUp;
    float len = size + length( vel ) * uStretch;
    up = dir * len;
    right = normalize( cross( dir, toCam ) ) * size * uAspect;
  #elif ALIGN == 2
    right = vec3( cr, 0.0, sr ) * size * uAspect;
    up = vec3( sr, 0.0, -cr ) * size; // faces up (right x up = +Y)
  #elif ALIGN == 3
    vec3 side = cross( vec3( 0.0, 1.0, 0.0 ), toCam );
    side = length( side ) > 1e-4 ? normalize( side ) : camRight;
    right = side * size * uAspect;
    up = vec3( 0.0, 1.0, 0.0 ) * size;
  #else
    right = ( camRight * cr + camUp * sr ) * size * uAspect;
    up = ( -camRight * sr + camUp * cr ) * size;
  #endif
  vec3 world = center + right * c.x + up * c.y;
  vWorld = world;
  vUv = c + 0.5;
  vColor = iColor;
  vLife = iMisc.x;
  vRand = iMisc.y;
  vGround = iMisc.z;
  vec4 mvPosition = viewMatrix * vec4( world, 1.0 );
  vViewZ = -mvPosition.z;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`

const fragmentShader = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform sampler2D uAtlas;
uniform vec4 uTile; // first tile, frames, flipbook speed, flicker
uniform float uSoft;
uniform float uLit;
uniform vec3 uLight;
uniform vec3 uOwnLight;
uniform vec3 uPixel;
uniform float uAdditive;
uniform float uNearFade;
uniform float uGlowPixel;
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vWorld;
varying float vGround;
varying float vLife;
varying float vRand;
varying float vSizePx;
varying float vSize;
varying float vViewZ;
${SOFT_DEPTH_GLSL}

vec4 tileSample( float tile, vec2 uv ) {
  vec2 cell = vec2( mod( tile, ${ATLAS_COLUMNS}.0 ), floor( tile / ${ATLAS_COLUMNS}.0 ) );
  vec2 inset = clamp( uv, 0.02, 0.98 );
  vec2 st = ( cell + vec2( inset.x, 1.0 - inset.y ) ) / vec2( ${ATLAS_COLUMNS}.0, ${ATLAS_ROWS}.0 );
  return texture2D( uAtlas, st );
}

float bayer4( vec2 p ) {
  vec2 q = mod( floor( p ), 4.0 );
  float i = q.x + q.y * 4.0;
  // 4x4 Bayer matrix, row by row.
  float m[ 16 ];
  m[ 0 ] = 0.0; m[ 1 ] = 8.0; m[ 2 ] = 2.0; m[ 3 ] = 10.0;
  m[ 4 ] = 12.0; m[ 5 ] = 4.0; m[ 6 ] = 14.0; m[ 7 ] = 6.0;
  m[ 8 ] = 3.0; m[ 9 ] = 11.0; m[ 10 ] = 1.0; m[ 11 ] = 9.0;
  m[ 12 ] = 15.0; m[ 13 ] = 7.0; m[ 14 ] = 13.0; m[ 15 ] = 5.0;
  for ( int k = 0; k < 16; k ++ ) if ( float( k ) == i ) return ( m[ k ] + 0.5 ) / 16.0;
  return 0.5;
}

void main() {
  vec2 uv = vUv;
  bool pixel = uPixel.x > 0.5;
  if ( pixel ) {
    float n = max( 1.0, floor( vSizePx + 0.5 ) );
    uv = ( floor( uv * n ) + 0.5 ) / n;
    // Tiny particles (1-3 art pixels) read their picture near its middle, so they never vanish.
    uv = 0.5 + ( uv - 0.5 ) * clamp( ( n - 1.0 ) / max( n, 1.0 ), 0.0, 1.0 ) * min( 1.0, n / 4.0 );
  }
  float frames = uTile.y;
  vec4 tex;
  if ( frames > 1.0 ) {
    float f = fract( vLife * uTile.z + vRand ) * frames;
    float f0 = floor( f );
    float f1 = mod( f0 + 1.0, frames );
    vec4 a = tileSample( uTile.x + f0, uv );
    vec4 b = tileSample( uTile.x + f1, uv );
    tex = pixel ? a : mix( a, b, fract( f ) );
  } else {
    tex = tileSample( uTile.x, uv );
  }
  float alpha = tex.a * vColor.a;
  vec3 color = tex.rgb * vColor.rgb;
  if ( uLit > 0.5 ) color *= uLight + uOwnLight;
  if ( uTile.w > 0.0 ) {
    float tw = sin( vLife * 90.0 + vRand * 40.0 ) * 0.5 + 0.5;
    alpha *= 1.0 - uTile.w * step( 0.45, tw );
  }
  // Soft where it meets the ground.
  // Big particles need a longer fade, or their cut through the ground shows.
  if ( uSoft > 0.0 ) alpha *= smoothstep( 0.0, 1.0, clamp( ( vWorld.y - vGround ) / max( uSoft, vSize * 0.3 ), 0.0, 1.0 ) );
  // Soft against every surface (the effects pass gives the scene's depth).
  if ( !pixel ) alpha *= effectSoftDepth( vViewZ, vSize );
  // Fade out right in front of a perspective camera.
  if ( uNearFade > 0.0 && !isOrthographic ) alpha *= smoothstep( 0.1, uNearFade, distance( vWorld, cameraPosition ) );
  if ( pixel ) {
    // Hard edge on the art's pixel grid: crisp, never blurred. Fading particles thin out in a coarse
    // 2x2 pattern (not a fine checkerboard), and only near the end of their fade.
    vec2 cellPos = floor( vWorld.xy * uPixel.y * 0.5 ) + floor( vWorld.z * uPixel.y ) * 7.0;
    float threshold = 0.3 + 0.25 * bayer4( cellPos );
    float a = sqrt( alpha );
    if ( uGlowPixel > 0.5 ) {
      // Glowing pixel art: a solid bright core, then a dithered halo in a darker shade (no blur).
      float halo = 0.22 + 0.22 * bayer4( floor( vWorld.xy * uPixel.y ) );
      if ( a > 0.7 ) alpha = 1.0;
      else if ( a > halo ) { alpha = 1.0; color *= 0.42; }
      else alpha = 0.0;
    } else alpha = a > threshold + 0.1 ? 1.0 : 0.0;
  }
  if ( alpha < 0.002 ) discard;
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      vec3 fogRay = vFogWorld - cameraPosition;
      float fogDist = length( fogRay );
      vec3 fogDir = fogRay / max( fogDist, 1e-4 );
      float fogFactor = 1.0 - exp( - worldFogDepth( cameraPosition, fogDir, fogDist, fogDensity, worldFogParams ) );
      vec3 fogTint = worldFogTint( fogColor, fogDir, worldFogSun, worldFogRayleigh, worldFogMie );
    #else
      float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
      vec3 fogTint = fogColor;
    #endif
    if ( uAdditive > 0.5 ) color *= 1.0 - fogFactor;
    else color = mix( color, fogTint, fogFactor );
  #endif
  // Premultiplied: additive adds color only; covering particles also hide what is behind.
  gl_FragColor = vec4( color, alpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // Premultiplied after encoding: additive adds color only; covering particles also hide what is behind.
  gl_FragColor = vec4( gl_FragColor.rgb * alpha, uAdditive > 0.5 ? 0.0 : alpha );
}
`

export interface ParticleMaterialOptions {
  shape: ParticleShape
  blend: BlendMode
  align: ParticleAlign
  stretch: number
  aspect: number
  lit: boolean
  soft: number
  frames: number
  flicker: number
  /** Pixel art: art pixels per meter (0 smooth). */
  pixelsPerUnit: number
  local: boolean
}

export function createParticleMaterial(options: ParticleMaterialOptions): ShaderMaterial {
  const tile = SHAPE_TILES[options.shape]
  const uniforms = UniformsUtils.merge([UniformsLib.fog])
  Object.assign(uniforms, {
    uAtlas: { value: particleAtlasTexture() },
    uTile: { value: new Vector4(tile.tile, tile.frames, Math.max(0.0001, options.frames), options.flicker) },
    uStretch: { value: options.stretch },
    uAspect: { value: options.aspect },
    uSoft: { value: options.soft },
    uLit: { value: options.lit ? 1 : 0 },
    uLight: effectLighting,
    uOwnLight: { value: new Vector3() },
    uPixel: { value: new Vector3(options.pixelsPerUnit > 0 ? 1 : 0, Math.max(1, options.pixelsPerUnit), 1) },
    // Pixel art draws solid pixels on its grid; additive ones add light (2D layers composite premultiplied color).
    uAdditive: { value: options.blend === 'add' ? 1 : 0 },
    uNearFade: { value: options.pixelsPerUnit > 0 ? 0 : 0.6 },
    uGlowPixel: { value: options.pixelsPerUnit > 0 && options.blend === 'add' && (options.shape === 'glow' || options.shape === 'spark' || options.shape === 'star') ? 1 : 0 },
    uLocal: { value: options.local ? 1 : 0 },
    ...worldFogUniforms,
    ...effectDepth,
  })
  const material = new ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    defines: { ALIGN: ALIGN_INDEX[options.align] },
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: true,
  })
  material.blending = CustomBlending
  material.blendSrc = OneFactor
  material.blendDst = options.blend === 'add' ? OneFactor : OneMinusSrcAlphaFactor
  material.blendSrcAlpha = OneFactor
  material.blendDstAlpha = OneMinusSrcAlphaFactor
  // Sharp pixel art samples the atlas without mipmap blur.
  if (options.pixelsPerUnit > 0) material.uniforms.uAtlas!.value = pixelAtlasTexture()
  return material
}

let pixelTexture: DataTexture | null = null

/** The same atlas, sampled without filtering (pixel art). */
function pixelAtlasTexture(): DataTexture {
  if (pixelTexture) return pixelTexture
  const texture = new DataTexture(particleAtlas(), ATLAS_WIDTH, ATLAS_HEIGHT, RGBAFormat, UnsignedByteType)
  texture.flipY = false
  texture.magFilter = LinearFilter
  texture.minFilter = LinearFilter
  texture.generateMipmaps = false
  texture.needsUpdate = true
  pixelTexture = texture
  return texture
}

/** Ribbons (trails): plain vertex colors with alpha, same blending and fog rules. */
const ribbonVertex = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 color4;
varying vec4 vColor;
varying vec3 vWorld;
void main() {
  vColor = color4;
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vWorld = world.xyz;
  vec4 mvPosition = viewMatrix * world;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`

const ribbonFragment = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uAdditive;
varying vec4 vColor;
varying vec3 vWorld;
void main() {
  vec3 color = vColor.rgb;
  float alpha = vColor.a;
  if ( alpha < 0.002 ) discard;
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      vec3 fogRay = vFogWorld - cameraPosition;
      float fogDist = length( fogRay );
      vec3 fogDir = fogRay / max( fogDist, 1e-4 );
      float fogFactor = 1.0 - exp( - worldFogDepth( cameraPosition, fogDir, fogDist, fogDensity, worldFogParams ) );
      vec3 fogTint = worldFogTint( fogColor, fogDir, worldFogSun, worldFogRayleigh, worldFogMie );
    #else
      float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
      vec3 fogTint = fogColor;
    #endif
    if ( uAdditive > 0.5 ) color *= 1.0 - fogFactor;
    else color = mix( color, fogTint, fogFactor );
  #endif
  gl_FragColor = vec4( color, alpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // Premultiplied after encoding: additive adds color only; covering particles also hide what is behind.
  gl_FragColor = vec4( gl_FragColor.rgb * alpha, uAdditive > 0.5 ? 0.0 : alpha );
}
`

export function createRibbonMaterial(blend: BlendMode): ShaderMaterial {
  const uniforms = UniformsUtils.merge([UniformsLib.fog])
  Object.assign(uniforms, { uAdditive: { value: blend === 'add' ? 1 : 0 }, ...worldFogUniforms })
  // Double-sided: a ribbon's winding depends on which side the camera sees it from.
  const material = new ShaderMaterial({ uniforms, vertexShader: ribbonVertex, fragmentShader: ribbonFragment, transparent: true, depthWrite: false, fog: true, side: DoubleSide })
  material.blending = CustomBlending
  material.blendSrc = OneFactor
  material.blendDst = blend === 'add' ? OneFactor : OneMinusSrcAlphaFactor
  material.blendSrcAlpha = OneFactor
  material.blendDstAlpha = OneMinusSrcAlphaFactor
  return material
}

export { WORLD_FOG_FUNCTIONS }
