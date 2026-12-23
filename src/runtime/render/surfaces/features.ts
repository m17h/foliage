/**
 * Surface features patched into any lit material (Shapes, models, terrain,
 * layered materials): decals and sitting in the ground.
 *
 * Decals are drawn inside the materials, before lighting, so they change a
 * surface's color, bumps and shine the way paint or water would and are lit
 * and shadowed with it. Decal boxes are listed in a grid over the ground
 * plane (a data texture); each fragment looks up its cell and tests only the
 * few decals there, so hundreds of decals cost little.
 *
 * Sitting in the ground: within `blend` meters above the terrain an object
 * takes the terrain's own painted colors (a ragged edge, no hard line), and
 * darkens where it touches the ground.
 *
 * A material carries what it uses in `userData.surfaceFeatures`; the program
 * cache key includes it. Materials the engine does not own get a wrapped
 * `onBeforeCompile` (`patchMaterial`).
 */
import { Vector3, Vector4, type Material, type WebGLProgramParametersWithUniforms } from 'three'
import { shaderHas } from '../extras'
import { SURF_FRAGMENT_PARS, SURF_VERTEX_MAIN, SURF_VERTEX_PARS } from './shader'

/** One object's ground blending: its values and the terrain under it (each object can stand on a different one). */
export interface GroundFeature {
  /** blend meters, darken 0..1, has terrain (1/0), the object's lowest world height (no terrain). */
  uGroundBlend: { value: Vector4 }
  tGroundHeight: { value: unknown }
  tGroundSplat0: { value: unknown }
  tGroundSplat1: { value: unknown }
  tGroundLayers: { value: unknown }
  uGroundTerrain: { value: Vector4 }
  uGroundOrigin: { value: Vector3 }
  uGroundTiling: { value: number[] }
  uGroundTint: { value: Vector3[] }
}

export function newGroundFeature(): GroundFeature {
  return {
    uGroundBlend: { value: new Vector4() },
    tGroundHeight: { value: null },
    tGroundSplat0: { value: null },
    tGroundSplat1: { value: null },
    tGroundLayers: { value: null },
    uGroundTerrain: { value: new Vector4(2, 1, 0.5, 1) },
    uGroundOrigin: { value: new Vector3() },
    uGroundTiling: { value: new Array<number>(8).fill(4) },
    uGroundTint: { value: Array.from({ length: 8 }, () => new Vector3(1, 1, 1)) },
  }
}

export interface SurfaceFeatures {
  decals: boolean
  ground: GroundFeature | null
  /** Takes the scene's weather wetness (setSurfaceWetness): darker, glossier, puddles in low flat places. */
  wet?: boolean
}

/** Uniforms shared by every patched material on the page (decal tables, the scene's terrain). */
export interface SharedSurfaceUniforms {
  [name: string]: { value: unknown }
}

/** Filled by the scene's SurfaceSystem; patched materials hold the same objects. */
export const sharedSurfaceUniforms: SharedSurfaceUniforms = {
  /** x wetness 0..1, y seconds, z rain 0..1 (see wetness.ts), w how closed the cloud cover is (WorldLook: mutes the sun's glint on standing water). */
  uSurfWeather: { value: new Vector4(0, 0, 0, 0) },
}

const MARK_VERTEX = '/* surf-vertex */'

/** Adds the shared varyings to a program once (rich materials add them too). */
export function ensureSurfaceVaryings(shader: { vertexShader: string; fragmentShader: string }): void {
  if (!shader.vertexShader.includes(MARK_VERTEX)) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SURF_VERTEX_PARS}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${MARK_VERTEX}\n${SURF_VERTEX_MAIN}`)
  }
  if (!shader.fragmentShader.includes('SURF_COMMON_FRAGMENT')) {
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${SURF_FRAGMENT_PARS}`)
  }
}

/** The weather (x wetness 0..1, y seconds, z rain for ripples 0..1) and rain ripples on standing water. */
const WEATHER_PARS = /* glsl */ `
uniform vec4 uSurfWeather;
// How much of this point is standing water (puddles, wet decals): it mirrors the sky after lighting.
float surfStandingWater = 0.0;
float surfHash2( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
// Expanding rings, one drop per cell at a time, in two offset grids; a world-space slope to add to the normal.
vec2 surfRipples( vec2 p, float time ) {
  vec2 acc = vec2( 0.0 );
  for ( int g = 0; g < 2; g++ ) {
    vec2 q = p * ( g == 0 ? 3.0 : 4.6 ) + float( g ) * 17.3;
    vec2 cell = floor( q );
    vec2 f = fract( q );
    float h = surfHash2( cell );
    float t = fract( time * 0.85 + h );
    vec2 c = vec2( surfHash2( cell + 3.7 ), surfHash2( cell + 9.1 ) ) * 0.5 + 0.25;
    vec2 d = f - c;
    float r = length( d );
    float ring = r - t * 0.24;
    float wave = sin( ring * 90.0 ) * smoothstep( 0.04, 0.0, abs( ring ) ) * ( 1.0 - t ) * ( 1.0 - t );
    acc += ( r > 1e-4 ? d / r : vec2( 0.0 ) ) * wave;
  }
  return acc * 0.45;
}
`

const DECAL_PARS = /* glsl */ `
uniform highp sampler2D tDecalData;
uniform highp sampler2D tDecalCells;
uniform highp sampler2DArray tDecalColor;
uniform highp sampler2DArray tDecalNormal;
uniform vec4 uDecalGrid;
uniform vec4 uDecalGrid2;
`

const DECAL_APPLY = /* glsl */ `
{
  vec3 wp = vSurfWorld;
  vec3 gN = surfGeomNormal();
  vec2 cf = ( wp.xz - uDecalGrid.xy ) * uDecalGrid.z;
  int cx = int( floor( cf.x ) );
  int cz = int( floor( cf.y ) );
  if ( cx >= 0 && cz >= 0 && cx < int( uDecalGrid.w ) && cz < int( uDecalGrid2.x ) ) {
    int cell = cz * int( uDecalGrid.w ) + cx;
    vec3 nWorld = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
    vec3 nGeoView = normalize( ( viewMatrix * vec4( gN, 0.0 ) ).xyz );
    bool done = false;
    for ( int t = 0; t < 4; t++ ) {
      if ( done ) break;
      vec4 ids = texelFetch( tDecalCells, ivec2( t, cell ), 0 );
      for ( int k = 0; k < 4; k++ ) {
        float id = ids[k];
        if ( id < 0.5 ) { done = true; break; }
        int di = int( id + 0.5 ) - 1;
        vec4 r0 = texelFetch( tDecalData, ivec2( 0, di ), 0 );
        vec4 r1 = texelFetch( tDecalData, ivec2( 1, di ), 0 );
        vec4 r2 = texelFetch( tDecalData, ivec2( 2, di ), 0 );
        vec4 p4 = vec4( wp, 1.0 );
        vec3 l = vec3( dot( r0, p4 ), dot( r1, p4 ), dot( r2, p4 ) );
        if ( any( greaterThan( abs( l ), vec3( 0.5 ) ) ) ) continue;
        vec4 up = texelFetch( tDecalData, ivec2( 3, di ), 0 );
        vec4 tint = texelFetch( tDecalData, ivec2( 4, di ), 0 );
        vec4 look = texelFetch( tDecalData, ivec2( 5, di ), 0 );
        vec4 more = texelFetch( tDecalData, ivec2( 6, di ), 0 );
        float facing = dot( gN, up.xyz );
        float af = mix( 1.0, smoothstep( 0.0, 0.45, facing ), up.w );
        float depth = 1.0 - smoothstep( 0.3, 0.5, abs( l.y ) );
        // u along the decal's +X; v from its forward end (-Z, the image's top row) back.
        // Art that repeats along the length (paths, tracks) fades out at the box's two ends instead.
        vec2 uv = vec2( l.x + 0.5, l.z + 0.5 );
        float ends = 1.0;
        if ( more.y > 1.0 ) {
          ends = smoothstep( 0.5, 0.5 - 0.35 / more.y, abs( l.z ) );
          uv.y *= more.y;
        }
        vec2 duvx = dFdx( uv );
        vec2 duvy = dFdy( uv );
        vec4 c = textureGrad( tDecalColor, vec3( fract( uv ), look.x ), duvx, duvy );
        vec4 nd = textureGrad( tDecalNormal, vec3( fract( uv ), look.x ), duvx, duvy );
        float a = c.a * tint.a * af * depth * ends;
        // The data image's alpha is where it is wet beyond what shows (a puddle's damp rim).
        float wa = nd.a * tint.a * af * depth * ends;
        if ( a <= 0.002 && wa * look.w <= 0.002 ) continue;
        diffuseColor.rgb = mix( diffuseColor.rgb, c.rgb * tint.rgb, a * more.x );
        float wet = max( a, wa ) * look.w;
        // Wet ground darkens (porous things most); standing water lets the ground show through, a little darker.
        diffuseColor.rgb *= mix( 1.0, mix( 0.72, 0.52, roughnessFactor ), wet );
        roughnessFactor = mix( roughnessFactor, 0.03, smoothstep( 0.2, 0.9, wet ) );
        surfStandingWater = max( surfStandingWater, smoothstep( 0.2, 0.9, wet ) * 0.85 );
        if ( look.z >= 0.0 ) roughnessFactor = mix( roughnessFactor, look.z, a );
        if ( look.y > 0.0 ) {
          vec2 tn = ( nd.xy * 2.0 - 1.0 ) * look.y * a;
          vec3 ax = normalize( r0.xyz );
          vec3 az = normalize( r2.xyz );
          nWorld = normalize( nWorld + ax * tn.x - az * tn.y * -1.0 );
        }
        float pool = smoothstep( 0.45, 0.95, wet );
        // Standing water: the ground under it shows darker, so the sky's reflection reads.
        diffuseColor.rgb *= mix( 1.0, 0.6, pool );
        nWorld = normalize( mix( nWorld, gN, pool ) );
        if ( uSurfWeather.z > 0.0 && pool > 0.01 ) {
          vec2 rp = surfRipples( wp.xz, uSurfWeather.y ) * uSurfWeather.z * pool;
          nWorld = normalize( nWorld + vec3( rp.x, 0.0, rp.y ) );
        }
      }
    }
    normal = normalize( ( viewMatrix * vec4( nWorld, 0.0 ) ).xyz );
  }
}
`

const GROUND_PARS = /* glsl */ `
uniform highp sampler2D tGroundHeight;
uniform sampler2D tGroundSplat0;
uniform sampler2D tGroundSplat1;
uniform highp sampler2DArray tGroundLayers;
uniform vec4 uGroundTerrain;
uniform vec3 uGroundOrigin;
uniform float uGroundTiling[8];
uniform vec3 uGroundTint[8];
uniform vec4 uGroundBlend;

float surfGroundHeight( vec2 local ) {
  vec2 g = ( local + uGroundTerrain.z ) / uGroundTerrain.y;
  ivec2 n = ivec2( int( uGroundTerrain.x ) - 1 );
  vec2 f = fract( g );
  ivec2 i = clamp( ivec2( floor( g ) ), ivec2( 0 ), n );
  ivec2 j = clamp( i + 1, ivec2( 0 ), n );
  float a = texelFetch( tGroundHeight, i, 0 ).r;
  float b = texelFetch( tGroundHeight, ivec2( j.x, i.y ), 0 ).r;
  float c = texelFetch( tGroundHeight, ivec2( i.x, j.y ), 0 ).r;
  float d = texelFetch( tGroundHeight, j, 0 ).r;
  return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}
vec3 surfGroundColor( vec2 local ) {
  vec2 uv = ( local + uGroundTerrain.z ) / ( 2.0 * uGroundTerrain.z );
  vec4 s0 = texture( tGroundSplat0, uv );
  vec4 s1 = texture( tGroundSplat1, uv );
  float w[8] = float[8]( s0.r, s0.g, s0.b, s0.a, s1.r, s1.g, s1.b, s1.a );
  vec3 col = vec3( 0.0 );
  float total = 0.0;
  for ( int i = 0; i < 8; i++ ) {
    if ( w[i] <= 0.01 ) continue;
    col += texture( tGroundLayers, vec3( local / uGroundTiling[i], float( i ) ) ).rgb * uGroundTint[i] * w[i];
    total += w[i];
  }
  return col / max( total, 1e-4 );
}
`

const GROUND_APPLY = /* glsl */ `
{
  vec3 wp = vSurfWorld;
  float blendM = max( uGroundBlend.x, 0.01 );
  float ground = uGroundBlend.w;
  bool terrain = uGroundBlend.z > 0.5;
  vec2 local = wp.xz - uGroundOrigin.xz;
  if ( terrain && all( lessThan( abs( local ), vec2( uGroundTerrain.z ) ) ) ) ground = surfGroundHeight( local ) + uGroundOrigin.y;
  else terrain = false;
  float above = wp.y - ground;
  float ragged = ( surfNoise3( wp * 2.7 ) - 0.5 ) * 0.7 + ( surfNoise3( wp * 9.0 ) - 0.5 ) * 0.3;
  float t = 1.0 - smoothstep( 0.0, blendM, above + ragged * blendM * 0.6 );
  // Faces turned up take the ground most (dirt settles on ledges), sides less.
  float up = clamp( surfGeomNormal().y * 0.4 + 0.75, 0.6, 1.0 );
  if ( terrain && uGroundBlend.x > 0.0 ) {
    vec3 g = surfGroundColor( local );
    diffuseColor.rgb = mix( diffuseColor.rgb, g, t * up );
    roughnessFactor = mix( roughnessFactor, 0.95, t * up );
    metalnessFactor = mix( metalnessFactor, 0.0, t );
  }
  float contact = 1.0 - smoothstep( 0.0, 0.08 + blendM * 0.6, above );
  diffuseColor.rgb *= 1.0 - uGroundBlend.y * 0.6 * contact;
}
`

/**
 * The weather's wetness on any surface: porous things darken most, everything turns glossier, and water
 * stands first in the low parts (cracks, mortar, hollows of layered materials) of flat ground, spreading as
 * wetness rises. Rain rings on the standing water.
 */
const WET_APPLY = /* glsl */ `
{
  float wAmt = uSurfWeather.x;
  if ( wAmt > 0.002 ) {
    vec3 gW = surfGeomNormal();
    float flatness = smoothstep( 0.72, 0.96, gW.y );
    #ifdef SURF_SLICES
      float low = clamp( surfCrev * 1.3 + ( 1.0 - surfH ) * 0.55, 0.0, 1.0 );
    #else
      float low = 0.45;
    #endif
    float field = low * 0.6 + surfNoise3( vSurfWorld * 0.3 ) * 0.28 + surfNoise3( vSurfWorld * 1.9 ) * 0.12;
    float T = 1.1 - wAmt * 0.62;
    float pud = smoothstep( T, T + 0.07, field ) * flatness * smoothstep( 0.3, 0.55, wAmt );
    float damp = wAmt * mix( 0.65, 1.0, flatness );
    float r0 = roughnessFactor;
    diffuseColor.rgb *= mix( 1.0, mix( 0.78, 0.5, r0 ), damp );
    roughnessFactor = mix( r0, r0 * 0.35 + 0.05, damp );
    diffuseColor.rgb *= mix( 1.0, 0.8, pud );
    roughnessFactor = mix( roughnessFactor, 0.02, pud );
    surfStandingWater = max( surfStandingWater, pud );
    if ( pud > 0.001 ) {
      vec3 nW = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
      nW = normalize( mix( nW, gW, pud ) );
      if ( uSurfWeather.z > 0.0 ) {
        vec2 rp = surfRipples( vSurfWorld.xz, uSurfWeather.y ) * uSurfWeather.z * pud;
        nW = normalize( nW + vec3( rp.x, 0.0, rp.y ) );
      }
      normal = normalize( ( viewMatrix * vec4( nW, 0.0 ) ).xyz );
    }
  }
}
`

const BEFORE_LIGHTS = '#include <lights_physical_fragment>'

/**
 * Standing water reflects the sky clearly (the environment at its own sharp roughness, with water's
 * Fresnel, stronger than a dry surface's 4%), so puddles read as water and not dark patches; under a
 * closed cloud cover the sun's own glint on it fades (the sun is spread across the sky).
 */
const STANDING_WATER = /* glsl */ `
#include <lights_fragment_end>
if ( surfStandingWater > 0.001 ) {
  float swNV = saturate( dot( normal, geometryViewDir ) );
  float swFresnel = 0.02 + 0.98 * pow( 1.0 - swNV, 5.0 );
  #if defined( RE_IndirectSpecular ) && defined( USE_ENVMAP )
    reflectedLight.indirectSpecular += radiance * surfStandingWater * ( 0.1 + swFresnel * 0.7 );
  #endif
  reflectedLight.directSpecular *= 1.0 - surfStandingWater * uSurfWeather.w * 0.85;
}
`

/** Patches decals and ground blending into a compiled program's source. */
export function injectSurfaceFeatures(shader: WebGLProgramParametersWithUniforms, features: SurfaceFeatures | undefined): void {
  // Wet weather only once there is some (extras.ts).
  const wet = !!features?.wet && shaderHas(shader, 'wet')
  if (!features || (!features.decals && !features.ground && !wet)) return
  if (!shader.fragmentShader.includes(BEFORE_LIGHTS)) return
  ensureSurfaceVaryings(shader)
  let pars = ''
  let apply = ''
  if (features.decals || wet) {
    Object.assign(shader.uniforms, pick(['uSurfWeather']))
    pars += WEATHER_PARS
  }
  if (features.ground) {
    Object.assign(shader.uniforms, features.ground)
    pars += GROUND_PARS
    apply += GROUND_APPLY
  }
  if (features.decals) {
    Object.assign(shader.uniforms, decalShared())
    pars += DECAL_PARS
    apply += DECAL_APPLY
  }
  if (wet) apply += WET_APPLY
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', `${pars}\nvoid main() {`)
    .replace(BEFORE_LIGHTS, `${apply}\n${BEFORE_LIGHTS}`)
  if (features.decals || wet) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', STANDING_WATER)
}

function pick(names: string[]): SharedSurfaceUniforms {
  const out: SharedSurfaceUniforms = {}
  for (const name of names) out[name] = sharedSurfaceUniforms[name] ??= { value: null }
  return out
}

function decalShared(): SharedSurfaceUniforms {
  return pick(['tDecalData', 'tDecalCells', 'tDecalColor', 'tDecalNormal', 'uDecalGrid', 'uDecalGrid2'])
}

export function featuresKey(features: SurfaceFeatures | undefined): string {
  if (!features) return ''
  return `${features.decals ? '|dec' : ''}${features.ground ? '|gnd' : ''}${features.wet ? '|wet' : ''}`
}

type Compile = Material['onBeforeCompile']

/**
 * Lets a material the engine does not own (a Shape's own material, a
 * model's materials, the terrain's) take surface features: its own
 * `onBeforeCompile` runs first. Returns true when the program must rebuild.
 */
export function patchMaterial(material: Material, features: SurfaceFeatures | undefined): boolean {
  const data = material.userData as { surfaceFeatures?: SurfaceFeatures; surfaceWrapped?: boolean; surfaceKey?: string }
  const before = data.surfaceKey ?? ''
  data.surfaceFeatures = features
  const key = featuresKey(features)
  data.surfaceKey = key
  if (!data.surfaceWrapped && key) {
    data.surfaceWrapped = true
    const previous: Compile = material.onBeforeCompile
    const previousKey = material.customProgramCacheKey
    material.onBeforeCompile = function (shader, renderer) {
      previous.call(this, shader, renderer)
      injectSurfaceFeatures(shader, (this.userData as { surfaceFeatures?: SurfaceFeatures }).surfaceFeatures)
    }
    material.customProgramCacheKey = function () {
      return `${previousKey.call(this)}${featuresKey((this.userData as { surfaceFeatures?: SurfaceFeatures }).surfaceFeatures)}`
    }
  }
  if (before !== key) {
    material.needsUpdate = true
    return true
  }
  return false
}
