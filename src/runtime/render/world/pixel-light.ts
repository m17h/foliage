/**
 * Stepped light for the 3D pixel look (environment.pixels `shades`): every lit
 * material takes the light of each lamp, torch and the sun in a few tones, the
 * way a pixel artist shades with a short ramp, instead of a smooth gradient.
 *
 * It works per light, inside three's lighting loop: how much of a light reaches
 * a point (its angle to the surface, its falloff with distance, the spot cone
 * and the shadow, 0..1) is rounded to `tones` steps (evenly spaced in value, so
 * a lantern's pool of light falls off in clean rings and a ball has a lit side,
 * a middle tone and a shade). The surface's own colors and textures are not
 * touched: only the light is stepped, so textures keep their detail and never
 * turn into noise (rounding the finished picture's brightness did that), and
 * facets of a low-poly model that face nearly the same way share one tone.
 * Soft sky light, the fill light and emissive parts stay smooth.
 *
 * Like indoor light (indoor.ts), the code is inside `#ifdef WORLD_PIXEL_LIGHT`
 * (added by the default onBeforeCompile that hands every material the fog
 * uniforms, fog.ts) and behind a uniform that is on only while a pixel-look
 * scene draws (begin/end), so thumbnails, bakes and other scenes are untouched.
 */
import { ShaderChunk, Vector4 } from 'three'
import { needExtra, shaderHas } from '../extras'
import '../lattice-hash'

/** x: tones (0 off); y: painted texture amount (0 off); z: meters per art pixel (ortho) or per meter of depth (perspective); w: 1 ortho. */
export const worldPixelLightUniforms = {
  worldPixelLight: { value: new Vector4(0, 0, 0.05, 1) },
  /** Rounded foliage (pixel-foliage.ts): how far leaves take the round normal of their crown, 0..1. */
  worldPixelRound: { value: 0 },
  /** Crispness (environment.pixels `crisp`), 0..1: terrain layers meet with hard edges instead of a soft band. */
  worldPixelCrisp: { value: 0 },
}

/**
 * Rounded foliage: meshes of leaf materials carry a `pixelRound` attribute (the direction from their
 * crown's center, pixel-foliage.ts) and the WORLD_PIXEL_ROUND define; while the look draws, their
 * light comes from that direction blended with the surface's own, so a crown is lit as one soft
 * shape (a lit top-left, a middle tone, a shaded underside) instead of facet by facet.
 */
const ROUND_VERTEX_PARS = /* glsl */ `
#ifdef WORLD_PIXEL_ROUND
	attribute vec3 pixelRound;
	varying vec3 vPixelRound;
#endif
`
const ROUND_VERTEX = /* glsl */ `
#ifdef WORLD_PIXEL_ROUND
	vPixelRound = normalMatrix * pixelRound;
#endif
`
const ROUND_NORMAL = /* glsl */ `
#if defined( WORLD_PIXEL_ROUND ) && defined( WORLD_PIXEL_LIGHT )
	// (A mesh without the attribute reads zeros: left as it is.)
	if ( worldPixelRound > 0.0 && dot( vPixelRound, vPixelRound ) > 1e-4 ) normal = normalize( mix( normal, normalize( vPixelRound ), worldPixelRound ) );
#endif
`

/** Declared for every material with the define (an unused varying costs nothing); written where three projects the vertex. */
const COMMON = /* glsl */ `
#ifdef WORLD_PIXEL_LIGHT
	varying vec3 vPixelLocal;
#endif
`

/** The surface's own position (scaled to meters), so painted texture stays on moving and turning things. */
const PROJECT = /* glsl */ `
#ifdef WORLD_PIXEL_LIGHT
	vPixelLocal = transformed * vec3( length( modelMatrix[ 0 ].xyz ), length( modelMatrix[ 1 ].xyz ), length( modelMatrix[ 2 ].xyz ) );
#endif
`

/**
 * Lit surfaces get painted clusters at the art-pixel scale: full strength on plain colors, less on
 * textured ones (a model's palette texture is flat colors too; a detailed picture keeps most of its own),
 * and less on walls than on what faces up.
 */
const PAINT = /* glsl */ `
#if defined( WORLD_PIXEL_LIT )
	if ( worldPixelLight.y > 0.0 ) {
		// Facing up (ground, treetops) full, walls about a third: clusters read as grass and leaves on the
		// one, and as blotches on plaster and planks on the other.
		vec3 pixelFace = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
		float pixelUp = abs( dot( pixelFace, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) );
		#ifdef USE_MAP
			diffuseColor.rgb = worldPixelPaint( diffuseColor.rgb, length( vViewPosition ), 0.6 * mix( 0.35, 1.0, pixelUp ) );
		#else
			diffuseColor.rgb = worldPixelPaint( diffuseColor.rgb, length( vViewPosition ), mix( 0.35, 1.0, pixelUp ) );
		#endif
	}
#endif
`

const PARS = /* glsl */ `
#ifdef WORLD_PIXEL_LIGHT
	#define WORLD_PIXEL_LIT
	uniform vec4 worldPixelLight;
	uniform float worldPixelRound;
	uniform float worldPixelCrisp;
	#ifdef WORLD_PIXEL_ROUND
		varying vec3 vPixelRound;
	#endif
	float worldPixelHash( vec3 p ) {
		p = fract( latticeCell( p ) * 0.3183099 + 0.1 );
		p *= 17.0;
		return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
	}
	float worldPixelNoise( vec3 x ) {
		vec3 i = floor( x );
		vec3 f = fract( x );
		f = f * f * ( 3.0 - 2.0 * f );
		const vec2 o = vec2( 0.0, 1.0 );
		return mix(
			mix( mix( worldPixelHash( i ), worldPixelHash( i + o.yxx ), f.x ), mix( worldPixelHash( i + o.xyx ), worldPixelHash( i + o.yyx ), f.x ), f.y ),
			mix( mix( worldPixelHash( i + o.xxy ), worldPixelHash( i + o.yxy ), f.x ), mix( worldPixelHash( i + o.xyy ), worldPixelHash( i + o.yyy ), f.x ), f.y ),
			f.z );
	}
	// Three tones of the surface's color in clusters a few art pixels wide: a cooler, deeper one and a
	// warmer, paler one around the color itself (a short hue-shifted ramp, as pixel artists paint).
	// \`depth\`: distance from the camera (perspective cameras' art pixels grow with it). Only lit materials with
	// colors call it (not ShadowMaterial, which has the light functions but no view position).
	vec3 worldPixelPaint( vec3 c, float depth, float share ) {
		float px = worldPixelLight.w > 0.5 ? worldPixelLight.z : worldPixelLight.z * depth;
		vec3 p = vPixelLocal / max( px, 1e-5 );
		// Clusters two to three art pixels across (leaf clumps, grains of stone): blobs of a whole tone
		// step several pixels wide read as camouflage, single pixels as noise.
		float n = 0.65 * worldPixelNoise( p / 2.4 ) + 0.35 * worldPixelNoise( p / 1.15 + 31.7 );
		// Strength on a square root, in linear color: 0.4 already reads as painted, 1 is bold. Dark
		// surfaces (rock in a cave, night) take little of it: there a step reads as a blotch, not a texture.
		float luma = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
		float a = sqrt( worldPixelLight.y * share ) * mix( 0.25, 1.0, smoothstep( 0.012, 0.16, luma ) );
		if ( n < 0.4 ) return c * mix( vec3( 1.0 ), vec3( 0.6, 0.64, 0.8 ), a );
		if ( n > 0.6 ) return min( c * mix( vec3( 1.0 ), vec3( 1.38, 1.32, 1.12 ), a ), vec3( 1.0 ) );
		return c;
	}
	// The share of a light reaching this point (angle, falloff, cone, shadow) rounded to a few tones,
	// evenly spaced in value (rounded on its square root), keeping the light's color.
	void worldPixelBand( inout IncidentLight light, vec3 base, vec3 normal ) {
		if ( worldPixelLight.x < 0.5 ) return;
		float full = max( max( base.r, base.g ), base.b );
		if ( full <= 0.0 ) return;
		float dotNL = saturate( dot( normal, light.direction ) );
		float reach = max( max( light.color.r, light.color.g ), light.color.b ) / full;
		float f = clamp( dotNL * reach, 0.0, 1.0 );
		float n = worldPixelLight.x;
		float v = floor( sqrt( f ) * n + 0.5 ) / n;
		light.color *= v * v / max( f, 1e-4 );
	}
#endif
`

/** `worldPixelBand( directLight, <light>.color, geometryNormal );` before each light's RE_Direct, named from its getXLightInfo call. */
export function bandLights(chunk: string): string {
  const call = 'RE_Direct( directLight,'
  let out = ''
  let from = 0
  for (;;) {
    const at = chunk.indexOf(call, from)
    if (at < 0) break
    const before = chunk.slice(0, at)
    const info = [...before.matchAll(/get\w+LightInfo\(\s*(\w+)\s*,/g)].pop()
    out += chunk.slice(from, at)
    if (info) out += `#ifdef WORLD_PIXEL_LIGHT\n\t\tworldPixelBand( directLight, ${info[1]}.color, geometryNormal );\n\t\t#endif\n\t\t`
    out += call
    from = at + call.length
  }
  return out + chunk.slice(from)
}

let installed = false

/** Adds stepped light to three's lighting chunks. Idempotent; runs on import. */
export function installPixelLight(): void {
  if (installed) return
  installed = true
  ShaderChunk.lights_pars_begin = ShaderChunk.lights_pars_begin + PARS
  ShaderChunk.lights_fragment_begin = bandLights(ShaderChunk.lights_fragment_begin)
  ShaderChunk.common = ShaderChunk.common + COMMON
  ShaderChunk.project_vertex = ShaderChunk.project_vertex + PROJECT + ROUND_VERTEX
  ShaderChunk.color_fragment = ShaderChunk.color_fragment + PAINT
  // A vertex-only chunk every material keeps (the world fog replaces fog_pars_vertex with its own).
  ShaderChunk.clipping_planes_pars_vertex = ShaderChunk.clipping_planes_pars_vertex + ROUND_VERTEX_PARS
  ShaderChunk.normal_fragment_maps = ShaderChunk.normal_fragment_maps + ROUND_NORMAL
}

installPixelLight()

/** Hands a shader the pixel-light uniform and, where the look is used (extras.ts), turns the code on (fog.ts's default onBeforeCompile and injectWorldFog call it). */
export function injectPixelLight(shader: { uniforms: Record<string, { value: unknown }>; fragmentShader: string; vertexShader?: string }): void {
  Object.assign(shader.uniforms, worldPixelLightUniforms)
  if (!shaderHas(shader, 'pixels')) return
  const define = '#define WORLD_PIXEL_LIGHT\n'
  if (!shader.fragmentShader.includes(define)) shader.fragmentShader = define + shader.fragmentShader
  if (typeof shader.vertexShader === 'string' && !shader.vertexShader.includes(define)) shader.vertexShader = define + shader.vertexShader
}

export interface PixelLightFrame {
  /** Steps of light (0 smooth). */
  tones: number
  /** Painted texture on plain surfaces, 0..1 (0 none). */
  texture: number
  /** Meters per art pixel (ortho), or per meter of depth (perspective). */
  pixelSize: number
  ortho: boolean
  /** Rounded foliage, 0..1 (0 off). */
  round?: number
  /** Crispness, 0..1 (0 off). */
  crisp?: number
}

/** The pixel look's light and painted texture while its scene draws; `null`: off (other scenes, bakes, thumbnails). */
export function setPixelLight(frame: PixelLightFrame | null): void {
  const v = worldPixelLightUniforms.worldPixelLight.value
  if (!frame) {
    v.x = 0
    v.y = 0
    worldPixelLightUniforms.worldPixelRound.value = 0
    worldPixelLightUniforms.worldPixelCrisp.value = 0
    return
  }
  needExtra('pixels')
  worldPixelLightUniforms.worldPixelRound.value = Math.max(0, Math.min(1, frame.round ?? 0))
  worldPixelLightUniforms.worldPixelCrisp.value = Math.max(0, Math.min(1, frame.crisp ?? 0))
  v.set(Math.max(0, Math.round(frame.tones)), Math.max(0, Math.min(1, frame.texture)), Math.max(1e-5, frame.pixelSize), frame.ortho ? 1 : 0)
}

/** Light in `tones` steps while a pixel-look scene draws (0: smooth); nothing painted. */
export function setPixelLightTones(tones: number): void {
  setPixelLight(tones > 0 ? { tones, texture: 0, pixelSize: 0.05, ortho: true } : null)
}
