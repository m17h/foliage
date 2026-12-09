/**
 * A sprite's `dissolve` on the GPU: every sprite's geometry carries two
 * small attributes (amount, edge width, pattern and grain; the edge color and
 * the frame's size in pixels), and every material a sprite is drawn with
 * reads them: the sheet's own materials (patched here) and the 2D layer
 * compositor's (layers2d/shaders.ts includes the chunks below). An amount of
 * 0 changes nothing, so sprites that never dissolve look exactly as before.
 *
 * Which pixel goes when is `dissolveThreshold` of shared/sprite-dissolve.ts,
 * written again here in GLSL bit for bit (the same integer hash), so pixels
 * a picture effect sends flying (`entity.breakApart`) are the ones the
 * sprite loses at that moment.
 */
import { Color, type BufferAttribute, type BufferGeometry, type Material } from 'three'
import { DEFAULT_DISSOLVE, dissolveGrain, dissolvePatternIndex, type SpriteDissolve } from '@shared/sprite-dissolve'

/** Vertex declarations (attributes and what the fragment reads). */
export const DISSOLVE_VERTEX_PARS = /* glsl */ `
attribute vec4 dissolve;
attribute vec4 dissolveEdge;
varying vec4 vDissolve;
varying vec4 vDissolveEdge;
varying vec2 vDissolveAt;
`

/** In the vertex main (needs `position`: the sprite's unit quad). */
export const DISSOLVE_VERTEX = /* glsl */ `
vDissolve = dissolve;
vDissolveEdge = dissolveEdge;
vDissolveAt = position.xy + 0.5;
`

/**
 * Fragment declarations and functions: `dissolveEdgeMix()` discards a pixel that is gone and says how much
 * edge color the pixel takes (0 or 1); `dissolveEdgeMixAt( at )` does it for a place on the art (0..1;
 * swaying sprites, sway.ts); `vDissolve.x` is the amount (outlines and shadows fade with it).
 */
export const DISSOLVE_FRAGMENT = /* glsl */ `
varying vec4 vDissolve;
varying vec4 vDissolveEdge;
varying vec2 vDissolveAt;
float dissolveHash( vec2 p ) {
  uint h = uint( int( p.x ) ) * 1664525u + uint( int( p.y ) ) * 1013904223u + 374761393u;
  h ^= h >> 15u;
  h *= 0x85ebca6bu;
  h ^= h >> 13u;
  h *= 0xc2b2ae35u;
  h ^= h >> 16u;
  return float( h >> 8u ) / 16777216.0;
}
float dissolveBlob( vec2 c, float g ) {
  vec2 f = c / g;
  vec2 i = floor( f );
  vec2 t = f - i;
  t = t * t * ( 3.0 - 2.0 * t );
  float a = dissolveHash( i );
  float b = dissolveHash( i + vec2( 1.0, 0.0 ) );
  float c2 = dissolveHash( i + vec2( 0.0, 1.0 ) );
  float d = dissolveHash( i + vec2( 1.0, 1.0 ) );
  return a + ( b - a ) * t.x + ( c2 - a ) * t.y + ( a - b - c2 + d ) * t.x * t.y;
}
float dissolveBayer( vec2 g ) {
  int i = int( mod( g.y, 4.0 ) ) * 4 + int( mod( g.x, 4.0 ) );
  const float m[ 16 ] = float[ 16 ]( 0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0 );
  return m[ i ];
}
float dissolveThresholdAt( vec2 at ) {
  float packed = vDissolveEdge.w;
  float w = floor( packed / 4096.0 );
  vec2 size = max( vec2( w, packed - w * 4096.0 ), vec2( 1.0 ) );
  vec2 px = floor( clamp( at, 0.0, 0.99999 ) * size );
  float grain = vDissolve.w;
  float pattern = vDissolve.z;
  vec2 c = px + 0.5;
  float n = grain > 1.5 ? dissolveBlob( c, grain ) : dissolveHash( px );
  float t = n;
  if ( pattern > 0.5 && pattern < 1.5 ) {
    vec2 g = grain > 1.5 ? floor( px / grain ) : px;
    t = ( dissolveBayer( g ) + dissolveHash( g ) ) / 16.0;
  } else if ( pattern > 1.5 && pattern < 2.5 ) {
    t = ( c.y / size.y ) * 0.86 + n * 0.14;
  } else if ( pattern > 2.5 ) {
    t = ( 1.0 - c.y / size.y ) * 0.86 + n * 0.14;
  }
  return clamp( t, 0.0, 0.9999 ) * 0.98 + 0.01;
}
float dissolveEdgeMixAt( vec2 at ) {
  float amount = vDissolve.x;
  if ( amount <= 0.0 ) return 0.0;
  if ( amount >= 1.0 ) discard;
  float t = dissolveThresholdAt( at );
  if ( t <= amount ) discard;
  return t <= amount + vDissolve.y ? 1.0 : 0.0;
}
float dissolveEdgeMix() {
  return dissolveEdgeMixAt( vDissolveAt );
}
`

/** Adds dissolve to a sheet's material (MeshBasicMaterial or MeshStandardMaterial), keeping what it already does. */
export function addSpriteDissolve(material: Material, lit: boolean): void {
  const before = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer)
    shader.vertexShader = DISSOLVE_VERTEX_PARS + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${DISSOLVE_VERTEX}`)
    let fragment = DISSOLVE_FRAGMENT + shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\nfloat dissolveEdge = dissolveEdgeMix();\ndiffuseColor.rgb = mix( diffuseColor.rgb, vDissolveEdge.rgb, dissolveEdge );')
    // Lit sprites: the edge shines whatever the light.
    if (lit) fragment = fragment.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vDissolveEdge.rgb * dissolveEdge;')
    shader.fragmentShader = fragment
  }
  material.customProgramCacheKey = () => `${key}|dissolve`
}

/** The two attributes every sprite geometry carries (amount 0: drawn as it is). */
export function addDissolveAttributes(geometry: BufferGeometry, make: (size: number) => BufferAttribute): void {
  geometry.setAttribute('dissolve', make(4))
  geometry.setAttribute('dissolveEdge', make(4))
}

const _color = new Color()

/** A key for what was last written (rewrite only when something changed). */
export function dissolveKey(d: SpriteDissolve | undefined, width: number, height: number, smooth: boolean): string {
  if (!d || !(d.amount > 0)) return ''
  return `${d.amount}|${d.edgeColor}|${d.edgeWidth}|${d.pattern}|${width}|${height}|${smooth}`
}

/** Writes a sprite's dissolve into its geometry's attributes for a frame of `width` x `height` pixels. */
export function writeDissolve(geometry: BufferGeometry, d: SpriteDissolve | undefined, width: number, height: number, smooth: boolean): void {
  const a = geometry.getAttribute('dissolve') as BufferAttribute | undefined
  const b = geometry.getAttribute('dissolveEdge') as BufferAttribute | undefined
  if (!a || !b) return
  const s = d ?? DEFAULT_DISSOLVE
  const amount = Math.min(1, Math.max(0, s.amount))
  const w = Math.max(1, Math.min(4095, Math.round(width)))
  const h = Math.max(1, Math.min(4095, Math.round(height)))
  // Vertex colors are linear; `set` converts the sRGB hex.
  _color.set(s.edgeColor)
  const grain = dissolveGrain(w, h, smooth)
  const aa = a.array as Float32Array
  const bb = b.array as Float32Array
  for (let i = 0; i < 4; i++) {
    aa[i * 4] = amount
    aa[i * 4 + 1] = s.edgeWidth
    aa[i * 4 + 2] = dissolvePatternIndex(s.pattern)
    aa[i * 4 + 3] = grain
    bb[i * 4] = _color.r
    bb[i * 4 + 1] = _color.g
    bb[i * 4 + 2] = _color.b
    bb[i * 4 + 3] = w * 4096 + h
  }
  a.needsUpdate = true
  b.needsUpdate = true
}
