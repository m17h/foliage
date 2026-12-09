/**
 * The post-processing stack, shared by the game and the editor viewport:
 *
 *   scene      -> HDR target (half float, MSAA on medium/high, depth texture)
 *   AO         -> half-resolution ambient occlusion from the depth (no second
 *                 scene pass), then a depth-aware blur
 *   bloom      -> threshold + mip chain down and back up (dual filter)
 *   final      -> AO, bloom, exposure, white balance, tone mapping, grade,
 *                 vignette and dithering, written in sRGB; it also writes the
 *                 scene's depth so the editor's grid and helpers drawn after
 *                 it are hidden behind objects as before
 *   FXAA       -> on low quality, where MSAA is off
 *
 * Everything renders into reused targets sized to the drawing buffer.
 */
import {
  AddEquation,
  AlwaysDepth,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DepthTexture,
  FloatType,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Mesh,
  NearestFilter,
  NoBlending,
  OneFactor,
  OrthographicCamera,
  RedFormat,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type Camera,
  type Scene,
  type WebGLRenderer,
  type DepthTexture as DepthTextureType,
} from 'three'
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js'
import type { Look } from '@shared/look/schema'
import { bloomStrength, gradeParams, TONE_MAPPING_INDEX, type QualitySettings } from './settings'
import { frameProfile, GPU, STAGE } from '../../perf/profile'

const quadVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4( position.xy, 0.0, 1.0 );
  }
`

const aoFragment = /* glsl */ `
  #define MAX_SAMPLES 16
  uniform sampler2D tDepth;
  uniform mat4 uProjInv;
  uniform mat4 uProj;
  uniform vec2 uTexel;
  uniform float uRadius;
  uniform int uSamples;
  varying vec2 vUv;

  vec3 viewPos( vec2 uv, float d ) {
    vec4 p = uProjInv * vec4( uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 );
    return p.xyz / p.w;
  }

  // Every depth read names one full-resolution texel and rebuilds the position at that texel's
  // centre. This pass runs at half resolution, so its pixel centres fall exactly on the borders
  // between depth texels: a plain nearest lookup there picks either side by rounding, and on
  // some screen rows the centre and its neighbour came from the same texel. The normal built from
  // them was wrong and flat ground got dark horizontal stripes at fixed screen rows.
  ivec2 depthMax;
  vec3 viewAt( ivec2 t, out float d ) {
    t = clamp( t, ivec2( 0 ), depthMax );
    d = texelFetch( tDepth, t, 0 ).r;
    return viewPos( ( vec2( t ) + 0.5 ) * uTexel, d );
  }

  void main() {
    depthMax = textureSize( tDepth, 0 ) - 1;
    // The texel below and left of this pixel's centre (the same choice on every row and column).
    ivec2 c = ivec2( floor( vUv / uTexel - 0.5 ) );
    float d;
    vec3 p = viewAt( c, d );
    if ( d >= 0.99999 ) { gl_FragColor = vec4( 1.0 ); return; }
    vec2 cuv = ( vec2( c ) + 0.5 ) * uTexel;
    // Normal from the nearer neighbours on each axis (stable at depth edges).
    float nd;
    vec3 px1 = viewAt( c + ivec2( 1, 0 ), nd );
    vec3 px0 = viewAt( c - ivec2( 1, 0 ), nd );
    vec3 py1 = viewAt( c + ivec2( 0, 1 ), nd );
    vec3 py0 = viewAt( c - ivec2( 0, 1 ), nd );
    vec3 dx = abs( px1.z - p.z ) < abs( p.z - px0.z ) ? px1 - p : p - px0;
    vec3 dy = abs( py1.z - p.z ) < abs( p.z - py0.z ) ? py1 - p : p - py0;
    vec3 n = normalize( cross( dx, dy ) );

    float ortho = uProj[ 3 ][ 3 ];
    float screenRadius = uRadius * uProj[ 1 ][ 1 ] * 0.5 / mix( max( -p.z, 0.05 ), 1.0, ortho );
    screenRadius = min( screenRadius, 0.12 );
    float aspect = uTexel.y / uTexel.x;
    // Each pixel turns its sample pattern by one of 16 steps, laid out as a 4x4 Bayer tile: the
    // blur's 4x4 footprint holds every step once, so the pattern averages out completely instead of
    // leaving the faint diagonal hatching a per-pixel gradient noise left in contact shadows.
    ivec2 cell = ivec2( gl_FragCoord.xy ) & 3;
    int bayer[ 16 ] = int[ 16 ]( 0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5 );
    float noise = ( float( bayer[ cell.y * 4 + cell.x ] ) + 0.5 ) / 16.0;
    float sum = 0.0;
    for ( int i = 0; i < MAX_SAMPLES; i ++ ) {
      if ( i >= uSamples ) break;
      float t = ( float( i ) + 0.5 ) / float( uSamples );
      float angle = float( i ) * 2.39996323 + noise * 6.2831853;
      vec2 offset = vec2( cos( angle ) / aspect, sin( angle ) ) * screenRadius * mix( 0.15, 1.0, t * t );
      float sd;
      vec3 q = viewAt( ivec2( floor( ( cuv + offset ) / uTexel ) ), sd );
      vec3 v = q - p;
      float vv = dot( v, v );
      float vn = dot( v, n );
      float range = 1.0 - smoothstep( uRadius * 0.6, uRadius * 1.6, sqrt( vv ) );
      sum += max( 0.0, vn - 0.015 * uRadius ) / ( vv + 0.05 * uRadius * uRadius ) * range;
    }
    float ao = clamp( 1.0 - 1.6 * uRadius * sum / float( uSamples ), 0.0, 1.0 );
    gl_FragColor = vec4( ao * ao, 0.0, 0.0, 1.0 );
  }
`

const blurFragment = /* glsl */ `
  uniform sampler2D tAO;
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform float uNear;
  uniform float uFar;
  uniform float uOrtho;
  varying vec2 vUv;
  float linearDepth( float d ) {
    if ( uOrtho > 0.5 ) return uNear + d * ( uFar - uNear );
    float z = d * 2.0 - 1.0;
    return 2.0 * uNear * uFar / ( uFar + uNear - z * ( uFar - uNear ) );
  }
  // Depth at one definite full-resolution texel. These coordinates land on the borders between
  // depth texels, where a nearest lookup would pick either side by rounding (see the AO pass).
  vec2 depthSize;
  ivec2 texelOf( vec2 uv ) {
    return clamp( ivec2( floor( uv * depthSize - 0.5 ) ), ivec2( 0 ), ivec2( depthSize ) - 1 );
  }
  float depthAt( ivec2 t ) {
    return linearDepth( texelFetch( tDepth, clamp( t, ivec2( 0 ), ivec2( depthSize ) - 1 ), 0 ).r );
  }
  // What changes evenly across the screen on a flat surface: 1/depth in perspective, depth in ortho.
  float toPlane( float z ) { return uOrtho > 0.5 ? z : 1.0 / max( z, 1e-6 ); }
  float fromPlane( float v ) { return uOrtho > 0.5 ? v : 1.0 / max( v, 1e-6 ); }
  // Its change per texel along one axis: the gentler side (so an edge next to the pixel is not
  // followed), none when both sides jump (the pixel sits on a thin edge).
  float slopeOf( float c, float lo, float hi ) {
    float a = hi - c;
    float b = c - lo;
    float s = abs( a ) < abs( b ) ? a : b;
    return abs( s ) > 0.05 * abs( c ) ? 0.0 : s;
  }
  void main() {
    depthSize = vec2( textureSize( tDepth, 0 ) );
    ivec2 ct = texelOf( vUv );
    float center = depthAt( ct );
    float fc = toPlane( center );
    vec2 slope = vec2(
      slopeOf( fc, toPlane( depthAt( ct - ivec2( 1, 0 ) ) ), toPlane( depthAt( ct + ivec2( 1, 0 ) ) ) ),
      slopeOf( fc, toPlane( depthAt( ct - ivec2( 0, 1 ) ) ), toPlane( depthAt( ct + ivec2( 0, 1 ) ) ) ) );
    float sum = 0.0;
    float weight = 0.0;
    for ( int y = -2; y <= 1; y ++ ) {
      for ( int x = -2; x <= 1; x ++ ) {
        vec2 uv = vUv + ( vec2( float( x ), float( y ) ) + 0.5 ) * uTexel;
        ivec2 t = texelOf( uv );
        float z = depthAt( t );
        // Compared with where the centre's surface would be there, not with the centre's own depth:
        // ground seen at a low angle changes depth from row to row, and comparing with the centre
        // shut out the rows above and below, so the blur could not smooth the sampling pattern.
        float expected = fromPlane( fc + dot( slope, vec2( t - ct ) ) );
        float w = 1.0 / ( 1e-3 + abs( z - expected ) / max( center, 1e-3 ) * 40.0 );
        sum += texture2D( tAO, uv ).r * w;
        weight += w;
      }
    }
    gl_FragColor = vec4( sum / weight, 0.0, 0.0, 1.0 );
  }
`

const bloomPrefilter = /* glsl */ `
  uniform sampler2D tSource;
  uniform vec2 uTexel;
  uniform float uThreshold;
  varying vec2 vUv;
  vec3 tap( vec2 o ) { return texture2D( tSource, vUv + o * uTexel ).rgb; }
  void main() {
    vec3 c = ( tap( vec2( -1.0, -1.0 ) ) + tap( vec2( 1.0, -1.0 ) ) + tap( vec2( -1.0, 1.0 ) ) + tap( vec2( 1.0, 1.0 ) ) ) * 0.25;
    float b = max( c.r, max( c.g, c.b ) );
    float knee = uThreshold * 0.5;
    float soft = clamp( b - uThreshold + knee, 0.0, 2.0 * knee );
    soft = soft * soft / ( 4.0 * knee + 1e-4 );
    float w = max( soft, b - uThreshold ) / max( b, 1e-4 );
    // Very bright pixels (the sun's disc) would make blocky sparkles: compress them.
    c = c * w;
    c /= 1.0 + max( c.r, max( c.g, c.b ) ) / 24.0;
    gl_FragColor = vec4( c, 1.0 );
  }
`

const bloomDown = /* glsl */ `
  uniform sampler2D tSource;
  uniform vec2 uTexel;
  varying vec2 vUv;
  vec3 tap( vec2 o ) { return texture2D( tSource, vUv + o * uTexel ).rgb; }
  void main() {
    vec3 c = tap( vec2( 0.0 ) ) * 0.125;
    c += ( tap( vec2( -1.0, -1.0 ) ) + tap( vec2( 1.0, -1.0 ) ) + tap( vec2( -1.0, 1.0 ) ) + tap( vec2( 1.0, 1.0 ) ) ) * 0.125;
    c += ( tap( vec2( -2.0, 0.0 ) ) + tap( vec2( 2.0, 0.0 ) ) + tap( vec2( 0.0, -2.0 ) ) + tap( vec2( 0.0, 2.0 ) ) ) * 0.0625;
    c += ( tap( vec2( -2.0, -2.0 ) ) + tap( vec2( 2.0, -2.0 ) ) + tap( vec2( -2.0, 2.0 ) ) + tap( vec2( 2.0, 2.0 ) ) ) * 0.03125;
    gl_FragColor = vec4( c, 1.0 );
  }
`

const bloomUp = /* glsl */ `
  uniform sampler2D tSource;
  uniform vec2 uTexel;
  uniform float uScatter;
  varying vec2 vUv;
  vec3 tap( vec2 o ) { return texture2D( tSource, vUv + o * uTexel ).rgb; }
  void main() {
    vec3 c = tap( vec2( 0.0 ) ) * 4.0;
    c += ( tap( vec2( -1.0, 0.0 ) ) + tap( vec2( 1.0, 0.0 ) ) + tap( vec2( 0.0, -1.0 ) ) + tap( vec2( 0.0, 1.0 ) ) ) * 2.0;
    c += tap( vec2( -1.0, -1.0 ) ) + tap( vec2( 1.0, -1.0 ) ) + tap( vec2( -1.0, 1.0 ) ) + tap( vec2( 1.0, 1.0 ) );
    gl_FragColor = vec4( c / 16.0 * uScatter, 1.0 );
  }
`

const finalFragment = /* glsl */ `
  #include <tonemapping_pars_fragment>
  uniform sampler2D tColor;
  uniform sampler2D tBloom;
  uniform sampler2D tAO;
  uniform sampler2D tDepth;
  uniform float uUseAO;
  uniform float uAO;
  uniform float uBloom;
  uniform float uExposure;
  uniform int uToneMapping;
  uniform vec3 uWhiteBalance;
  uniform vec3 uLift;
  uniform vec3 uGamma;
  uniform vec3 uGain;
  uniform float uContrast;
  uniform float uSaturation;
  uniform float uVignette;
  uniform float uAspect;
  varying vec2 vUv;

  vec3 toSRGB( vec3 c ) {
    c = clamp( c, 0.0, 1.0 );
    return mix( c * 12.92, 1.055 * pow( c, vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) );
  }

  void main() {
    vec3 c = texture2D( tColor, vUv ).rgb;
    if ( uUseAO > 0.5 ) c *= mix( 1.0, texture2D( tAO, vUv ).r, uAO );
    if ( uBloom > 0.0 ) c += texture2D( tBloom, vUv ).rgb * uBloom;
    c *= uExposure * uWhiteBalance;
    if ( uToneMapping == 1 ) c = ACESFilmicToneMapping( c );
    else if ( uToneMapping == 2 ) c = AgXToneMapping( c );
    else c = NeutralToneMapping( c );
    vec3 s = toSRGB( c );
    float luma = dot( s, vec3( 0.2126, 0.7152, 0.0722 ) );
    s = mix( vec3( luma ), s, 1.0 + uSaturation );
    s = ( s - 0.5 ) * ( 1.0 + uContrast ) + 0.5;
    s = uGain * ( s + uLift * ( 1.0 - s ) );
    s = pow( max( s, vec3( 0.0 ) ), 1.0 / uGamma );
    vec2 q = ( vUv - 0.5 ) * vec2( uAspect, 1.0 );
    s *= 1.0 - uVignette * smoothstep( 0.25, 1.1, length( q ) * 1.15 );
    // Dither away banding in smooth gradients (sky).
    float n = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    s += ( n - 0.5 ) / 255.0;
    gl_FragColor = vec4( s, 1.0 );
    #ifdef WRITE_DEPTH
      gl_FragDepth = texture2D( tDepth, vUv ).r;
    #endif
  }
`

function quadMaterial(fragmentShader: string, uniforms: ShaderMaterial['uniforms'], defines: Record<string, string> = {}): ShaderMaterial {
  return new ShaderMaterial({ vertexShader: quadVertex, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false, fog: false })
}

function fxaaMaterial(): ShaderMaterial {
  const fragment = (FXAAShader.fragmentShader as string)
    .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse;\nuniform sampler2D tDepth;')
    .replace(
      'gl_FragColor = ApplyFXAA( tDiffuse, resolution.xy, vUv );',
      'gl_FragColor = ApplyFXAA( tDiffuse, resolution.xy, vUv );\n#ifdef WRITE_DEPTH\ngl_FragDepth = texture2D( tDepth, vUv ).r;\n#endif',
    )
  return new ShaderMaterial({
    vertexShader: quadVertex,
    fragmentShader: fragment,
    uniforms: { tDiffuse: { value: null }, tDepth: { value: null }, resolution: { value: new Vector2() } },
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  })
}

function target(width: number, height: number, options: ConstructorParameters<typeof WebGLRenderTarget>[2]): WebGLRenderTarget {
  return new WebGLRenderTarget(width, height, { depthBuffer: false, generateMipmaps: false, minFilter: LinearFilter, magFilter: LinearFilter, ...options })
}

export interface PostRenderOptions {
  /** Cheaper frame (camera moving in the editor): no ambient occlusion. */
  lite?: boolean
  /** Write the scene's depth into the screen's depth buffer (editor overlays are depth tested after). */
  writeDepth?: boolean
  /** Draw into this target (sRGB values in a linear 8-bit target) instead of the screen. */
  output?: WebGLRenderTarget | null
  /** Effects (runtime/effects/pass.ts): step aside before the scene is drawn... */
  beforeScene?(): void
  /** ...and are drawn after it, reading its depth, before bloom. */
  afterScene?(target: WebGLRenderTarget, depth: DepthTextureType): void
}

export class PostStack {
  private sceneTarget: WebGLRenderTarget | null = null
  private ldrTarget: WebGLRenderTarget | null = null
  private aoTarget: WebGLRenderTarget | null = null
  private aoBlurTarget: WebGLRenderTarget | null = null
  private bloomTargets: WebGLRenderTarget[] = []
  private width = 0
  private height = 0
  private msaa = -1
  private bloomLevels = -1
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly quad: Mesh
  private readonly ao = quadMaterial(aoFragment, {
    tDepth: { value: null },
    uProjInv: { value: new Matrix4() },
    uProj: { value: new Matrix4() },
    uTexel: { value: new Vector2() },
    uRadius: { value: 1 },
    uSamples: { value: 10 },
  })
  private readonly blur = quadMaterial(blurFragment, {
    tAO: { value: null },
    tDepth: { value: null },
    uTexel: { value: new Vector2() },
    uNear: { value: 0.1 },
    uFar: { value: 100 },
    uOrtho: { value: 0 },
  })
  private readonly prefilter = quadMaterial(bloomPrefilter, { tSource: { value: null }, uTexel: { value: new Vector2() }, uThreshold: { value: 1 } })
  private readonly down = quadMaterial(bloomDown, { tSource: { value: null }, uTexel: { value: new Vector2() } })
  private readonly up = quadMaterial(bloomUp, { tSource: { value: null }, uTexel: { value: new Vector2() }, uScatter: { value: 0.85 } })
  private readonly final = quadMaterial(finalFragment, {
    tColor: { value: null },
    tBloom: { value: null },
    tAO: { value: null },
    tDepth: { value: null },
    uUseAO: { value: 0 },
    uAO: { value: 0.5 },
    uBloom: { value: 0 },
    uExposure: { value: 1 },
    uToneMapping: { value: 0 },
    uWhiteBalance: { value: new Vector3(1, 1, 1) },
    uLift: { value: new Vector3() },
    uGamma: { value: new Vector3(1, 1, 1) },
    uGain: { value: new Vector3(1, 1, 1) },
    uContrast: { value: 0 },
    uSaturation: { value: 0 },
    uVignette: { value: 0 },
    uAspect: { value: 1 },
  })
  private readonly fxaa = fxaaMaterial()
  private look: Look | null = null
  private quality: QualitySettings | null = null
  /** Milliseconds the last frame's post passes were submitted in (CPU side). */
  lastSubmitMs = 0

  constructor() {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    this.quad = new Mesh(geometry, this.final)
    this.quad.frustumCulled = false
    this.up.blending = CustomBlending
    this.up.blendEquation = AddEquation
    this.up.blendSrc = OneFactor
    this.up.blendDst = OneFactor
    this.final.blending = NoBlending
  }

  /** Lightning: extra exposure, 0 none (set every frame by WorldLook.flash). */
  flash = 0

  configure(look: Look, quality: QualitySettings): void {
    this.look = look
    this.quality = quality
    const u = this.final.uniforms
    const grade = gradeParams(look)
    u.uExposure!.value = look.exposure
    u.uToneMapping!.value = TONE_MAPPING_INDEX[look.toneMapping]
    ;(u.uWhiteBalance!.value as Vector3).fromArray(grade.whiteBalance)
    ;(u.uLift!.value as Vector3).fromArray(grade.lift)
    ;(u.uGamma!.value as Vector3).fromArray(grade.gamma)
    ;(u.uGain!.value as Vector3).fromArray(grade.gain)
    u.uContrast!.value = grade.contrast
    u.uSaturation!.value = grade.saturation
    u.uVignette!.value = look.vignette
    u.uAO!.value = look.ao
  }

  /** The HDR target the scene is drawn into at this size (made if needed): shaders compiled for it match the frame's. */
  sceneTargetFor(width: number, height: number): WebGLRenderTarget {
    this.ensureTargets(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)))
    return this.sceneTarget!
  }

  private ensureTargets(width: number, height: number): void {
    const q = this.quality!
    const msaa = q.msaa
    const levels = q.bloomLevels
    if (this.sceneTarget && width === this.width && height === this.height && msaa === this.msaa && levels === this.bloomLevels) return
    this.disposeTargets()
    this.width = width
    this.height = height
    this.msaa = msaa
    this.bloomLevels = levels
    const depthTexture = new DepthTexture(width, height, FloatType)
    depthTexture.minFilter = NearestFilter
    depthTexture.magFilter = NearestFilter
    this.sceneTarget = new WebGLRenderTarget(width, height, {
      type: HalfFloatType,
      format: RGBAFormat,
      samples: msaa,
      depthBuffer: true,
      depthTexture,
      generateMipmaps: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    })
    this.ldrTarget = target(width, height, { type: UnsignedByteType, format: RGBAFormat })
    const hw = Math.max(1, Math.ceil(width / 2))
    const hh = Math.max(1, Math.ceil(height / 2))
    this.aoTarget = target(hw, hh, { type: UnsignedByteType, format: RedFormat })
    this.aoBlurTarget = target(hw, hh, { type: UnsignedByteType, format: RedFormat })
    let w = hw
    let h = hh
    for (let i = 0; i < levels; i++) {
      this.bloomTargets.push(target(w, h, { type: HalfFloatType, format: RGBAFormat }))
      w = Math.max(1, Math.ceil(w / 2))
      h = Math.max(1, Math.ceil(h / 2))
    }
  }

  private pass(renderer: WebGLRenderer, material: ShaderMaterial, output: WebGLRenderTarget | null, clear = true): void {
    this.quad.material = material
    renderer.setRenderTarget(output)
    if (clear && output) renderer.clear(true, false, false)
    renderer.render(this.quad, this.camera)
  }

  /** The scene's depth from the last `render` (effects that bend the picture hide behind what is in front), or null. */
  get sceneDepth(): DepthTextureType | null {
    return this.sceneTarget?.depthTexture ?? null
  }

  /** Renders `scene` through the stack to the screen (the default framebuffer). */
  render(renderer: WebGLRenderer, scene: Scene, camera: Camera, clearColor: { r: number; g: number; b: number }, options: PostRenderOptions = {}): void {
    if (!this.look || !this.quality) throw new Error('PostStack.configure must be called before render.')
    // A brief brightening (lightning, runtime/sound): multiplies the exposure while it lasts.
    this.final.uniforms.uExposure!.value = this.look.exposure * (1 + this.flash)
    const output = options.output ?? null
    const size = output ? _size.set(output.width, output.height) : renderer.getDrawingBufferSize(_size)
    const width = Math.max(1, Math.floor(size.x))
    const height = Math.max(1, Math.floor(size.y))
    this.ensureTargets(width, height)
    const look = this.look
    const q = this.quality
    const sceneTarget = this.sceneTarget!
    const depth = sceneTarget.depthTexture!

    // Scene, linear HDR.
    renderer.setRenderTarget(sceneTarget)
    renderer.setClearColor(_clear.set(clearColor.r, clearColor.g, clearColor.b), 1)
    renderer.clear(true, true, true)
    options.beforeScene?.()
    frameProfile.beginGpu(GPU.scene)
    renderer.render(scene, camera)
    if (options.afterScene) {
      const t = performance.now()
      frameProfile.beginGpu(GPU.effects)
      options.afterScene(sceneTarget, depth)
      frameProfile.add(STAGE.effects, performance.now() - t)
    }
    frameProfile.beginGpu(GPU.post)
    const submitted = performance.now()

    // Ambient occlusion.
    const useAO = q.ao && look.ao > 0.001 && !options.lite && (camera as { isPerspectiveCamera?: boolean; isOrthographicCamera?: boolean }).isPerspectiveCamera === true
    if (useAO) {
      const cam = camera as Camera & { near: number; far: number; isOrthographicCamera?: boolean }
      const a = this.ao.uniforms
      a.tDepth!.value = depth
      ;(a.uProjInv!.value as Matrix4).copy(camera.projectionMatrixInverse)
      ;(a.uProj!.value as Matrix4).copy(camera.projectionMatrix)
      ;(a.uTexel!.value as Vector2).set(1 / width, 1 / height)
      a.uRadius!.value = 0.9
      a.uSamples!.value = q.aoSamples
      this.pass(renderer, this.ao, this.aoTarget)
      const b = this.blur.uniforms
      b.tAO!.value = this.aoTarget!.texture
      b.tDepth!.value = depth
      ;(b.uTexel!.value as Vector2).set(1 / this.aoTarget!.width, 1 / this.aoTarget!.height)
      b.uNear!.value = cam.near
      b.uFar!.value = cam.far
      b.uOrtho!.value = cam.isOrthographicCamera ? 1 : 0
      this.pass(renderer, this.blur, this.aoBlurTarget)
    }

    // Bloom.
    const strength = bloomStrength(look.bloom)
    const levels = this.bloomTargets.length
    if (strength > 0 && levels > 0) {
      const first = this.bloomTargets[0]!
      const p = this.prefilter.uniforms
      p.tSource!.value = sceneTarget.texture
      ;(p.uTexel!.value as Vector2).set(1 / width, 1 / height)
      p.uThreshold!.value = 0.9
      this.pass(renderer, this.prefilter, first)
      for (let i = 1; i < levels; i++) {
        const source = this.bloomTargets[i - 1]!
        const d = this.down.uniforms
        d.tSource!.value = source.texture
        ;(d.uTexel!.value as Vector2).set(1 / source.width, 1 / source.height)
        this.pass(renderer, this.down, this.bloomTargets[i]!)
      }
      for (let i = levels - 2; i >= 0; i--) {
        const source = this.bloomTargets[i + 1]!
        const up = this.up.uniforms
        up.tSource!.value = source.texture
        ;(up.uTexel!.value as Vector2).set(1 / source.width, 1 / source.height)
        this.pass(renderer, this.up, this.bloomTargets[i]!, false)
      }
    }

    // Final: grade and output.
    const f = this.final.uniforms
    f.tColor!.value = sceneTarget.texture
    f.tBloom!.value = levels > 0 ? this.bloomTargets[0]!.texture : null
    f.tAO!.value = useAO ? this.aoBlurTarget!.texture : null
    f.tDepth!.value = depth
    f.uUseAO!.value = useAO ? 1 : 0
    f.uBloom!.value = levels > 0 ? strength : 0
    f.uAspect!.value = width / height
    const writeDepth = !!options.writeDepth && !output
    const fxaa = q.fxaa && look.antialias
    const writeFinalDepth = writeDepth && !fxaa
    this.final.depthTest = writeFinalDepth
    this.final.depthWrite = writeFinalDepth
    this.final.depthFunc = AlwaysDepth
    setDefine(this.final, 'WRITE_DEPTH', writeFinalDepth)
    this.pass(renderer, this.final, fxaa ? this.ldrTarget : output, !!fxaa)
    if (fxaa) {
      const x = this.fxaa.uniforms
      x.tDiffuse!.value = this.ldrTarget!.texture
      x.tDepth!.value = depth
      ;(x.resolution!.value as Vector2).set(1 / width, 1 / height)
      setDefine(this.fxaa, 'WRITE_DEPTH', writeDepth)
      this.fxaa.depthTest = writeDepth
      this.fxaa.depthWrite = writeDepth
      this.fxaa.depthFunc = AlwaysDepth
      this.pass(renderer, this.fxaa, output, false)
    }
    frameProfile.endGpu()
    this.lastSubmitMs = performance.now() - submitted
    frameProfile.add(STAGE.post, this.lastSubmitMs)
  }

  private disposeTargets(): void {
    this.sceneTarget?.depthTexture?.dispose()
    this.sceneTarget?.dispose()
    this.ldrTarget?.dispose()
    this.aoTarget?.dispose()
    this.aoBlurTarget?.dispose()
    for (const t of this.bloomTargets) t.dispose()
    this.bloomTargets = []
    this.sceneTarget = null
  }

  dispose(): void {
    this.disposeTargets()
    for (const m of [this.ao, this.blur, this.prefilter, this.down, this.up, this.final, this.fxaa]) m.dispose()
    this.quad.geometry.dispose()
  }
}

function setDefine(material: ShaderMaterial, name: string, on: boolean): void {
  const has = material.defines[name] !== undefined
  if (has === on) return
  if (on) material.defines[name] = ''
  else delete material.defines[name]
  material.needsUpdate = true
}

const _size = new Vector2()
const _clear = new Color()

/** The stack's fragment shaders (for tests). */
export const POST_SHADERS = { ao: aoFragment, blur: blurFragment, bloomPrefilter, bloomDown, bloomUp, final: finalFragment } as const
