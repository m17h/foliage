/**
 * Sway on the GPU (a sprite's `sway`, plant tiles of maps with `sway`; see
 * shared/sway.ts). Geometry carries three small attributes per vertex:
 *
 *   sway        x: how far the art's far end moves (art pixels, + right),
 *               y: up and down (bobbing, art pixels), z: mode (anchor 1
 *               bottom, 2 top, 3 whole; +4 smooth art; 0 not swaying),
 *               w: the art's size in pixels (width * 4096 + height)
 *   swayRect    texture coordinates of the art's left, bottom, right and top
 *               edges as drawn (flips included)
 *   swayCorner  which way this vertex grows (sign) and how far one art pixel
 *               is in the geometry's own units
 *
 * The quad grows by a few art pixels so the moving art has room, and each
 * fragment reads the art pixel that moved there: whole art pixels per row
 * band for pixel art (rows nearer the anchor move less, never resampled or
 * smeared), smoothly for smooth art. Everything a sprite is drawn with uses
 * the same function, so outlines, shadows, glows, light masks and the
 * dissolve sway with it. Mode 0 changes nothing at all: sprites and tiles
 * that do not sway draw exactly as before.
 */
import type { BufferAttribute, BufferGeometry, Material } from 'three'
import { swayAnchorIndex, type SwayAnchor } from '@shared/sway'

const SWAY_SIZE = /* glsl */ `
vec2 swaySizeOf( float packed ) {
  float w = floor( packed / 4096.0 );
  return max( vec2( w, packed - w * 4096.0 ), vec2( 1.0 ) );
}
`

/** Vertex declarations and `swayGrow( inout vec3 p )` (grows the quad; returns how far its texture coordinates move). */
export const SWAY_VERTEX_PARS = /* glsl */ `
attribute vec4 sway;
attribute vec4 swayRect;
attribute vec2 swayCorner;
varying vec4 vSway;
varying vec4 vSwayRect;
${SWAY_SIZE}
vec2 swayGrow( inout vec3 p ) {
  vSway = sway;
  vSwayRect = swayRect;
  if ( sway.z < 0.5 ) return vec2( 0.0 );
  vec2 m = vec2( ceil( abs( sway.x ) ) + 1.0, abs( sway.y ) > 0.0 ? ceil( abs( sway.y ) ) + 1.0 : 0.0 );
  p.xy += swayCorner * m;
  return sign( swayCorner ) * m * ( swayRect.zw - swayRect.xy ) / swaySizeOf( sway.w );
}
`

/**
 * Fragment declarations: `swayUv( uv, inside )` gives the texture coordinates of the art pixel
 * shown at `uv` (inside 0 where no art is), `swayArtAt( uv )` where that is on the art (0..1).
 */
export const SWAY_FRAGMENT = /* glsl */ `
varying vec4 vSway;
varying vec4 vSwayRect;
${SWAY_SIZE}
vec2 swayUv( vec2 uv, out float inside ) {
  inside = 1.0;
  if ( vSway.z < 0.5 ) return uv;
  vec2 span = vSwayRect.zw - vSwayRect.xy;
  vec2 size = swaySizeOf( vSway.w );
  vec2 q = ( uv - vSwayRect.xy ) / span;
  float anchor = mod( vSway.z, 4.0 );
  bool smoothArt = vSway.z > 3.5;
  if ( anchor > 2.5 ) {
    vec2 s = smoothArt ? vSway.xy : floor( vSway.xy + 0.5 );
    q -= s / size;
  } else {
    float y = smoothArt ? q.y * size.y : floor( q.y * size.y ) + 0.5;
    float t = clamp( anchor < 1.5 ? y / size.y : 1.0 - y / size.y, 0.0, 1.0 );
    float w = anchor < 1.5 ? t * sqrt( t ) : pow( t, 1.15 );
    float s = vSway.x * w;
    if ( !smoothArt ) s = floor( s + 0.5 );
    q.x -= s / size.x;
  }
  if ( q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0 ) inside = 0.0;
  return vSwayRect.xy + q * span;
}
vec2 swayArtAt( vec2 uv ) {
  return ( uv - vSwayRect.xy ) / ( vSwayRect.zw - vSwayRect.xy );
}
`

/** Where on the art a swayed pixel is, for the dissolve (needs DISSOLVE_FRAGMENT before it). */
export const SWAY_DISSOLVE_FRAGMENT = /* glsl */ `
vec2 swayDissolveAt( vec2 uv ) {
  return vSway.z > 0.5 ? swayArtAt( uv ) : vDissolveAt;
}
`

/** Values for meshes without the attributes (ShaderMaterial.defaultAttributeValues): not swaying. */
export const SWAY_ATTRIBUTE_DEFAULTS = { sway: [0, 0, 0, 0], swayRect: [0, 0, 1, 1], swayCorner: [0, 0] }

/** How a sprite sheet's material reads its dissolve (dissolve.ts). */
const DISSOLVE_CALL = 'float dissolveEdge = dissolveEdgeMix();'

/**
 * Adds sway to a material drawing the art from `map` (a sprite sheet's MeshBasic or
 * MeshStandardMaterial, a tile map's), keeping what it already does. The dissolve's location
 * follows when the material has one.
 */
export function addSway(material: Material): void {
  const before = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  material.onBeforeCompile = (shader, renderer) => {
    before.call(material, shader, renderer)
    shader.vertexShader =
      SWAY_VERTEX_PARS +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec2 swayUvMove = swayGrow( transformed );
#ifdef USE_MAP
vMapUv += swayUvMove;
#endif
#ifdef USE_NORMALMAP
vNormalMapUv += swayUvMove;
#endif`,
      )
    const dissolve = shader.fragmentShader.includes(DISSOLVE_CALL)
    let fragment = shader.fragmentShader.replace('void main()', `${SWAY_FRAGMENT}${dissolve ? SWAY_DISSOLVE_FRAGMENT : ''}\nvoid main()`)
    fragment = fragment.replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
#ifdef USE_MAP
float swayIn;
vec2 swayMapUv = swayUv( vMapUv, swayIn );
if ( swayIn < 0.5 ) discard;
#ifdef USE_NORMALMAP
vec2 swayNormalUv = vNormalMapUv + ( swayMapUv - vMapUv );
#define vNormalMapUv swayNormalUv
#endif
${dissolve ? 'vec2 swayDissolveHere = swayDissolveAt( swayMapUv );' : ''}
#define vMapUv swayMapUv
#else
${dissolve ? 'vec2 swayDissolveHere = vDissolveAt;' : ''}
#endif`,
    )
    if (dissolve) fragment = fragment.replace(DISSOLVE_CALL, 'float dissolveEdge = dissolveEdgeMixAt( swayDissolveHere );')
    shader.fragmentShader = fragment
  }
  material.customProgramCacheKey = () => `${key}|sway`
}

/** The three attributes (not swaying until written). */
export function addSwayAttributes(geometry: BufferGeometry, make: (count: number, size: number) => BufferAttribute): void {
  const count = geometry.getAttribute('position')?.count ?? 4
  geometry.setAttribute('sway', make(count, 4))
  geometry.setAttribute('swayRect', make(count, 4))
  geometry.setAttribute('swayCorner', make(count, 2))
}

/** The shader's mode: anchor (1 bottom, 2 top, 3 whole) + 4 for smooth art; 0 not swaying. */
export function swayMode(anchor: SwayAnchor | undefined, smooth: boolean): number {
  if (!anchor) return 0
  return swayAnchorIndex(anchor) + (smooth ? 4 : 0)
}

/** Packs an art size the way the shader reads it. */
export function swayPackedSize(width: number, height: number): number {
  const w = Math.max(1, Math.min(4095, Math.round(width)))
  const h = Math.max(1, Math.min(4095, Math.round(height)))
  return w * 4096 + h
}

// The sprite quad's vertex order: top-left, top-right, bottom-left, bottom-right.
const SPRITE_CORNERS = [-1, 1, 1, 1, -1, -1, 1, -1]

/**
 * Writes a sprite's sway: `shiftX`/`shiftY` art pixels at the far end, for a frame `width` x
 * `height` pixels whose texture coordinates are `uvs` (the quad's 8, as drawn). `mode` 0 stops.
 */
export function writeSpriteSway(geometry: BufferGeometry, mode: number, shiftX: number, shiftY: number, width: number, height: number, uvs: ArrayLike<number>): void {
  const a = geometry.getAttribute('sway') as BufferAttribute | undefined
  const r = geometry.getAttribute('swayRect') as BufferAttribute | undefined
  const c = geometry.getAttribute('swayCorner') as BufferAttribute | undefined
  if (!a || !r || !c) return
  const aa = a.array as Float32Array
  const rr = r.array as Float32Array
  const cc = c.array as Float32Array
  const packed = swayPackedSize(width, height)
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  // Left and bottom from the bottom-left vertex, right and top from the top-right one.
  const uL = uvs[4]!
  const vB = uvs[5]!
  const uR = uvs[2]!
  const vT = uvs[3]!
  for (let i = 0; i < 4; i++) {
    aa[i * 4] = mode ? shiftX : 0
    aa[i * 4 + 1] = mode ? shiftY : 0
    aa[i * 4 + 2] = mode
    aa[i * 4 + 3] = packed
    rr[i * 4] = uL
    rr[i * 4 + 1] = vB
    rr[i * 4 + 2] = uR
    rr[i * 4 + 3] = vT
    cc[i * 2] = SPRITE_CORNERS[i * 2]! / w
    cc[i * 2 + 1] = SPRITE_CORNERS[i * 2 + 1]! / h
  }
  a.needsUpdate = true
  r.needsUpdate = true
  c.needsUpdate = true
}
