/**
 * Painted 2D depth in the compositor (see shared/layers2d/depth.ts): a
 * layer drawn in a pass of its own can be pulled toward the air's color
 * (haze) and softened (blur) before it is mixed onto the picture.
 *
 * Both work on the layer's own buffer (linear, premultiplied), so the
 * layer's transparency is respected: a blurred tree's edge fades out
 * without a dark or light fringe, and haze colors only what the layer
 * covers.
 *   - Haze is one quad from the buffer into a copy, mixing each pixel toward
 *     the air's color in display colors (so an amount means what it says),
 *     keeping its coverage.
 *   - Blur is a Gaussian at reduced resolution: the buffer is halved
 *     (a 4 x 4 tent per step, so moving art does not flicker) until the
 *     blur is at most a few pixels there, then blurred across and down.
 *     The compositor mixes the small result in (smoothly scaled up). The
 *     radius is in world units at the screen, so the look is the same at
 *     any window size.
 * Nothing here runs unless a layer has depth (no cost otherwise).
 */
import {
  HalfFloatType,
  LinearFilter,
  NoBlending,
  RGBAFormat,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type Texture,
} from 'three'
import type { Layer2D } from '@shared/layers2d/format'
import { blurShown, hazeShown } from '@shared/layers2d/depth'
import { COLOR_FUNCTIONS, QUAD_VERTEX } from './shaders'

/** A hex color as display (sRGB) values 0..1. */
function hexToDisplay(hex: string): [number, number, number] {
  let h = hex.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const n = Number.parseInt(h, 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/** Most taps on each side of the Gaussian. */
const MAX_TAPS = 12
/** Largest reduction of the buffer before blurring (1/16 of the size). */
const MAX_DOWN = 16
/** The blur at the reduced size stays at most this many of its pixels (sigma), so it stays smooth. */
const SIGMA_PER_LEVEL = 3

/**
 * Haze, mixed in display colors (as a painter mixes, and as the number reads: 0.3 is 30% of the way to
 * the air's color on screen; mixing linear light would let a bright color take over far more). The
 * layer's buffer is linear and premultiplied; light brighter than white (a lit layer's highlights) keeps
 * its extra, faded by the haze.
 */
const HAZE_FRAGMENT = /* glsl */ `
  ${COLOR_FUNCTIONS}
  uniform sampler2D tSource;
  uniform vec3 uColor;
  uniform float uAmount;
  varying vec2 vUv;
  void main() {
    vec4 c = texture2D( tSource, vUv );
    if ( c.a <= 1e-5 ) {
      gl_FragColor = c;
      return;
    }
    vec3 lin = max( c.rgb / c.a, 0.0 );
    vec3 mixed = toLinear( mix( toDisplay( lin ), uColor, uAmount ) ) + max( lin - 1.0, 0.0 ) * ( 1.0 - uAmount );
    gl_FragColor = vec4( mixed * c.a, c.a );
  }
`

/** Halves a picture with a 4 x 4 tent (weights 1 3 3 1): smooth enough that moving art does not flicker. */
const DOWN_FRAGMENT = /* glsl */ `
  uniform sampler2D tSource;
  uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    vec4 sum = vec4( 0.0 );
    for ( int j = 0; j < 4; j++ ) {
      float wy = ( j == 0 || j == 3 ) ? 1.0 : 3.0;
      for ( int i = 0; i < 4; i++ ) {
        float wx = ( i == 0 || i == 3 ) ? 1.0 : 3.0;
        sum += texture2D( tSource, vUv + vec2( float( i ) - 1.5, float( j ) - 1.5 ) * uTexel ) * wx * wy;
      }
    }
    gl_FragColor = sum / 64.0;
  }
`

/** One direction of a Gaussian blur (premultiplied colors, so coverage blurs with them). */
const GAUSS_FRAGMENT = /* glsl */ `
  uniform sampler2D tSource;
  uniform vec2 uStep;
  uniform float uSigma;
  uniform int uTaps;
  varying vec2 vUv;
  void main() {
    vec4 sum = texture2D( tSource, vUv );
    float total = 1.0;
    float k = -0.5 / ( uSigma * uSigma );
    for ( int i = 1; i <= ${MAX_TAPS}; i++ ) {
      if ( i > uTaps ) break;
      float x = float( i );
      float w = exp( x * x * k );
      sum += ( texture2D( tSource, vUv + uStep * x ) + texture2D( tSource, vUv - uStep * x ) ) * w;
      total += 2.0 * w;
    }
    gl_FragColor = sum / total;
  }
`

/**
 * How a blur of `sigma` device pixels is done: the reduction (1, 2, 4, 8 or
 * 16) and the Gaussian's sigma and taps at that size. The halving steps
 * blur a little themselves (a 4 x 4 tent per step: sigma about d / 2 in all),
 * which is taken off. Exported for tests.
 */
export function blurPlan(sigma: number): { down: number; sigma: number; taps: number } | null {
  if (!(sigma >= 0.35) || !Number.isFinite(sigma)) return null
  let down = 1
  while (sigma / down > SIGMA_PER_LEVEL && down < MAX_DOWN) down *= 2
  const chain = down > 1 ? 0.25 * (down * down - 1) : 0
  const s = Math.max(down > 1 ? 0.6 : 0.35, Math.sqrt(Math.max(0, sigma * sigma - chain)) / down)
  return { down, sigma: s, taps: Math.min(MAX_TAPS, Math.max(1, Math.ceil(s * 3))) }
}

/** Device pixels of blur (sigma) for a layer's `blur` (world units, the reach) at `unitsPerPixel`. */
export function blurSigma(blur: number, unitsPerPixel: number): number {
  if (!(blur > 0) || !(unitsPerPixel > 0)) return 0
  // The reach is about two standard deviations: what is past it is barely touched.
  return blur / unitsPerPixel / 2
}

function quad(fragmentShader: string, uniforms: Record<string, { value: unknown }>): ShaderMaterial {
  return new ShaderMaterial({ vertexShader: QUAD_VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, fog: false, blending: NoBlending })
}

/** Buffers of one view size (made when first needed). */
class DepthTargets {
  private readonly made = new Map<string, WebGLRenderTarget>()
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}

  get(name: string, w: number, h: number): WebGLRenderTarget {
    let t = this.made.get(name)
    if (!t) {
      t = new WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
        depthBuffer: false,
        type: HalfFloatType,
        format: RGBAFormat,
        minFilter: LinearFilter,
        magFilter: LinearFilter,
        generateMipmaps: false,
      })
      this.made.set(name, t)
    }
    return t
  }

  dispose(): void {
    for (const t of this.made.values()) t.dispose()
    this.made.clear()
  }
}

export interface DepthFrame {
  /** World units per device pixel this frame. */
  unitsPerPixel: number
  /** The scene is pixel art (blur only where a layer opts in). */
  pixelArt: boolean
  /** Size of the layer's buffer. */
  width: number
  height: number
}

/** Draws a layer's haze and blur (the compositor hands it the quad drawing). */
export class LayerDepth {
  private readonly haze: ShaderMaterial
  private readonly down: ShaderMaterial
  private readonly gauss: ShaderMaterial
  private sets: DepthTargets[] = []
  /** Blurred layers last frame (stats). */
  blurred = 0

  constructor(private readonly drawQuad: (material: ShaderMaterial, target: WebGLRenderTarget | null) => void) {
    this.haze = quad(HAZE_FRAGMENT, { tSource: { value: null }, uColor: { value: new Vector3(1, 1, 1) }, uAmount: { value: 0 } })
    this.down = quad(DOWN_FRAGMENT, { tSource: { value: null }, uTexel: { value: new Vector2() } })
    this.gauss = quad(GAUSS_FRAGMENT, { tSource: { value: null }, uStep: { value: new Vector2() }, uSigma: { value: 1 }, uTaps: { value: 1 } })
  }

  private targets(width: number, height: number): DepthTargets {
    const sets = this.sets
    let at = -1
    for (let i = 0; i < sets.length; i++) if (sets[i]!.width === width && sets[i]!.height === height) at = i
    if (at < 0) {
      const t = new DepthTargets(width, height)
      sets.push(t)
      // The view's size and one other (a preview or the layer thumbnails).
      while (sets.length > 2) sets.shift()!.dispose()
      return t
    }
    // The one used last goes to the end (moved in place: nothing is made per frame).
    const t = sets[at]!
    if (at !== sets.length - 1) {
      sets.splice(at, 1)
      sets.push(t)
    }
    return t
  }

  /**
   * Applies a layer's haze and blur; returns the picture to mix: the buffer
   * itself, a hazed copy, or a smaller blurred copy.
   */
  apply(layer: Layer2D, buffer: WebGLRenderTarget, frame: DepthFrame): Texture {
    if (hazeShown(layer)) {
      const hazed = this.targets(frame.width, frame.height).get('haze', buffer.width, buffer.height)
      const u = this.haze.uniforms
      u.tSource!.value = buffer.texture
      ;(u.uColor!.value as Vector3).fromArray(hexToDisplay(layer.haze!.color))
      u.uAmount!.value = Math.min(1, Math.max(0, layer.haze!.amount))
      this.drawQuad(this.haze, hazed)
      buffer = hazed
    }
    if (!blurShown(layer, frame.pixelArt)) return buffer.texture
    const plan = blurPlan(blurSigma(layer.blur ?? 0, frame.unitsPerPixel))
    if (!plan) return buffer.texture
    this.blurred++
    const T = this.targets(frame.width, frame.height)
    let source: WebGLRenderTarget = buffer
    for (let d = 2; d <= plan.down; d *= 2) {
      const next = T.get(`down${d}`, Math.ceil(frame.width / d), Math.ceil(frame.height / d))
      const u = this.down.uniforms
      u.tSource!.value = source.texture
      ;(u.uTexel!.value as Vector2).set(1 / source.width, 1 / source.height)
      this.drawQuad(this.down, next)
      source = next
    }
    const w = Math.ceil(frame.width / plan.down)
    const h = Math.ceil(frame.height / plan.down)
    const across = T.get(`across${plan.down}`, w, h)
    const done = T.get(`done${plan.down}`, w, h)
    const u = this.gauss.uniforms
    u.uSigma!.value = plan.sigma
    u.uTaps!.value = plan.taps
    u.tSource!.value = source.texture
    ;(u.uStep!.value as Vector2).set(1 / source.width, 0)
    this.drawQuad(this.gauss, across)
    u.tSource!.value = across.texture
    ;(u.uStep!.value as Vector2).set(0, 1 / h)
    this.drawQuad(this.gauss, done)
    return done.texture
  }

  /** Buffers are made again when next needed (a lost GPU context came back). */
  reset(): void {
    for (const s of this.sets) s.dispose()
    this.sets = []
  }

  dispose(): void {
    this.reset()
    this.haze.dispose()
    this.down.dispose()
    this.gauss.dispose()
  }
}
