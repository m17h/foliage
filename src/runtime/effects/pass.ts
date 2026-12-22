/**
 * The effects pass: how particles and mist are drawn when the picture goes
 * through the post stack (a 3D scene with a look). Right after the scene is
 * drawn into its HDR target, and before bloom, so fire glows:
 *
 *   - the scene is drawn without effects (they wait on their own render
 *     layer), its depth is ready;
 *   - effects are drawn reading that depth, so smoke and mist fade where
 *     they meet walls, rocks and characters instead of cutting hard lines
 *     into them (soft particles), and are hidden behind them;
 *   - High quality draws them at full resolution straight into the scene;
 *     Medium and Low into a half-resolution target (a quarter of the
 *     pixels: big smoke costs a quarter of the fill), mixed back in with an
 *     upsample that follows depth edges (Medium; Low blends plainly). The
 *     pixel look's picture is small: into a target of its full size.
 *
 * Without the post stack (plain scenes, 2D) effects are drawn with the scene
 * as before.
 */
import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type Camera,
  type DepthTexture,
  type Object3D,
  type WebGLRenderer,
} from 'three'
import type { Quality } from '@shared/look/schema'
import { compileObjects } from '../render/warmup'
import { effectDepth } from './material'

/** Render layer effects wait on while the scene is drawn. */
export const EFFECT_LAYER = 11
/** Heavy translucent effects (big smoke, mist, fireballs) wait here: they go to half resolution on Low and Medium. */
export const EFFECT_LAYER_HEAVY = 12

const compositeFragment = /* glsl */ `
  uniform sampler2D tParticles;
  uniform sampler2D tDepth;
  uniform vec2 uHalfTexel;
  uniform float uDepthAware;
  uniform vec4 uDepthInfo;
  varying vec2 vUv;
  float linearDepth( float d ) {
    if ( uDepthInfo.z > 0.5 ) return uDepthInfo.x + d * ( uDepthInfo.y - uDepthInfo.x );
    float z = d * 2.0 - 1.0;
    return 2.0 * uDepthInfo.x * uDepthInfo.y / ( uDepthInfo.y + uDepthInfo.x - z * ( uDepthInfo.y - uDepthInfo.x ) );
  }
  void main() {
    if ( uDepthAware < 0.5 ) {
      gl_FragColor = texture2D( tParticles, vUv );
      return;
    }
    // Depth-aware upsample: of the four half-resolution texels around this pixel, trust the ones
    // at the same depth as this pixel (no halos of smoke around a character's edge).
    vec2 hp = vUv / uHalfTexel - 0.5;
    vec2 f = fract( hp );
    vec2 base = ( floor( hp ) + 0.5 ) * uHalfTexel;
    float d0 = linearDepth( texture2D( tDepth, vUv ).r );
    vec4 sum = vec4( 0.0 );
    float wsum = 0.0;
    for ( int j = 0; j < 2; j ++ ) {
      for ( int i = 0; i < 2; i ++ ) {
        vec2 o = vec2( float( i ), float( j ) );
        vec2 uv = base + o * uHalfTexel;
        float bil = ( i == 0 ? 1.0 - f.x : f.x ) * ( j == 0 ? 1.0 - f.y : f.y );
        float di = linearDepth( texture2D( tDepth, uv ).r );
        float w = bil / ( 1e-3 + abs( d0 - di ) / max( d0, 1e-3 ) * 40.0 );
        sum += texture2D( tParticles, uv ) * w;
        wsum += w;
      }
    }
    gl_FragColor = sum / max( wsum, 1e-5 );
  }
`

const quadVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4( position.xy, 0.0, 1.0 );
  }
`

export interface PassSource {
  /** Every object the pass draws (effect meshes, mist). */
  passObjects(out: Object3D[]): void
}

const _size = new Vector2()

/** Drawn: it and everything above it up to the scene are visible (what the renderer's own walk would find). */
function shownIn(object: Object3D, root: Object3D): boolean {
  if (!object.visible) return false
  for (let up = object.parent; up; up = up.parent) {
    if (!up.visible) return false
    if (up === root) return true
  }
  return false
}

export class EffectsPass {
  private half: WebGLRenderTarget | null = null
  private readonly objects: Object3D[] = []
  private readonly saved: number[] = []
  private heavy = 0
  private readonly quad: Mesh<BufferGeometry, ShaderMaterial>
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  /** Milliseconds of CPU submitting the pass last frame. */
  lastMs = 0
  /** How the last frame drew effects ('full', 'half' or 'none'). */
  lastMode: 'full' | 'half' | 'none' = 'none'
  /**
   * The effects drawn on their own: a scene holding just them (they keep their parents and world
   * matrices), so each pass does not walk the whole scene to find them. Effect materials take
   * no scene lights; fog comes from the scene.
   */
  private readonly stage = new Scene()
  private readonly drawn: Object3D[] = []

  constructor(private readonly source: PassSource) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    const material = new ShaderMaterial({
      vertexShader: quadVertex,
      fragmentShader: compositeFragment,
      uniforms: {
        tParticles: { value: null },
        tDepth: { value: null },
        uHalfTexel: { value: new Vector2() },
        uDepthAware: { value: 0 },
        uDepthInfo: effectDepth.uDepthInfo,
      },
      depthTest: false,
      depthWrite: false,
      transparent: true,
    })
    material.blending = CustomBlending
    material.blendSrc = OneFactor
    material.blendDst = OneMinusSrcAlphaFactor
    material.blendSrcAlpha = OneFactor
    material.blendDstAlpha = OneMinusSrcAlphaFactor
    this.quad = new Mesh(geometry, material)
    this.quad.frustumCulled = false
    // A new effect may wait for its shader (render/warmup.ts).
    this.stage.userData.sceneObjects = true
  }

  /** Before the scene is drawn: effects step aside (their own layer). */
  before(): void {
    const list = this.objects
    list.length = 0
    this.source.passObjects(list)
    this.saved.length = 0
    this.heavy = 0
    for (const object of list) {
      if (object.userData.effectHeavy) this.heavy++
      this.saved.push(object.layers.mask)
      object.layers.set(object.userData.effectHeavy ? EFFECT_LAYER_HEAVY : EFFECT_LAYER)
    }
  }

  /**
   * After the scene: draw the effects reading its depth, into `target` (or half resolution, then mixed in).
   * `artPixels`: the pixel look, whose picture is small already: always at its full size.
   */
  after(renderer: WebGLRenderer, scene: Scene, camera: Camera, target: WebGLRenderTarget, depth: DepthTexture, quality: Quality, artPixels = false): void {
    const started = performance.now()
    const list = this.objects
    try {
      if (list.length === 0) {
        this.lastMode = 'none'
        return
      }
      const stage = this.stageFor(scene)
      const cam = camera as Camera & { near: number; far: number; isOrthographicCamera?: boolean }
      const info = effectDepth.uDepthInfo.value
      info.set(cam.near, cam.far, cam.isOrthographicCamera ? 1 : 0, 1)
      effectDepth.uSceneDepth.value = depth
      const halfRes = quality !== 'high' && !artPixels
      // Without multisampling (Low, the pixel look) the scene's depth is attached to the target itself: a draw into
      // the target that has it as a texture, read or not, is refused by WebGL and nothing of it shows.
      const readable = target.samples > 0
      const savedLayers = camera.layers.mask
      const savedAutoClear = renderer.autoClear
      const savedShadowAuto = renderer.shadowMap.autoUpdate
      const savedShadowNeeds = renderer.shadowMap.needsUpdate
      const savedBackground = scene.background
      renderer.autoClear = false
      renderer.shadowMap.autoUpdate = false
      renderer.shadowMap.needsUpdate = false
      scene.background = null
      // Sparks, trails and rings: full resolution. Where the depth cannot be read, these draw with the depth
      // test only (no soft edges; they are small).
      const drawFull = () => {
        camera.layers.set(EFFECT_LAYER)
        info.w = readable ? 1 : 0
        effectDepth.uSceneDepth.value = readable ? depth : null
        effectDepth.uDepthSize.value.set(target.width, target.height)
        renderer.setRenderTarget(target)
        renderer.render(stage, camera)
        info.w = 1
        effectDepth.uSceneDepth.value = depth
      }
      try {
        if (!halfRes && readable) {
          this.lastMode = 'full'
          camera.layers.set(EFFECT_LAYER)
          camera.layers.enable(EFFECT_LAYER_HEAVY)
          effectDepth.uDepthSize.value.set(target.width, target.height)
          renderer.setRenderTarget(target)
          renderer.render(stage, camera)
        } else if (this.heavy === 0) {
          this.lastMode = 'full'
          drawFull()
        } else {
          camera.layers.set(EFFECT_LAYER_HEAVY)
          this.lastMode = halfRes ? 'half' : 'full'
          const w = Math.max(1, halfRes ? Math.ceil(target.width / 2) : target.width)
          const h = Math.max(1, halfRes ? Math.ceil(target.height / 2) : target.height)
          if (!this.half || this.half.width !== w || this.half.height !== h) {
            this.half?.dispose()
            this.half = new WebGLRenderTarget(w, h, { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false })
          }
          effectDepth.uDepthSize.value.set(w, h)
          renderer.setRenderTarget(this.half)
          renderer.setClearColor(0x000000, 0)
          renderer.clear(true, false, false)
          renderer.render(stage, camera)
          // Mix back in, by depth where it can be read; a plain blend elsewhere.
          const u = this.quad.material.uniforms
          u.tParticles!.value = this.half.texture
          u.tDepth!.value = readable ? depth : null
          u.uDepthAware!.value = readable && halfRes ? 1 : 0
          ;(u.uHalfTexel!.value as Vector2).set(1 / w, 1 / h)
          renderer.setRenderTarget(target)
          renderer.render(this.quad, this.quadCamera)
          drawFull()
        }
      } finally {
        camera.layers.mask = savedLayers
        renderer.autoClear = savedAutoClear
        renderer.shadowMap.autoUpdate = savedShadowAuto
        renderer.shadowMap.needsUpdate = savedShadowNeeds
        scene.background = savedBackground
        info.w = 0
        effectDepth.uSceneDepth.value = null
      }
    } finally {
      for (let i = 0; i < list.length; i++) list[i]!.layers.mask = this.saved[i]!
      list.length = 0
      this.lastMs = performance.now() - started
      void _size
    }
  }

  /** Asks for the shaders `objects` need here, and the mixing step's (the renderer's target is the scene's): effects not playing yet. */
  compile(renderer: WebGLRenderer, objects: readonly Object3D[], camera: Camera, scene: Scene): void {
    compileObjects(renderer, objects, camera, this.stageFor(scene))
    compileObjects(renderer, [this.quad], this.quadCamera, this.quad)
  }

  private stageFor(scene: Scene): Scene {
    const drawn = this.drawn
    drawn.length = 0
    for (const object of this.objects) if (shownIn(object, scene)) drawn.push(object)
    const stage = this.stage
    stage.fog = scene.fog
    stage.environment = scene.environment
    stage.environmentIntensity = scene.environmentIntensity
    stage.background = null
    // Their world matrices are current: nothing to update under the stage (it is not their parent).
    stage.matrixWorldAutoUpdate = false
    ;(stage as unknown as { children: Object3D[] }).children = drawn
    return stage
  }

  dispose(): void {
    this.half?.dispose()
    this.quad.geometry.dispose()
    this.quad.material.dispose()
  }
}
