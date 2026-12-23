/**
 * The particle material: instanced quads that face the camera, stretch along
 * their motion, lie on the ground or stand upright; pictures from the
 * engine's atlas (flipbooks blend between frames) or the project's own
 * (`render.picture`, a texture each: runtime/effects/pictures.ts); soft edges where they
 * meet the ground; the world fog (additive particles fade out with distance,
 * covering ones melt into the fog color); lit particles take the scene's
 * light color; HDR brightness glows through the post stack's bloom.
 *
 * Pixel art: positions and sizes snap to the art's pixel grid, the picture is
 * sampled once per art pixel with a hard (dithered) edge and gradients keep
 * few colors, so effects in 2D look drawn, never blurry. Seen by a 2D
 * (orthographic) camera, every art pixel of the world's grid reads the
 * picture at its middle, so turned particles are redrawn in upright pixels
 * (never a rotated grid) and line up with the sprites around them. Project
 * pictures (`render.picture`) show one picture pixel per art pixel, grow in
 * whole steps and turn in quarter turns; `pixel.palette` snaps every color.
 *
 * Instance layout (16 floats): position xyz + size, color rgb + alpha,
 * velocity xyz + rotation, life 0..1, random, ground height, seconds lived.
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
import { MAX_LOCK_COLORS, paletteUniform } from './pictures'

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
uniform highp int uAlign; // which way particles face (ALIGN_INDEX); a value, so that all of them share a shader
#ifdef PICTURE
uniform vec4 uPicSize; // frame width px, frame height px, reference size (m), unused
#endif
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vWorld;
varying float vGround;
varying float vLife;
varying float vRand;
varying float vAge;
varying vec2 vSizePx;
varying float vSize;
varying float vViewZ;
varying vec3 vCenter;
varying vec3 vRight;
varying vec3 vUp;

#define QUARTER_TURN 1.5707963267948966

// Art pixels a picture side takes at relative size s: whole multiples growing, whole pixels shrinking (picture.ts pixelSpan).
float pixelSpan( float pixels, float s ) {
  return s >= 1.0 ? pixels * max( 1.0, floor( s + 0.5 ) ) : max( 1.0, floor( pixels * s + 0.5 ) );
}

void main() {
  vec3 center = ( modelMatrix * vec4( iPos.xyz, 1.0 ) ).xyz;
  float size = iPos.w;
  float ppu = uPixel.y;
  bool pixel = uPixel.x > 0.5;
  float rot = iVel.w;
  // Width and height of the quad (meters).
  float w = size * uAspect;
  float h = size;
  #ifdef PICTURE
    w *= uPicSize.x / max( uPicSize.y, 1.0 );
    if ( pixel ) {
      // One picture pixel is one art pixel; sizes change in whole steps; quarter turns only.
      float rel = size / max( uPicSize.z, 1e-6 );
      w = pixelSpan( uPicSize.x, rel * uAspect ) / ppu;
      h = pixelSpan( uPicSize.y, rel ) / ppu;
      rot = floor( rot / QUARTER_TURN + 0.5 ) * QUARTER_TURN;
    }
  #else
    if ( pixel ) {
      w = max( 1.0, floor( w * ppu + 0.5 ) ) / ppu;
      h = max( 1.0, floor( h * ppu + 0.5 ) ) / ppu;
    }
  #endif
  if ( pixel ) {
    // Edges on the art's pixel grid: odd sizes center on the middle of a pixel.
    float turned = mod( floor( rot / QUARTER_TURN + 0.5 ), 2.0 );
    vec2 halfPx = ( turned > 0.5 ? vec2( h, w ) : vec2( w, h ) ) * ppu * 0.5;
    center.xy = ( floor( center.xy * ppu - halfPx + 0.5 ) + halfPx ) / ppu;
    center.z = floor( center.z * ppu + 0.5 ) / ppu;
  }
  vSizePx = vec2( w, h ) * ppu;
  vSize = max( w, h );
  vec2 c = position.xy;
  float cr = cos( rot );
  float sr = sin( rot );
  vec3 camRight = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
  vec3 camUp = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
  bool ortho = projectionMatrix[ 3 ][ 3 ] == 1.0;
  vec3 toCam = ortho ? vec3( viewMatrix[ 0 ][ 2 ], viewMatrix[ 1 ][ 2 ], viewMatrix[ 2 ][ 2 ] ) : normalize( cameraPosition - center );
  vec3 right;
  vec3 up;
  if ( uAlign == 1 ) {
    vec3 vel = uLocal > 0.5 ? mat3( modelMatrix ) * iVel.xyz : iVel.xyz;
    vec3 flatVel = vel - dot( vel, toCam ) * toCam;
    float speed = length( flatVel );
    vec3 dir = speed > 1e-4 ? flatVel / speed : camUp;
    float len = h + length( vel ) * uStretch;
    up = dir * len;
    right = normalize( cross( dir, toCam ) ) * w;
  } else if ( uAlign == 2 ) {
    right = vec3( cr, 0.0, sr ) * w;
    up = vec3( sr, 0.0, -cr ) * h; // faces up (right x up = +Y)
  } else if ( uAlign == 3 ) {
    vec3 side = cross( vec3( 0.0, 1.0, 0.0 ), toCam );
    side = length( side ) > 1e-4 ? normalize( side ) : camRight;
    right = side * w;
    up = vec3( 0.0, 1.0, 0.0 ) * h;
  } else {
    right = ( camRight * cr + camUp * sr ) * w;
    up = ( -camRight * sr + camUp * cr ) * h;
  }
  // Pixel art seen by a 2D camera samples the picture on the world's pixel grid (fragment shader), so the quad
  // grows by an art pixel each way: whole pixels at its edges are drawn whole, turned or not.
  vec2 grow = vec2( 1.0 );
  if ( uAlign != 2 && pixel && ortho ) grow = 1.0 + 2.0 / max( vec2( length( right ), length( up ) ) * ppu, vec2( 1e-3 ) );
  vec3 world = center + right * c.x * grow.x + up * c.y * grow.y;
  vWorld = world;
  vCenter = center;
  vRight = right;
  vUp = up;
  vUv = c * grow + 0.5;
  vColor = iColor;
  vLife = iMisc.x;
  vRand = iMisc.y;
  vGround = iMisc.z;
  vAge = iMisc.w;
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
uniform highp int uAlign;
uniform float uAdditive;
uniform float uNearFade;
uniform float uGlowPixel;
uniform float uBright;
#ifdef PICTURE
uniform sampler2D uPicture;
uniform vec4 uPicGrid; // columns, rows, frames used, play (0 over life, 1 random frame, 2 frames per second)
uniform vec4 uPicAnim; // frames per second, loop, plays per life, tint
uniform vec4 uPicSize; // frame width px, frame height px, reference size (m), unused
#endif
#ifdef PALETTE
uniform vec3 uPalette[ ${MAX_LOCK_COLORS} ]; // OKLab
uniform int uPaletteCount;
#endif
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vWorld;
varying float vGround;
varying float vLife;
varying float vRand;
varying float vAge;
varying vec2 vSizePx;
varying float vSize;
varying float vViewZ;
varying vec3 vCenter;
varying vec3 vRight;
varying vec3 vUp;
${SOFT_DEPTH_GLSL}

#ifdef OWN_SHADER
// The part's own shader (render.glsl).
OWN_GLSL
#endif

vec4 tileSample( float tile, vec2 uv ) {
  vec2 cell = vec2( mod( tile, ${ATLAS_COLUMNS}.0 ), floor( tile / ${ATLAS_COLUMNS}.0 ) );
  vec2 inset = clamp( uv, 0.02, 0.98 );
  vec2 st = ( cell + vec2( inset.x, 1.0 - inset.y ) ) / vec2( ${ATLAS_COLUMNS}.0, ${ATLAS_ROWS}.0 );
  return texture2D( uAtlas, st );
}

#ifdef PICTURE
// The frame a particle shows (shared/effects/picture.ts pictureFrame computes the same).
float pictureFrame() {
  float n = uPicGrid.z;
  if ( n <= 1.0 ) return 0.0;
  if ( uPicGrid.w > 1.5 ) {
    float step = floor( max( vAge, 0.0 ) * uPicAnim.x );
    if ( uPicAnim.y > 0.5 ) return mod( step + floor( vRand * n ), n );
    return min( n - 1.0, step );
  }
  if ( uPicGrid.w > 0.5 ) return min( n - 1.0, floor( vRand * n ) );
  if ( uPicAnim.z <= 1.0 && vLife >= 1.0 ) return n - 1.0;
  float t = max( vLife, 0.0 ) * max( 0.0001, uPicAnim.z );
  return min( n - 1.0, floor( fract( t ) * n ) );
}

vec4 pictureSample( vec2 uv ) {
  float f = pictureFrame();
  vec2 cell = vec2( mod( f, uPicGrid.x ), floor( f / uPicGrid.x ) );
  vec2 inset = clamp( uv, 0.5 / uPicSize.xy, 1.0 - 0.5 / uPicSize.xy );
  return texture2D( uPicture, ( cell + vec2( inset.x, 1.0 - inset.y ) ) / uPicGrid.xy );
}
#endif

#ifdef PALETTE
// OKLab (a perceptual color space: the nearest palette color is the one that looks nearest).
vec3 toOklab( vec3 c ) {
  c = max( c, vec3( 0.0 ) );
  float l = pow( 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b, 1.0 / 3.0 );
  float m = pow( 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b, 1.0 / 3.0 );
  float s = pow( 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b, 1.0 / 3.0 );
  return vec3( 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s );
}
vec3 fromOklab( vec3 lab ) {
  float l = lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z;
  float m = lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z;
  float s = lab.x - 0.0894841775 * lab.y - 1.291485548 * lab.z;
  l = l * l * l;
  m = m * m * m;
  s = s * s * s;
  return vec3( 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s );
}
// The nearest palette color (palette in OKLab).
vec3 paletteLock( vec3 c ) {
  if ( uPaletteCount <= 0 ) return c;
  vec3 lab = toOklab( c );
  float best = 1e9;
  vec3 pick = lab;
  for ( int i = 0; i < ${MAX_LOCK_COLORS}; i ++ ) {
    if ( i >= uPaletteCount ) break;
    vec3 d = lab - uPalette[ i ];
    float e = dot( d, d );
    if ( e < best ) {
      best = e;
      pick = uPalette[ i ];
    }
  }
  return fromOklab( pick );
}
#endif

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
  bool onGrid = false;
  if ( uAlign != 2 && pixel && isOrthographic ) {
    // Pixel art in 2D: each pixel of the world's art grid reads the picture at its middle, so a turned or
    // stretched particle is redrawn in upright pixels (never a rotated grid) and lines up with sprites.
    vec2 cellCenter = ( floor( vWorld.xy * uPixel.y ) + 0.5 ) / uPixel.y;
    vec3 d = vec3( cellCenter, vWorld.z ) - vCenter;
    uv = vec2( dot( d, vRight ) / max( dot( vRight, vRight ), 1e-12 ), dot( d, vUp ) / max( dot( vUp, vUp ), 1e-12 ) ) + 0.5;
    if ( uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 ) discard;
    onGrid = true;
  }
  if ( pixel && !onGrid ) {
    vec2 n = max( vec2( 1.0 ), floor( vSizePx + 0.5 ) );
    uv = ( floor( uv * n ) + 0.5 ) / n;
  }
  vec4 tex;
  vec3 color;
  #ifdef OWN_SHADER
    tex = particle( uv, vLife, vRand, vAge );
    color = tex.rgb * vColor.rgb;
  #elif defined( PICTURE )
    tex = pictureSample( uv );
    // Tinted: the picture takes the color over life; else its own colors (brightness still applies).
    color = uPicAnim.w > 0.5 ? tex.rgb * vColor.rgb : tex.rgb * uBright;
  #else
    if ( pixel ) {
      // Tiny particles (1-3 art pixels) read their picture near its middle, so they never vanish.
      vec2 n = max( vec2( 1.0 ), floor( vSizePx + 0.5 ) );
      uv = 0.5 + ( uv - 0.5 ) * clamp( ( n - 1.0 ) / max( n, vec2( 1.0 ) ), 0.0, 1.0 ) * min( vec2( 1.0 ), n / 4.0 );
    }
    float frames = uTile.y;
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
    color = tex.rgb * vColor.rgb;
  #endif
  float alpha = tex.a * vColor.a;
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
    #ifdef PALETTE
      #ifdef PICTURE
        if ( uPicAnim.w > 0.5 ) color = paletteLock( color );
      #else
        color = paletteLock( color );
      #endif
    #endif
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
  /** The part draws a picture of the project (`render.picture`): set it with `setParticlePicture` once loaded. */
  picture?: boolean
  /** A shader of the part's own (`render.glsl`) instead of the shape. */
  glsl?: string
  /** Pixel art snaps every color to a palette (`pixel.palette`): set it with `setParticlePalette`. */
  palette?: boolean
  /** Its brightness (pictures that keep their own colors are multiplied by it). */
  brightness?: number
  /**
   * Exact colors, like unlit sprites (pixel art with a palette, or showing a
   * picture's own colors): not tone mapped, and glowing parts cover instead of
   * adding, so what is drawn is exactly the palette's or the picture's colors.
   */
  exact?: boolean
}

let blankTexture: DataTexture | null = null
/** A see-through pixel: what a picture shows until it has loaded. */
function blank(): DataTexture {
  if (blankTexture) return blankTexture
  blankTexture = new DataTexture(new Uint8Array(4), 1, 1, RGBAFormat, UnsignedByteType)
  blankTexture.needsUpdate = true
  return blankTexture
}

/** How a part plays its picture (from `render.picture` and the loaded file). */
export interface PictureSettings {
  texture: Texture | null
  columns: number
  rows: number
  /** Frames used. */
  frames: number
  frameWidth: number
  frameHeight: number
  /** 0 over life, 1 one random frame, 2 frames per second. */
  play: number
  fps: number
  loop: boolean
  /** Plays per life (render.frames). */
  repeats: number
  tint: boolean
  /** Particle size (meters) at which the picture shows at its own pixel size in pixel art. */
  referenceSize: number
}

export function setParticlePicture(material: ShaderMaterial, p: PictureSettings): void {
  const u = material.uniforms
  if (!u.uPicture) return
  u.uPicture.value = p.texture ?? blank()
  ;(u.uPicGrid!.value as Vector4).set(p.columns, p.rows, Math.max(1, p.frames), p.play)
  ;(u.uPicAnim!.value as Vector4).set(p.fps, p.loop ? 1 : 0, Math.max(0.0001, p.repeats), p.tint ? 1 : 0)
  ;(u.uPicSize!.value as Vector4).set(Math.max(1, p.frameWidth), Math.max(1, p.frameHeight), Math.max(1e-6, p.referenceSize), 0)
}

/** The palette pixel-art colors snap to (null: none). */
export function setParticlePalette(material: ShaderMaterial, colors: readonly string[] | null): void {
  const u = material.uniforms
  if (!u.uPalette) return
  const { values, count } = paletteUniform(colors, u.uPalette.value as Float32Array<ArrayBuffer>)
  u.uPalette.value = values
  u.uPaletteCount!.value = count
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
    uAdditive: { value: options.blend === 'add' && !options.exact ? 1 : 0 },
    uNearFade: { value: options.pixelsPerUnit > 0 ? 0 : 0.6 },
    uGlowPixel: { value: options.pixelsPerUnit > 0 && options.blend === 'add' && (options.shape === 'glow' || options.shape === 'spark' || options.shape === 'star') ? 1 : 0 },
    uLocal: { value: options.local ? 1 : 0 },
    uAlign: { value: ALIGN_INDEX[options.align] },
    uBright: { value: options.brightness ?? 1 },
    ...worldFogUniforms,
    ...effectDepth,
  })
  const defines: Record<string, number> = {}
  if (options.glsl) {
    defines.OWN_SHADER = 1
    uniforms.uGlowPixel!.value = 0
  } else if (options.picture) {
    defines.PICTURE = 1
    Object.assign(uniforms, {
      uPicture: { value: blank() },
      uPicGrid: { value: new Vector4(1, 1, 1, 0) },
      uPicAnim: { value: new Vector4(12, 1, 1, 0) },
      uPicSize: { value: new Vector4(16, 16, 1, 0) },
    })
    uniforms.uGlowPixel!.value = 0
  }
  if (options.palette) {
    defines.PALETTE = 1
    Object.assign(uniforms, { uPalette: { value: new Float32Array(MAX_LOCK_COLORS * 3) }, uPaletteCount: { value: 0 } })
  }
  const material = new ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader: options.glsl ? fragmentShader.replace('OWN_GLSL', () => options.glsl!) : fragmentShader,
    defines,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: true,
  })
  material.blending = CustomBlending
  material.blendSrc = OneFactor
  material.blendDst = options.blend === 'add' && !options.exact ? OneFactor : OneMinusSrcAlphaFactor
  material.blendSrcAlpha = OneFactor
  material.blendDstAlpha = OneMinusSrcAlphaFactor
  if (options.exact) material.toneMapped = false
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

/**
 * Strips (beams and object trails, smooth): like ribbons, plus `edge` across the strip (-1..1). The middle
 * `1 / (1 + glow)` of the half width is the core, brightest and lighter at its center (hot core to cool
 * edge); the rest is a soft glow fading out (bloom takes it further in 3D).
 */
const stripVertex = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
attribute vec4 color4;
attribute float edge;
varying vec4 vColor;
varying vec3 vWorld;
varying float vEdge;
void main() {
  vColor = color4;
  vEdge = edge;
  vec4 world = modelMatrix * vec4( position, 1.0 );
  vWorld = world.xyz;
  vec4 mvPosition = viewMatrix * world;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`

const stripFragment = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
uniform float uAdditive;
uniform float uGlow;
varying vec4 vColor;
varying vec3 vWorld;
varying float vEdge;
void main() {
  float e = abs( vEdge );
  float core = 1.0 / ( 1.0 + uGlow );
  float hot = 1.0 - smoothstep( 0.0, core, e );
  float shape;
  if ( e <= core ) shape = 1.0 - smoothstep( core * 0.7, core, e ) * ( uGlow > 0.0 ? 0.35 : 1.0 );
  else {
    float g = 1.0 - ( e - core ) / max( 1.0 - core, 1e-3 );
    shape = 0.65 * g * g;
  }
  vec3 color = vColor.rgb * ( 1.0 + hot * 0.6 ) + hot * 0.2 * vec3( max( vColor.r, max( vColor.g, vColor.b ) ) );
  float alpha = vColor.a * shape;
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
  gl_FragColor = vec4( gl_FragColor.rgb * alpha, uAdditive > 0.5 ? 0.0 : alpha );
}
`

/** Beams and object trails drawn smooth (3D, smooth 2D): a soft-edged strip with a glow of `glow` times the core's width. */
export function createStripMaterial(blend: BlendMode, glow: number): ShaderMaterial {
  const uniforms = UniformsUtils.merge([UniformsLib.fog])
  Object.assign(uniforms, { uAdditive: { value: blend === 'add' ? 1 : 0 }, uGlow: { value: Math.max(0, glow) }, ...worldFogUniforms })
  const material = new ShaderMaterial({ uniforms, vertexShader: stripVertex, fragmentShader: stripFragment, transparent: true, depthWrite: false, fog: true, side: DoubleSide })
  material.blending = CustomBlending
  material.blendSrc = OneFactor
  material.blendDst = blend === 'add' ? OneFactor : OneMinusSrcAlphaFactor
  material.blendSrcAlpha = OneFactor
  material.blendDstAlpha = OneMinusSrcAlphaFactor
  return material
}

export { WORLD_FOG_FUNCTIONS }
