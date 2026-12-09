/**
 * Color cycling on the GPU (shared/color-cycle.ts has the data and the step
 * maths). A `ColorCycler` holds one sprite's or tile map's cycles as a small
 * uniform table (up to 64 colors in up to 8 cycles) plus the offsets for the
 * current moment; `withColorCycles` patches a three.js material so every
 * texel whose color matches a cycle color (within its tolerance, compared in
 * display colors) shows the color its cycle has moved to. Objects without
 * cycles keep their shared materials and pay nothing.
 *
 * Time is the owner's to give: game time in Play (`advance(dt)` from the
 * sprite update, so pause and hit-stop freeze the colors), wall time in the
 * editor.
 */
import type { Material, WebGLProgramParametersWithUniforms } from 'three'
import {
  activeCycles,
  cycleRgb,
  cycleStep,
  DEFAULT_CYCLE_TOLERANCE,
  MAX_CYCLE_TABLE,
  MAX_CYCLES,
  type ColorCycle,
} from '@shared/color-cycle'

/**
 * Declarations and `applyColorCycles( linearRgb )`. Colors are compared in
 * display (sRGB) values, where pixel art's palette is exact, and the result
 * goes back to linear for the rest of the shader.
 */
export const COLOR_CYCLE_GLSL = /* glsl */ `
uniform vec3 uCycleColors[ ${MAX_CYCLE_TABLE} ];
uniform vec4 uCycles[ ${MAX_CYCLES} ];
uniform vec2 uCycleMix[ ${MAX_CYCLES} ];
uniform int uCycleCount;
vec3 cycleToDisplay( vec3 c ) {
  c = max( c, vec3( 0.0 ) );
  return mix( c * 12.92, pow( c, vec3( 1.0 / 2.4 ) ) * 1.055 - 0.055, step( vec3( 0.0031308 ), c ) );
}
vec3 cycleToLinear( vec3 c ) {
  return mix( c / 12.92, pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), step( vec3( 0.04045 ), c ) );
}
vec3 applyColorCycles( vec3 linearRgb ) {
  if ( uCycleCount <= 0 ) return linearRgb;
  vec3 s = cycleToDisplay( linearRgb );
  float best = 1e9;
  int bestCycle = -1;
  int bestK = 0;
  for ( int c = 0; c < ${MAX_CYCLES}; c++ ) {
    if ( c >= uCycleCount ) break;
    int start = int( uCycles[ c ].x + 0.5 );
    int count = int( uCycles[ c ].y + 0.5 );
    float tolerance = uCycleMix[ c ].y;
    for ( int k = 0; k < ${MAX_CYCLE_TABLE}; k++ ) {
      if ( k >= count ) break;
      vec3 d = abs( s - uCycleColors[ start + k ] );
      float m = max( d.r, max( d.g, d.b ) );
      if ( m <= tolerance && m < best ) {
        best = m;
        bestCycle = c;
        bestK = k;
      }
    }
  }
  if ( bestCycle < 0 ) return linearRgb;
  vec4 info = uCycles[ bestCycle ];
  int start = int( info.x + 0.5 );
  int count = int( info.y + 0.5 );
  int ia = bestK - int( info.z + 0.5 );
  int ib = bestK - int( info.w + 0.5 );
  ia = ia - count * int( floor( float( ia ) / float( count ) ) );
  ib = ib - count * int( floor( float( ib ) / float( count ) ) );
  vec3 shown = mix( uCycleColors[ start + ia ], uCycleColors[ start + ib ], uCycleMix[ bestCycle ].x );
  return cycleToLinear( shown );
}
`

export interface ColorCycleUniforms {
  uCycleColors: { value: Float32Array }
  uCycles: { value: Float32Array }
  uCycleMix: { value: Float32Array }
  uCycleCount: { value: number }
  [name: string]: { value: unknown }
}

/** The uniforms of a set of cycles and the clock that moves them. */
export class ColorCycler {
  readonly uniforms: ColorCycleUniforms = {
    uCycleColors: { value: new Float32Array(MAX_CYCLE_TABLE * 3) },
    uCycles: { value: new Float32Array(MAX_CYCLES * 4) },
    uCycleMix: { value: new Float32Array(MAX_CYCLES * 2) },
    uCycleCount: { value: 0 },
  }
  /** Seconds the colors have moved (already multiplied by `speed`). */
  time = 0
  /** Multiplier on every cycle's speed (game code: `sprite.cycles.speed`). */
  speed = 1
  /** Frozen: time does not move (game code: `sprite.cycles.pause()`). */
  paused = false
  /** Cycles switched off at runtime by name (game code). */
  readonly disabled = new Set<string>()
  private cycles: ColorCycle[] = []
  private names: string[] = []
  private key = ''
  private shown = ''

  /** Sets the cycles (a sheet's, then a sprite's own). Cheap when they did not change. Returns whether they did. */
  set(...lists: readonly (readonly ColorCycle[] | undefined | null)[]): boolean {
    const key = JSON.stringify(lists)
    if (key === this.key) return false
    this.key = key
    this.names = lists.flatMap((list) => (list ?? []).map((cycle, i) => cycle.name || `cycle ${i + 1}`))
    this.rebuild(lists)
    return true
  }

  private lists: readonly (readonly ColorCycle[] | undefined | null)[] = []

  private rebuild(lists: readonly (readonly ColorCycle[] | undefined | null)[]): void {
    this.lists = lists
    const disabled = this.disabled
    const filtered = disabled.size
      ? lists.map((list) => (list ?? []).map((cycle, i) => (disabled.has(cycle.name || `cycle ${i + 1}`) ? { ...cycle, on: false } : cycle)))
      : lists
    this.cycles = activeCycles(...filtered)
    const colors = this.uniforms.uCycleColors.value
    const info = this.uniforms.uCycles.value
    const mix = this.uniforms.uCycleMix.value
    colors.fill(0)
    info.fill(0)
    mix.fill(0)
    let start = 0
    this.cycles.forEach((cycle, c) => {
      cycle.colors.forEach((hex, k) => {
        const [r, g, b] = cycleRgb(hex)
        colors.set([r / 255, g / 255, b / 255], (start + k) * 3)
      })
      info[c * 4] = start
      info[c * 4 + 1] = cycle.colors.length
      // A hair over the tolerance: the GPU's color decode is not bit-exact.
      mix[c * 2 + 1] = ((cycle.tolerance ?? DEFAULT_CYCLE_TOLERANCE) + 0.75) / 255
      start += cycle.colors.length
    })
    this.uniforms.uCycleCount.value = this.cycles.length
    this.shown = ''
    this.writeSteps()
  }

  /** Names of every cycle given (on or off), for game code. */
  get cycleNames(): readonly string[] {
    return this.names
  }

  /** Some cycle is on: the owner needs a cycling material. */
  get active(): boolean {
    return this.cycles.length > 0
  }

  /** Switches a cycle on or off at runtime by name; false when there is no such cycle. */
  enable(name: string, on: boolean): boolean {
    if (!this.names.includes(name)) return false
    if (on === !this.disabled.has(name)) return true
    if (on) this.disabled.delete(name)
    else this.disabled.add(name)
    this.rebuild(this.lists)
    return true
  }

  /** Moves time on by `dt` seconds (unless paused). Returns whether what shows changed. */
  advance(dt: number): boolean {
    if (!this.cycles.length) return false
    if (!this.paused && dt > 0 && Number.isFinite(dt)) this.time += dt * Math.max(0, this.speed)
    return this.writeSteps()
  }

  /** Shows the cycles at `time` seconds. Returns whether what shows changed. */
  setTime(time: number): boolean {
    this.time = Number.isFinite(time) ? Math.max(0, time) : 0
    return this.writeSteps()
  }

  private writeSteps(): boolean {
    const info = this.uniforms.uCycles.value
    const mix = this.uniforms.uCycleMix.value
    let key = ''
    this.cycles.forEach((cycle, c) => {
      const step = cycleStep(cycle, this.time, c)
      info[c * 4 + 2] = step.a
      info[c * 4 + 3] = step.b
      mix[c * 2] = step.mix
      key += `${step.a},${step.b},${step.mix.toFixed(3)};`
    })
    if (key === this.shown) return false
    this.shown = key
    return true
  }
}

/**
 * Patches a built-in three.js material (MeshBasic/MeshStandard with a `map`)
 * to cycle colors with `uniforms`: the texel is recolored right after it is
 * read, before tint and lighting. Keeps any earlier `onBeforeCompile` patch.
 */
export function withColorCycles<M extends Material>(material: M, uniforms: ColorCycleUniforms): M {
  const before = material.onBeforeCompile
  const beforeKey = material.customProgramCacheKey.bind(material)
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer) => {
    before.call(material, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    shader.fragmentShader =
      COLOR_CYCLE_GLSL +
      shader.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.rgb = applyColorCycles( diffuseColor.rgb );')
  }
  material.customProgramCacheKey = () => `${beforeKey()}|color-cycles`
  material.needsUpdate = true
  return material
}

/**
 * Gives a ShaderMaterial (the 2D compositor's sprite materials) the cycles
 * of `cycler`, or takes them away (null / no cycle on). Its fragment shader
 * must call `applyColorCycles` under `#ifdef COLOR_CYCLES`.
 */
export function bindColorCycles(material: { defines?: Record<string, unknown>; uniforms: Record<string, { value: unknown }>; needsUpdate: boolean }, cycler: ColorCycler | null): void {
  const on = !!cycler?.active
  const defines = (material.defines ??= {})
  const had = 'COLOR_CYCLES' in defines
  if (on) {
    Object.assign(material.uniforms, cycler!.uniforms)
    if (!had) {
      defines.COLOR_CYCLES = ''
      material.needsUpdate = true
    }
  } else if (had) {
    delete defines.COLOR_CYCLES
    material.needsUpdate = true
  }
}
