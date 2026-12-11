/**
 * World fog: distance fog plus ground fog (denser low down), colored like the
 * sky's horizon and glowing toward the sun, for every material.
 *
 * three's fog chunks are replaced once, globally, before anything compiles:
 * the fog is computed from the world position (`vFogWorld`) instead of the
 * view depth. It is driven by an ordinary `FogExp2` (`density` per meter,
 * `color` the horizon color at right angles to the sun) plus a few shared
 * uniforms (ground fog, clear distance, the sun's glow) that a default
 * `onBeforeCompile` hands to every material. Materials with their own
 * `onBeforeCompile` call `injectWorldFog(shader)` to get them too; without
 * them a material still gets the same distance fog and color.
 *
 * Nothing changes without `scene.fog` (the chunks are inside `USE_FOG`), so
 * scenes without fog, the model baker and 2D scenes render exactly as before.
 */
import { Material, ShaderChunk, Vector3, Vector4 } from 'three'
import { injectIndoorLight } from './indoor'
import { injectPixelLight } from './pixel-light'

const parsVertex = /* glsl */ `
#ifdef USE_FOG
	varying float vFogDepth;
	varying vec3 vFogWorld;
#endif
`

const vertex = /* glsl */ `
#ifdef USE_FOG
	vFogDepth = - mvPosition.z;
	vec3 fogViewOffset = mvPosition.xyz - viewMatrix[ 3 ].xyz;
	vFogWorld = vec3( dot( viewMatrix[ 0 ].xyz, fogViewOffset ), dot( viewMatrix[ 1 ].xyz, fogViewOffset ), dot( viewMatrix[ 2 ].xyz, fogViewOffset ) );
#endif
`

/** GLSL shared with the sky shader (which fogs its own horizon with the same function). */
export const WORLD_FOG_FUNCTIONS = /* glsl */ `
	float worldFogMiePhase( float c ) {
		const float g = 0.78;
		const float g2 = g * g;
		return 0.1193662 * ( 1.0 - g2 ) * ( 1.0 + c * c ) / ( ( 2.0 + g2 ) * pow( max( 1e-4, 1.0 + g2 - 2.0 * g * c ), 1.5 ) );
	}
	float worldFogRayleighPhase( float c ) {
		return 0.0596831 * ( 1.0 + c * c );
	}
	// Optical depth of fog along a ray from \`origin\` in direction \`dir\` over \`dist\` meters.
	// params: x ground fog density at the base height, y its falloff per meter, z base height, w clear distance.
	float worldFogDepth( vec3 origin, vec3 dir, float dist, float density, vec4 params ) {
		float d = max( dist - params.w, 0.0 );
		float tau = density * d;
		if ( params.x > 0.0 ) {
			float k = params.y * dir.y * d;
			float along = abs( k ) > 1e-3 ? ( 1.0 - exp( - k ) ) / k : 1.0 - 0.5 * k;
			tau += params.x * exp( - params.y * ( origin.y - params.z ) ) * d * along;
		}
		return tau;
	}
	vec3 worldFogTint( vec3 base, vec3 dir, vec3 sunDir, vec3 rayleigh, vec3 mie ) {
		float c = dot( dir, sunDir );
		return base + rayleigh * ( worldFogRayleighPhase( c ) - 0.0596831 ) + mie * ( worldFogMiePhase( c ) - worldFogMiePhase( 0.0 ) );
	}
`

const parsFragment = /* glsl */ `
#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float vFogDepth;
	varying vec3 vFogWorld;
	#ifdef FOG_EXP2
		uniform float fogDensity;
		uniform vec4 worldFogParams;
		uniform vec3 worldFogRayleigh;
		uniform vec3 worldFogMie;
		uniform vec3 worldFogSun;
		uniform vec4 worldCloudShadow;
		${WORLD_FOG_FUNCTIONS}
		float worldCloudHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
		float worldCloudNoise( vec2 p ) {
			vec2 i = floor( p );
			vec2 f = fract( p );
			f = f * f * ( 3.0 - 2.0 * f );
			return mix( mix( worldCloudHash( i ), worldCloudHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( worldCloudHash( i + vec2( 0.0, 1.0 ) ), worldCloudHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
		}
		// Shadows of the sky's clouds on the land: the cloud layer (900 m up) seen along the sun's ray, drifting with the sky.
		float worldCloudShade( vec3 p ) {
			vec3 s = worldFogSun;
			vec2 q = p.xz + s.xz / max( s.y, 0.12 ) * max( 0.0, 900.0 - p.y );
			// No texture (a sampler some materials would leave unbound): value noise, three octaves.
			vec2 uv = ( q / 3000.0 + worldCloudShadow.yz ) * 4.0;
			float n = worldCloudNoise( uv ) * 0.62 + worldCloudNoise( uv * 2.7 + 0.31 ) * 0.26 + worldCloudNoise( uv * 7.3 + 0.67 ) * 0.12;
			return 1.0 - smoothstep( worldCloudShadow.w - 0.04, worldCloudShadow.w + 0.18, n ) * worldCloudShadow.x;
		}
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
#endif
`

const fragment = /* glsl */ `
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
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTint, fogFactor );
#endif
`

/** Shared fog uniforms: every material compiled after `installWorldFog` reads these same objects. */
export const worldFogUniforms = {
  worldFogParams: { value: new Vector4(0, 0.1, 0, 0) },
  worldFogRayleigh: { value: new Vector3() },
  worldFogMie: { value: new Vector3() },
  worldFogSun: { value: new Vector3(0, 1, 0) },
  /** Cloud shadows: x strength (0 off), yz drift of the cloud layer, w the sky's cloud threshold (coverage). */
  worldCloudShadow: { value: new Vector4(0, 0, 0, 0.5) },
}

/** Direct light (sun) is dimmed under the clouds' shadows; sky light stays. Only with world fog (the world position comes from it). */
const cloudShadowLights = /* glsl */ `
#if defined( USE_FOG ) && defined( FOG_EXP2 )
	if ( worldCloudShadow.x > 0.0 ) {
		float cloudShade = worldCloudShade( vFogWorld );
		reflectedLight.directDiffuse *= cloudShade;
		reflectedLight.directSpecular *= cloudShade;
	}
#endif
`

/** Adds the shared fog uniforms to a shader in `onBeforeCompile`. */
export function injectWorldFog(shader: { uniforms: Record<string, { value: unknown }>; fragmentShader?: string }): void {
  Object.assign(shader.uniforms, worldFogUniforms)
  // Indoor light (indoor.ts) comes with the same uniforms.
  if (typeof shader.fragmentShader === 'string') {
    injectIndoorLight(shader as { uniforms: Record<string, { value: unknown }>; fragmentShader: string })
    // Stepped light for the 3D pixel look (pixel-light.ts) likewise.
    injectPixelLight(shader as { uniforms: Record<string, { value: unknown }>; fragmentShader: string })
  }
}

let installed = false

/** Replaces three's fog chunks and gives every material the fog uniforms. Idempotent; runs on import. */
export function installWorldFog(): void {
  if (installed) return
  installed = true
  ShaderChunk.fog_pars_vertex = parsVertex
  ShaderChunk.fog_vertex = vertex
  ShaderChunk.fog_pars_fragment = parsFragment
  ShaderChunk.fog_fragment = fragment
  ShaderChunk.lights_fragment_end = ShaderChunk.lights_fragment_end + cloudShadowLights
  // The default (a no-op) of every material that does not set its own.
  Material.prototype.onBeforeCompile = function worldFogCompile(shader: { uniforms: Record<string, { value: unknown }>; fragmentShader: string }) {
    Object.assign(shader.uniforms, worldFogUniforms)
    injectIndoorLight(shader)
    injectPixelLight(shader)
  }
}

installWorldFog()

/** Visibility of distance fog `amount` (0..1) as a density per meter (0 for none). */
export function fogDensityFor(amount: number): number {
  if (!(amount > 0)) return 0
  const a = Math.min(1, amount)
  // Distance at which 98% of the view is fog: ~2.6 km at 0.05, ~1.2 km at 0.15, ~170 m at 0.4, 6 m at 1.
  const visibility = Math.pow(10, 0.78 + 2.82 * Math.pow(1 - a, 1.3))
  return 3.9 / visibility
}

/** Ground fog `ground` (0..1) reaching up to `height` meters: [density at the ground, falloff per meter]. */
export function groundFogFor(ground: number, height: number): [number, number] {
  if (!(ground > 0)) return [0, 1]
  const visibility = 2 * Math.pow(10, 2.2 * (1 - Math.min(1, ground)))
  return [3.9 / visibility, 2.3 / Math.max(0.1, height)]
}
