/**
 * GLSL for layered (rich) surfaces, patched into three's standard material
 * so they are lit, shadowed and fogged like everything else.
 *
 * A rich material samples its base and up to four layers from two texture
 * arrays (color + height, normal + roughness + crevices), projected from
 * three sides in world or object space (no UVs needed) or by the mesh's UVs,
 * optionally without visible repeats. Each layer's coverage comes from its
 * rules (on top, slope, height, crevices, edges, patches, painted) times its
 * amount, pushed by height so it settles into the low parts first. Close-up
 * grain and large-scale variation go on top. The shared varyings (world
 * position and normal, object position and scale, shape data) are also used
 * by decals and ground blending (features.ts).
 */
import { MAX_SURFACE_LAYERS, type ResolvedLayer, type SurfaceRule } from '@shared/surface/layers'

export const MAX_SLICES = MAX_SURFACE_LAYERS + 1

/** Varyings every surface feature reads. Declared once per program. */
export const SURF_VERTEX_PARS = /* glsl */ `
#ifndef SURF_COMMON_VERTEX
#define SURF_COMMON_VERTEX
attribute float surfShape;
attribute vec2 surfCurv;
varying vec3 vSurfWorld;
varying vec3 vSurfWN;
varying vec3 vSurfObj;
varying vec3 vSurfScale;
varying float vSurfShape;
varying vec2 vSurfCurv;
varying vec3 vSurfAxX;
varying vec3 vSurfAxY;
varying vec3 vSurfAxZ;
#endif
`

export const SURF_VERTEX_MAIN = /* glsl */ `
{
  vec4 surfW4 = vec4( transformed, 1.0 );
  mat4 surfM = modelMatrix;
  #ifdef USE_INSTANCING
    surfM = modelMatrix * instanceMatrix;
  #endif
  surfW4 = surfM * surfW4;
  vSurfWorld = surfW4.xyz;
  vSurfWN = normalize( mat3( surfM ) * objectNormal );
  vSurfObj = position;
  vSurfScale = vec3( length( surfM[0].xyz ), length( surfM[1].xyz ), length( surfM[2].xyz ) );
  vSurfAxX = surfM[0].xyz / max( vSurfScale.x, 1e-6 );
  vSurfAxY = surfM[1].xyz / max( vSurfScale.y, 1e-6 );
  vSurfAxZ = surfM[2].xyz / max( vSurfScale.z, 1e-6 );
  vSurfShape = surfShape;
  vSurfCurv = surfCurv;
}
`

export const SURF_FRAGMENT_PARS = /* glsl */ `
#ifndef SURF_COMMON_FRAGMENT
#define SURF_COMMON_FRAGMENT
varying vec3 vSurfWorld;
varying vec3 vSurfWN;
varying vec3 vSurfObj;
varying vec3 vSurfScale;
varying float vSurfShape;
varying vec2 vSurfCurv;
varying vec3 vSurfAxX;
varying vec3 vSurfAxY;
varying vec3 vSurfAxZ;

/**
 * Smooth noise between hashed corners. The eight corners share their coordinates, so they are hashed four at
 * a time: the same numbers as one by one, in far fewer instructions (this is inlined dozens of times in a
 * layered material, and building its program is what a game's first start waits for).
 */
float surfNoise3( vec3 x ) {
  vec3 i = floor( x );
  vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  vec3 a = fract( latticeCell( i ) * 0.3183099 + 0.1 ) * 17.0;
  vec3 b = fract( latticeCell( i + 1.0 ) * 0.3183099 + 0.1 ) * 17.0;
  vec4 y = vec4( a.y, b.y, a.y, b.y );
  vec4 z = vec4( a.z, a.z, b.z, b.z );
  vec4 n = mix( fract( a.x * y * z * ( a.x + y + z ) ), fract( b.x * y * z * ( b.x + y + z ) ), f.x );
  vec2 m = mix( n.xz, n.yw, f.y );
  return mix( m.x, m.y, f.z );
}
float surfFbm3( vec3 p ) {
  return surfNoise3( p ) * 0.55 + surfNoise3( p * 2.03 + 11.7 ) * 0.3 + surfNoise3( p * 4.11 + 23.1 ) * 0.15;
}
/** The geometric world normal of this fragment (flipped on back faces). */
vec3 surfGeomNormal() {
  vec3 n = normalize( vSurfWN );
  return gl_FrontFacing ? n : -n;
}
/** 0..1 how close a fragment is to an edge of a Shape (box, cylinder) or a model's convex edge. */
float surfShapeEdge( float width ) {
  float shape = floor( vSurfShape + 0.5 );
  if ( shape == 1.0 ) {
    vec3 d = ( 0.5 - abs( vSurfObj ) ) * vSurfScale;
    float lo = min( min( d.x, d.y ), d.z );
    float hi = max( max( d.x, d.y ), d.z );
    float mid = d.x + d.y + d.z - lo - hi;
    return 1.0 - smoothstep( 0.0, width, mid );
  }
  if ( shape == 2.0 || shape == 3.0 ) {
    float r = length( vSurfObj.xz );
    float rim = shape == 3.0 ? ( 0.5 - vSurfObj.y ) * 0.5 : 0.5;
    float dSide = abs( rim - r ) * vSurfScale.x;
    float dCap = ( 0.5 - abs( vSurfObj.y ) ) * vSurfScale.y;
    if ( shape == 3.0 ) dCap = ( vSurfObj.y + 0.5 ) * vSurfScale.y;
    return 1.0 - smoothstep( 0.0, width, max( dSide, dCap ) );
  }
  return clamp( vSurfCurv.x, 0.0, 1.0 );
}
/** 0..1 how deep a fragment sits in a hollow of the model (baked per vertex). */
float surfShapeCavity() {
  return clamp( vSurfCurv.y, 0.0, 1.0 );
}
#endif
`

/** How a rich program is built (part of its cache key). */
export interface RichSignature {
  slices: number
  mapping: 'world' | 'object' | 'uv'
  noRepeat: boolean
  detail: boolean
  variation: boolean
  /** One entry per drawn layer: has a texture, its rules (kinds and inversion). */
  layers: { textured: boolean; rules: { on: SurfaceRule['on']; not: boolean }[] }[]
  /** Paint mask projection: by UVs (models) or a box around the object (Shapes). */
  paint: 'none' | 'uv' | 'box'
  /** 1 sample on the strongest side (low quality) or up to 3. */
  axes: 1 | 3
}

export function signatureKey(sig: RichSignature): string {
  return `rich|${sig.slices}|${sig.mapping}|${sig.noRepeat ? 1 : 0}${sig.detail ? 1 : 0}${sig.variation ? 1 : 0}|${sig.paint}|${sig.axes}|${sig.layers
    .map((l) => `${l.textured ? 't' : 'w'}:${l.rules.map((r) => `${r.not ? '!' : ''}${r.on}`).join(',')}`)
    .join(';')}`
}

export function signatureOf(layers: ResolvedLayer[], options: Omit<RichSignature, 'slices' | 'layers'>): RichSignature {
  return {
    ...options,
    slices: 1 + layers.length,
    layers: layers.map((l) => ({ textured: !!l.material, rules: l.where.map((r) => ({ on: r.on, not: r.not })) })),
  }
}

function ruleExpr(on: SurfaceRule['on'], u: string): string {
  switch (on) {
    case 'top':
      return 'smoothstep( 0.15, 0.85, surfUpY )'
    case 'bottom':
      return 'smoothstep( 0.15, 0.85, -surfUpY )'
    case 'slope':
      // u: min, max, min==0 flag
      return `surfSlope( ${u} )`
    case 'height':
      return `surfHeightRule( ${u} )`
    case 'crevices':
      return 'clamp( surfCrev * 1.7 + surfShapeCavity(), 0.0, 1.0 )'
    case 'edges':
      return `clamp( smoothstep( 0.62, 0.95, surfH ) * 0.7 + surfShapeEdge( 0.05 + ${u}.x ) * ( 0.75 + surfNoise3( vSurfWorld * 9.0 ) * 0.5 ), 0.0, 1.0 )`
    case 'patches':
      return `smoothstep( 0.4, 0.6, 0.5 + ( surfFbm3( surfP / ${u}.x + ${u}.y ) - 0.5 ) * 2.2 )`
    case 'painted':
      return `surfPaint( ${u}.x )`
  }
}

/** The fragment code of a rich program: declarations and the surface evaluation (replaces map_fragment). */
export function richFragment(sig: RichSignature): { pars: string; main: string } {
  const S = sig.slices
  const defines = [
    `#define SURF_SLICES ${S}`,
    `#define SURF_MAP_${sig.mapping.toUpperCase()}`,
    sig.noRepeat ? '#define SURF_NO_REPEAT' : '',
    sig.detail ? '#define SURF_DETAIL' : '',
    sig.variation ? '#define SURF_VARIATION' : '',
    sig.paint !== 'none' ? `#define SURF_PAINT_${sig.paint.toUpperCase()}` : '',
    sig.axes === 1 ? '#define SURF_ONE_AXIS' : '',
  ]
    .filter(Boolean)
    .join('\n')
  const pars = /* glsl */ `
${defines}
uniform highp sampler2DArray tSurfAlbedo;
uniform highp sampler2DArray tSurfData;
uniform sampler2D tSurfDetail;
uniform sampler2D tSurfPaint;
uniform vec4 uSurfSlice[SURF_SLICES];
uniform vec4 uSurfMat[SURF_SLICES];
uniform vec4 uSurfMat2[SURF_SLICES];
uniform vec4 uSurfLayer[${Math.max(1, S - 1)}];
uniform vec4 uSurfRule[${Math.max(1, (S - 1) * 4)}];
uniform vec4 uSurfLook;
#if defined( SURF_MAP_UV ) || defined( SURF_PAINT_UV )
  varying vec2 vSurfUv;
#endif

vec3 surfP;
vec3 surfMapN;
vec3 surfTriW;
float surfUpY;
float surfCrev;
float surfH;

/** Color+height and data of one slice. With no-repeat: two differently shifted copies, chosen by smooth
 *  noise (after Inigo Quilez) and, where they meet, by height: a stone or leaf comes whole from one copy. */
void surfTex( vec2 uv, float slice, out vec4 alb, out vec4 dat ) {
  #ifdef SURF_NO_REPEAT
    vec2 dx = dFdx( uv );
    vec2 dy = dFdy( uv );
    float k = surfNoise3( vec3( uv * 0.11, slice * 7.3 ) ) * 8.0;
    float ia = floor( k );
    float f = fract( k );
    vec2 oa = sin( vec2( 3.0, 7.0 ) * ia + slice );
    vec2 ob = sin( vec2( 3.0, 7.0 ) * ( ia + 1.0 ) + slice );
    vec4 a = textureGrad( tSurfAlbedo, vec3( uv + oa, slice ), dx, dy );
    vec4 b = textureGrad( tSurfAlbedo, vec3( uv + ob, slice ), dx, dy );
    vec4 da = textureGrad( tSurfData, vec3( uv + oa, slice ), dx, dy );
    vec4 db = textureGrad( tSurfData, vec3( uv + ob, slice ), dx, dy );
    float t = smoothstep( 0.2, 0.8, f );
    float w = clamp( ( b.a - a.a ) * 5.0 + ( t - 0.5 ) * 6.0 + 0.5, 0.0, 1.0 );
    alb = mix( a, b, w );
    dat = mix( da, db, w );
  #else
    alb = texture( tSurfAlbedo, vec3( uv, slice ) );
    dat = texture( tSurfData, vec3( uv, slice ) );
  #endif
}

/** Samples one slice (base or layer): color+height, data, and the surface normal in world space. */
void surfSample( int i, out vec4 alb, out vec4 dat, out vec3 nW ) {
  float slice = float( i );
  vec2 sc = uSurfSlice[i].xy;
  float ns = uSurfSlice[i].z;
  #ifdef SURF_MAP_UV
    vec2 uv = vSurfUv * sc;
    surfTex( uv, slice, alb, dat );
    vec3 tn = vec3( ( dat.xy * 2.0 - 1.0 ) * ns, 1.0 );
    vec3 q0 = dFdx( vSurfWorld );
    vec3 q1 = dFdy( vSurfWorld );
    vec2 st0 = dFdx( uv );
    vec2 st1 = dFdy( uv );
    vec3 N = surfGeomNormal();
    vec3 q1perp = cross( q1, N );
    vec3 q0perp = cross( N, q0 );
    vec3 T = q1perp * st0.x + q0perp * st1.x;
    vec3 B = q1perp * st0.y + q0perp * st1.y;
    float det = max( dot( T, T ), dot( B, B ) );
    float scale = det == 0.0 ? 0.0 : inversesqrt( det );
    nW = normalize( T * ( tn.x * scale ) + B * ( tn.y * scale ) + N * tn.z );
  #else
    vec3 w = surfTriW;
    vec3 n = surfMapN;
    vec4 ax = vec4( 0.0 ), ay = vec4( 0.0 ), az = vec4( 0.0 );
    vec4 dx = vec4( 0.5, 0.5, 0.5, 0.0 ), dy = dx, dz = dx;
    if ( w.x > 0.0 ) surfTex( surfP.zy * sc, slice, ax, dx );
    if ( w.y > 0.0 ) surfTex( surfP.xz * sc, slice, ay, dy );
    if ( w.z > 0.0 ) surfTex( surfP.xy * sc, slice, az, dz );
    alb = ax * w.x + ay * w.y + az * w.z;
    dat = dx * w.x + dy * w.y + dz * w.z;
    // Whiteout-blended normals from the three sides (Ben Golus).
    vec2 tx = ( dx.xy * 2.0 - 1.0 ) * ns;
    vec2 ty = ( dy.xy * 2.0 - 1.0 ) * ns;
    vec2 tz = ( dz.xy * 2.0 - 1.0 ) * ns;
    vec3 nx = vec3( tx + n.zy, n.x );
    vec3 ny = vec3( ty + n.xz, n.y );
    vec3 nz = vec3( tz + n.xy, n.z );
    vec3 mapN = normalize( nx.zyx * w.x + ny.xzy * w.y + nz.xyz * w.z );
    #ifdef SURF_MAP_OBJECT
      nW = normalize( vSurfAxX * mapN.x + vSurfAxY * mapN.y + vSurfAxZ * mapN.z );
    #else
      nW = mapN;
    #endif
    if ( !gl_FrontFacing ) nW = -nW;
  #endif
}

float surfSlope( vec4 u ) {
  float angle = degrees( acos( clamp( surfUpY, -1.0, 1.0 ) ) );
  float hi = 1.0 - smoothstep( u.y - 4.0, u.y + 4.0, angle );
  return u.z > 0.5 ? hi : smoothstep( u.x - 4.0, u.x + 4.0, angle ) * hi;
}
float surfHeightRule( vec4 u ) {
  float f = max( u.z, 1e-3 );
  float y = vSurfWorld.y;
  return smoothstep( u.x - f, u.x + f, y ) * ( 1.0 - smoothstep( u.y - f, u.y + f, y ) );
}
float surfPaint( float channel ) {
  vec4 m = vec4( 0.0 );
  #if defined( SURF_PAINT_UV )
    m = texture( tSurfPaint, vSurfUv );
  #elif defined( SURF_PAINT_BOX )
    vec3 fn = normalize( cross( dFdx( vSurfObj ), dFdy( vSurfObj ) ) );
    if ( !gl_FrontFacing ) fn = -fn;
    vec3 a = abs( fn );
    vec3 p = clamp( vSurfObj + 0.5, 0.0, 1.0 );
    float tile;
    vec2 uv;
    if ( a.x >= a.y && a.x >= a.z ) { tile = fn.x > 0.0 ? 0.0 : 1.0; uv = p.zy; }
    else if ( a.y >= a.z ) { tile = fn.y > 0.0 ? 2.0 : 3.0; uv = p.xz; }
    else { tile = fn.z > 0.0 ? 4.0 : 5.0; uv = p.xy; }
    vec2 cell = vec2( mod( tile, 3.0 ), floor( tile / 3.0 ) );
    m = texture( tSurfPaint, ( cell + 0.02 + uv * 0.96 ) / vec2( 3.0, 2.0 ) );
  #endif
  return channel < 0.5 ? m.r : channel < 1.5 ? m.g : channel < 2.5 ? m.b : m.a;
}
float surfCover( float s, vec4 L, float own, float below, float noise ) {
  float v = s * L.x;
  if ( v <= 0.0 ) return 0.0;
  float soft = 0.04 + L.y * 0.5;
  float shifted = v - 0.5 + ( own - below ) * L.z * 0.6 + ( noise - 0.5 ) * L.w * 0.5;
  float t = clamp( shifted / soft + 0.5, 0.0, 1.0 );
  return v >= 0.999 ? max( t, smoothstep( 0.9, 1.0, v ) ) : t * smoothstep( 0.0, 0.08, v );
}

vec3 surfAlbedoOut = vec3( 1.0 );
float surfRoughOut = 1.0;
float surfMetalOut = 0.0;
vec3 surfNormalOut = vec3( 0.0, 1.0, 0.0 );
float surfAoOut = 1.0;
`

  const layerCode: string[] = []
  sig.layers.forEach((layer, k) => {
    const i = k + 1
    const rules = layer.rules
      .map((r, j) => {
        const e = ruleExpr(r.on, `uSurfRule[${k * 4 + j}]`)
        return r.not ? `( 1.0 - ${e} )` : e
      })
      .join(' * ')
    const suit = rules || '1.0'
    layerCode.push(layer.textured
      ? /* glsl */ `
  {
    vec4 la; vec4 ld; vec3 ln;
    surfSample( ${i}, la, ld, ln );
    float s = ${suit};
    float c = surfCover( s, uSurfLayer[${k}], la.a, surfH, surfBreak );
    vec3 lc = la.rgb * uSurfMat[${i}].rgb;
    col = mix( col, lc, c );
    rough = mix( rough, ld.b * 2.0 * uSurfMat[${i}].a, c );
    metal = mix( metal, uSurfMat2[${i}].x, c );
    nrm = normalize( mix( nrm, ln, c ) );
    surfCrev = mix( surfCrev, ld.a, c );
    surfH = mix( surfH, la.a, c );
    surfUpY = mix( geo.y, nrm.y, 0.5 );
  }`
      : /* glsl */ `
  {
    float s = ${suit};
    float c = surfCover( s, uSurfLayer[${k}], 0.5, surfH, surfBreak );
    float wet = c * uSurfMat2[${i}].y;
    // Wet: darker (porous things soak more), glossy, and flat where water gathers.
    col *= mix( 1.0, mix( 0.62, 0.42, rough ), wet );
    rough = mix( rough, 0.06, wet );
    nrm = normalize( mix( nrm, geo, wet * smoothstep( 0.5, 1.0, wet ) ) );
    surfAo = mix( surfAo, 1.0, wet * 0.5 );
  }`)
  })

  const main = /* glsl */ `
{
  vec3 geo = surfGeomNormal();
  #if defined( SURF_MAP_OBJECT )
    surfP = vSurfObj * vSurfScale;
    vec3 on = vec3( dot( geo, vSurfAxX ), dot( geo, vSurfAxY ), dot( geo, vSurfAxZ ) );
    surfMapN = normalize( on );
  #else
    surfP = vSurfWorld;
    surfMapN = geo;
  #endif
  vec3 tw = pow( abs( surfMapN ), vec3( 4.0 ) );
  #ifdef SURF_ONE_AXIS
    tw = tw.x > tw.y && tw.x > tw.z ? vec3( 1.0, 0.0, 0.0 ) : tw.y > tw.z ? vec3( 0.0, 1.0, 0.0 ) : vec3( 0.0, 0.0, 1.0 );
  #else
    tw /= ( tw.x + tw.y + tw.z );
    tw = max( tw - 0.02, 0.0 );
    tw /= ( tw.x + tw.y + tw.z );
  #endif
  surfTriW = tw;
  vec4 ba; vec4 bd; vec3 bn;
  surfSample( 0, ba, bd, bn );
  vec3 col = ba.rgb * uSurfMat[0].rgb;
  float rough = bd.b * 2.0 * uSurfMat[0].a;
  float metal = uSurfMat2[0].x;
  vec3 nrm = bn;
  surfH = ba.a;
  surfCrev = bd.a;
  surfUpY = mix( geo.y, nrm.y, 0.5 );
  float surfAo = 1.0 - bd.a * 0.35;
  float surfBreak = surfNoise3( vSurfWorld * 3.1 ) * 0.6 + surfNoise3( vSurfWorld * 11.3 ) * 0.4;
  ${layerCode.join('\n')}
  float dist = length( vViewPosition );
  #ifdef SURF_DETAIL
  {
    float fade = ( 1.0 - smoothstep( 1.5, 9.0, dist ) ) * uSurfLook.x;
    if ( fade > 0.0 ) {
      vec3 a = abs( geo );
      vec2 duv = ( a.x > a.y && a.x > a.z ? vSurfWorld.zy : a.y > a.z ? vSurfWorld.xz : vSurfWorld.xy ) * 7.5;
      vec4 d = texture( tSurfDetail, duv );
      col *= mix( 1.0, 0.75 + d.b * 0.5, fade );
      vec2 dn = ( d.xy * 2.0 - 1.0 ) * 0.45 * fade;
      vec3 t1 = normalize( cross( abs( nrm.y ) < 0.99 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ), nrm ) );
      vec3 t2 = cross( nrm, t1 );
      nrm = normalize( nrm + t1 * dn.x + t2 * dn.y );
    }
  }
  #endif
  #ifdef SURF_VARIATION
  {
    float macro = surfNoise3( vSurfWorld / 19.0 ) * 0.6 + surfNoise3( vSurfWorld / 67.0 + 5.3 ) * 0.4;
    float hue = surfNoise3( vSurfWorld / 41.0 + 13.1 );
    col *= mix( 1.0, mix( 0.8, 1.16, macro ), uSurfLook.y );
    col = mix( col, col * vec3( 1.06, 1.0, 0.9 ), hue * 0.7 * uSurfLook.y );
    rough = clamp( rough * mix( 1.0, 0.9 + macro * 0.2, uSurfLook.y ), 0.02, 1.0 );
  }
  #endif
  surfAlbedoOut = col;
  surfRoughOut = clamp( rough, 0.02, 1.0 );
  surfMetalOut = clamp( metal, 0.0, 1.0 );
  surfNormalOut = nrm;
  surfAoOut = surfAo;
  diffuseColor.rgb *= col;
}
`
  return { pars, main }
}

/** Vertex additions of a rich program (UVs for UV mapping or painting). */
export function richVertex(sig: RichSignature): { pars: string; main: string } {
  const uv = sig.mapping === 'uv' || sig.paint === 'uv'
  return {
    pars: uv ? 'varying vec2 vSurfUv;' : '',
    main: uv ? 'vSurfUv = uv;' : '',
  }
}

/** Packs a layer's rule parameters into the uniform vec4 the shader reads. */
export function ruleUniform(rule: SurfaceRule, out: { set(x: number, y: number, z: number, w: number): unknown }): void {
  switch (rule.on) {
    case 'slope':
      out.set(rule.min, rule.max, rule.min <= 0 ? 1 : 0, 0)
      return
    case 'height':
      out.set(rule.above ?? -1e9, rule.below ?? 1e9, rule.fade, 0)
      return
    case 'patches':
      out.set(rule.size, rule.seed * 17.13, 0, 0)
      return
    case 'painted':
      out.set(rule.channel, 0, 0, 0)
      return
    case 'edges':
      out.set(0.03, 0, 0, 0)
      return
    default:
      out.set(0, 0, 0, 0)
  }
}
