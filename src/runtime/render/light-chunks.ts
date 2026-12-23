/**
 * Lit shaders skip lights that do not reach a pixel: a lamp out of range, a cone that points elsewhere, a dark
 * stand-in (light-room.ts). Three works out their share all the same and adds nothing; the picture is the
 * same to the bit, and many small lamps cost less.
 *
 * Lamps and spot lights without shadows are gone through in a loop. Three writes the code of a light once for each of them,
 * which the graphics driver then takes apart one by one: with 12 lamps a loop is made in half the time.
 */
import { ShaderChunk } from 'three'

/** `if ( directLight.visible ) { RE_Direct( directLight, ... ); }` for every light in three's loop. */
export function skipDarkLights(chunk: string): string {
  return chunk.replace(/^([ \t]*)(RE_Direct\( directLight,[^\n]*\);)/gm, '$1if ( directLight.visible ) {\n$1\t$2\n$1}')
}

const POINTS = /#pragma unroll_loop_start(\s+for \( int i = )0(; i < )NUM_POINT_LIGHTS(; i \+\+ \) \{([\s\S]*?)\n\t\})\s+#pragma unroll_loop_end/

const SPOTS = new RegExp(POINTS.source.replace('POINT', 'SPOT'))

/** Lamps with shadows or pictures as three does them (each has its own map), then the others in a loop. */
export function loopLamps(chunk: string): string {
  const inLoop = (text: string, pattern: RegExp, all: string, special: string, light: string, own: RegExp) =>
    text.replace(pattern, (whole: string, start: string, less: string, rest: string) => {
      const plain = rest.replace(own, '').replace(`${light} = ${light}s[ i ];`, (line) => `${line}\n\n\t\tif ( ${light}.color == vec3( 0.0 ) ) continue;`)
      return `${whole.replace(all, special)}\n${start}${special}${less}${all}${plain}`
    })
  const points = inLoop(chunk, POINTS, 'NUM_POINT_LIGHTS', 'NUM_POINT_LIGHT_SHADOWS', 'pointLight', /#if defined\( USE_SHADOWMAP \)[\s\S]*?#endif/)
  // Those with a shadow, a picture or both come first.
  return inLoop(points, SPOTS, 'NUM_SPOT_LIGHTS', 'NUM_SPOT_LIGHT_COORDS', 'spotLight', /#if \( UNROLLED_LOOP_INDEX[\s\S]* getShadow\([\s\S]*?#endif/)
}

/** Suns and other directional lights count as reaching everything: not when they are dark. */
export function darkSuns(chunk: string): string {
  return chunk
    .replace('light.color = sunLight.color;\n\t\tlight.direction = sunLight.direction;\n\t\tlight.visible = true;', 'light.color = sunLight.color;\n\t\tlight.direction = sunLight.direction;\n\t\tlight.visible = ( light.color != vec3( 0.0 ) );')
    .replace('light.color = directionalLight.color;\n\t\tlight.direction = directionalLight.direction;\n\t\tlight.visible = true;', 'light.color = directionalLight.color;\n\t\tlight.direction = directionalLight.direction;\n\t\tlight.visible = ( light.color != vec3( 0.0 ) );')
}

let installed = false

/** Changes three's lighting chunks. Idempotent; runs on import. */
export function installLightSkipping(): void {
  if (installed) return
  installed = true
  ShaderChunk.lights_fragment_begin = skipDarkLights(loopLamps(ShaderChunk.lights_fragment_begin))
  ShaderChunk.lights_pars_begin = darkSuns(ShaderChunk.lights_pars_begin)
}

installLightSkipping()
