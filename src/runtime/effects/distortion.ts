/**
 * Bending the picture (effect parts with `distort`: heat haze, shockwaves,
 * swirls, wobble). Two steps after the picture is finished (WorldLook.draw,
 * and the effect stage that serves the workbench and view_effect), before
 * the screen filters:
 *
 *   1. the bending particles are drawn into an offset buffer (half
 *      resolution, adding up where they overlap): how far each spot of the
 *      picture moves, and how much its colors split. They are hidden from
 *      every other draw (their own render layer, and invisible outside this
 *      pass), and in 3D hidden behind what is in front of them (the scene's
 *      depth, when the picture went through the post stack);
 *   2. the picture is copied and drawn again, each pixel reading from where
 *      its offset says. 2D pixel art moves whole art pixels: every art pixel
 *      of the screen's grid reads one offset (at its middle), rounded to
 *      whole art pixels, so the art moves in blocks and never smears; smooth
 *      pictures bend smoothly.
 *
 * Nothing at all happens while no bending particle is alive (`gather`).
 * Strong bends that fill much of the screen follow the player's "Shaking and
 * flashing" setting (`calm`, shared/effects/distort.ts `distortCalm`).
 */
import {
  BufferAttribute,
  Color,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  FramebufferTexture,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  OneFactor,
  OrthographicCamera,
  PerspectiveCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type Camera,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from 'three'
import { copyPictureTo } from '../render/copy-picture'
import { DISTORT_KINDS, distortCalm, type Distort } from '@shared/effects/distort'

/** Render layer bending particles wait on (only this pass's camera sees it). */
export const DISTORT_LAYER = 13

/** What a bending mesh carries (`mesh.userData.distort`), kept up to date by its EffectView. */
export interface DistortInfo {
  /** Alive particles to draw this frame. */
  active: boolean
  settings: Distort
  /** Art pixels per meter (0 smooth). */
  pixelsPerUnit: number
  /** Where its particles are (world), for how much of the screen it covers. */
  center: Vector3
  radius: number
}

/** Every bending mesh that exists (each pass picks those under its scene). */
const registry = new Set<Mesh>()

export function registerDistortMesh(mesh: Mesh): void {
  registry.add(mesh)
}

export function unregisterDistortMesh(mesh: Mesh): void {
  registry.delete(mesh)
}

/** Under `root` with everything above it shown (the renderer would draw it). */
function shownUnder(object: Object3D, root: Object3D): boolean {
  for (let up = object.parent; up; up = up.parent) {
    if (!up.visible) return false
    if (up === root) return true
  }
  return false
}

const vertexShader = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iColor;
attribute vec4 iVel;
attribute vec4 iMisc;
varying vec2 vQ;
varying float vAlpha;
varying float vRand;
varying float vHalf;
varying vec2 vToUv;
void main() {
  vec3 center = ( modelMatrix * vec4( iPos.xyz, 1.0 ) ).xyz;
  float size = iPos.w;
  vec3 camRight = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
  vec3 camUp = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
  vec3 world = center + ( camRight * position.x + camUp * position.y ) * size;
  vQ = position.xy * 2.0;
  vHalf = size * 0.5;
  vAlpha = iColor.a;
  vRand = iMisc.y;
  vec4 c = projectionMatrix * viewMatrix * vec4( center, 1.0 );
  // Meters at the particle -> a share of the screen.
  vToUv = vec2( projectionMatrix[ 0 ][ 0 ], projectionMatrix[ 1 ][ 1 ] ) * 0.5 / max( abs( c.w ), 1e-4 );
  gl_Position = projectionMatrix * viewMatrix * vec4( world, 1.0 );
}
`

const fragmentShader = /* glsl */ `
uniform float uKind;
uniform float uStrength;
uniform float uScale;
uniform float uSpeed;
uniform float uRing;
uniform float uSoft;
uniform float uSplit;
uniform float uTime;
uniform float uCalm;
uniform sampler2D uDepth;
uniform vec3 uDepthInfo; // on, width, height of the buffer drawn into
varying vec2 vQ;
varying float vAlpha;
varying float vRand;
varying float vHalf;
varying vec2 vToUv;
void main() {
  if ( uDepthInfo.x > 0.5 ) {
    float d = texture2D( uDepth, gl_FragCoord.xy / uDepthInfo.yz ).r;
    if ( gl_FragCoord.z > d + 1e-6 ) discard;
  }
  float r = length( vQ );
  if ( r >= 1.0 ) discard;
  float edge = 1.0 - smoothstep( 1.0 - max( uSoft, 0.02 ), 1.0, r );
  float s = uStrength * vAlpha * uCalm;
  vec2 p = vQ * vHalf / max( uScale, 1e-3 );
  float t = uTime * uSpeed;
  vec2 off = vec2( 0.0 );
  float split = 0.0;
  if ( uKind < 0.5 ) {
    // Heat haze: rows of air shimmer sideways, rising.
    float w = sin( p.y * 6.2832 - t * 5.0 + vRand * 6.2832 ) * 0.65 + sin( p.y * 13.7 + p.x * 4.1 - t * 8.3 + vRand * 3.1 ) * 0.35;
    off = vec2( w, 0.2 * sin( p.x * 9.0 + t * 4.0 + vRand * 5.0 ) ) * s * edge;
  } else if ( uKind < 1.5 ) {
    // Shockwave: a ring pushing the picture outward.
    float halfRing = max( uRing * 0.5, 0.01 );
    float d = abs( r - ( 1.0 - halfRing ) ) / halfRing;
    float prof = clamp( 1.0 - d, 0.0, 1.0 );
    prof = mix( smoothstep( 0.0, 0.3, prof ), prof * prof * ( 3.0 - 2.0 * prof ), uSoft );
    off = ( vQ / max( r, 1e-4 ) ) * prof * s;
    split = prof * uSplit * vAlpha * uCalm;
  } else if ( uKind < 2.5 ) {
    // Swirl: the picture turns round the middle (a real turn, so strong swirls twist instead of
    // smearing outward), most halfway out, where it moves about its strength.
    float fall = sin( 3.14159 * r ) * edge;
    float angle = 2.0 * s * fall * ( 1.0 + 0.3 * sin( r * 12.0 - t * 4.0 ) ) / max( vHalf, 1e-3 );
    float ca = cos( angle );
    float sa = sin( angle );
    off = ( vec2( ca * vQ.x - sa * vQ.y, sa * vQ.x + ca * vQ.y ) - vQ ) * vHalf;
  } else {
    // Wobble: slow waves both ways (underwater, dreams).
    off = vec2( sin( p.y * 6.2832 + t * 2.0 + vRand * 6.2832 ), cos( p.x * 5.0265 + t * 1.6 + vRand * 3.0 ) ) * s * edge;
  }
  gl_FragColor = vec4( off * vToUv, split, edge * vAlpha );
}
`

/** The material a bending part's particles are drawn with into the offset buffer. */
export function createDistortMaterial(settings: Distort): ShaderMaterial {
  const material = new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uKind: { value: Math.max(0, DISTORT_KINDS.indexOf(settings.kind)) },
      uStrength: { value: settings.strength },
      uScale: { value: settings.scale },
      uSpeed: { value: settings.speed },
      uRing: { value: settings.ring },
      uSoft: { value: settings.soft },
      uSplit: { value: settings.split },
      uTime: { value: 0 },
      uCalm: { value: 1 },
      uDepth: { value: null },
      uDepthInfo: { value: new Vector3(0, 1, 1) },
      // What every effect part's material has (the view sets them on all parts alike).
      uPixel: { value: new Vector3(0, 1, 1) },
      uOwnLight: { value: new Vector3() },
    },
    side: DoubleSide,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  })
  material.name = 'Effect bend'
  material.blending = CustomBlending
  material.blendSrc = OneFactor
  material.blendDst = OneFactor
  material.blendSrcAlpha = OneFactor
  material.blendDstAlpha = OneFactor
  return material
}

const compositeVertex = /* glsl */ `
void main() {
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`

const compositeFragment = /* glsl */ `
uniform sampler2D tPicture;
uniform sampler2D tOffset;
uniform vec2 uSize;
uniform vec3 uGrid; // screen pixels per art pixel (0 smooth), where the art's grid starts (x, y)
vec4 at( vec2 px ) {
  return texture2D( tPicture, ( floor( px ) + 0.5 ) / uSize );
}
void main() {
  vec2 frag = gl_FragCoord.xy;
  if ( uGrid.x > 0.5 ) {
    // Whole art pixels: each art pixel of the grid reads one offset and moves by whole art pixels.
    float a = uGrid.x;
    vec2 cell = floor( ( frag - uGrid.yz ) / a );
    vec2 middle = ( cell + 0.5 ) * a + uGrid.yz;
    vec4 o = texture2D( tOffset, middle / uSize );
    vec2 px = o.xy * uSize;
    vec2 shift = floor( px / a + 0.5 ) * a;
    vec2 src = frag - shift;
    vec4 c = at( src );
    float split = clamp( o.z, 0.0, 1.0 );
    if ( split > 0.02 ) {
      vec2 apart = floor( px * split / a + 0.5 ) * a;
      c.r = at( src - apart ).r;
      c.b = at( src + apart ).b;
    }
    gl_FragColor = c;
  } else {
    vec2 uv = frag / uSize;
    vec4 o = texture2D( tOffset, uv );
    vec4 c = texture2D( tPicture, uv - o.xy );
    float split = clamp( o.z, 0.0, 1.0 );
    if ( split > 0.001 ) {
      c.r = texture2D( tPicture, uv - o.xy * ( 1.0 + split ) ).r;
      c.b = texture2D( tPicture, uv - o.xy * ( 1.0 - split ) ).b;
    }
    gl_FragColor = c;
  }
}
`

const _size = new Vector2()
const _p = new Vector3()
const _cam = new Vector3()

export interface DistortApplyOptions {
  /** The scene's depth (3D through the post stack): bends hide behind what is in front of them. */
  depth?: Texture | null
}

export class DistortionPass {
  /** The player's "Shaking and flashing" as a scale (full 1, less 0.3, off 0); the game sets it. */
  calm = 1
  private readonly drawn: Mesh[] = []
  private readonly stage = new Scene()
  private offset: WebGLRenderTarget | null = null
  private source: FramebufferTexture | null = null
  private width = 0
  private height = 0
  private readonly quad: Mesh<BufferGeometry, ShaderMaterial>
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  /** Bending particles were drawn last frame (tests, the play report). */
  lastCount = 0

  constructor() {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    const material = new ShaderMaterial({
      vertexShader: compositeVertex,
      fragmentShader: compositeFragment,
      uniforms: { tPicture: { value: null }, tOffset: { value: null }, uSize: { value: new Vector2(1, 1) }, uGrid: { value: new Vector3(0, 0, 0) } },
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      toneMapped: false,
    })
    material.name = 'Effect bends'
    this.quad = new Mesh(geometry, material)
    this.quad.frustumCulled = false
    this.stage.matrixWorldAutoUpdate = false
  }

  /** Finds the bending particles alive under `root` this frame; false when there are none (then `apply` does nothing). */
  gather(root: Object3D): boolean {
    const list = this.drawn
    list.length = 0
    for (const mesh of registry) {
      const info = mesh.userData.distort as DistortInfo | undefined
      if (info?.active && shownUnder(mesh, root)) list.push(mesh)
    }
    return list.length > 0
  }

  /** Bending particles are waiting to be drawn (after `gather`). */
  get pending(): boolean {
    return this.drawn.length > 0
  }

  /**
   * Bends the finished picture in `output` (null: the canvas), which holds it now. Call `gather` first;
   * depth is left as it is.
   */
  apply(renderer: WebGLRenderer, camera: Camera, output: WebGLRenderTarget | null, options: DistortApplyOptions = {}): void {
    const list = this.drawn
    this.lastCount = list.length
    if (!list.length) return
    const size = output ? _size.set(output.width, output.height) : renderer.getDrawingBufferSize(_size)
    const width = Math.max(1, Math.floor(size.x))
    const height = Math.max(1, Math.floor(size.y))
    this.ensure(width, height)
    const offset = this.offset!
    const savedTarget = renderer.getRenderTarget()
    const savedAutoClear = renderer.autoClear
    const savedLayers = camera.layers.mask
    const savedClear = renderer.getClearColor(new Color())
    const savedAlpha = renderer.getClearAlpha()
    renderer.autoClear = false
    let pixelsPerUnit = 0
    try {
      // 1. Offsets.
      const depth = options.depth ?? null
      camera.getWorldPosition(_cam)
      const viewHeight = viewHeightAt(camera)
      for (const mesh of list) {
        const info = mesh.userData.distort as DistortInfo
        const u = (mesh.material as ShaderMaterial).uniforms
        u.uDepth!.value = depth
        ;(u.uDepthInfo!.value as Vector3).set(depth ? 1 : 0, offset.width, offset.height)
        const across = (info.radius * 2) / Math.max(1e-6, viewHeight(_p.copy(info.center).distanceTo(_cam)))
        u.uCalm!.value = distortCalm(info.settings.kind, across, this.calm)
        if (info.pixelsPerUnit > 0) pixelsPerUnit = info.pixelsPerUnit
        mesh.visible = true
      }
      ;(this.stage as unknown as { children: Object3D[] }).children = list
      camera.layers.set(DISTORT_LAYER)
      renderer.setRenderTarget(offset)
      renderer.setClearColor(0x000000, 0)
      renderer.clear(true, false, false)
      renderer.render(this.stage, camera)
      for (const mesh of list) mesh.visible = false
      ;(this.stage as unknown as { children: Object3D[] }).children = []
      // 2. The picture, bent.
      renderer.setRenderTarget(output)
      copyPictureTo(renderer, this.source!)
      const u = this.quad.material.uniforms
      u.tPicture!.value = this.source
      u.tOffset!.value = offset.texture
      ;(u.uSize!.value as Vector2).set(width, height)
      ;(u.uGrid!.value as Vector3).copy(pixelGrid(camera, pixelsPerUnit, width, height))
      renderer.render(this.quad, this.quadCamera)
    } finally {
      for (const mesh of list) mesh.visible = false
      camera.layers.mask = savedLayers
      renderer.autoClear = savedAutoClear
      renderer.setClearColor(savedClear, savedAlpha)
      renderer.setRenderTarget(savedTarget)
    }
  }

  private ensure(width: number, height: number): void {
    if (this.offset && this.width === width && this.height === height) return
    this.disposeTargets()
    this.width = width
    this.height = height
    this.offset = new WebGLRenderTarget(Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2)), {
      type: HalfFloatType,
      format: RGBAFormat,
      depthBuffer: false,
      generateMipmaps: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
    })
    this.source = new FramebufferTexture(width, height)
    this.source.minFilter = LinearFilter
    this.source.magFilter = LinearFilter
  }

  private disposeTargets(): void {
    this.offset?.dispose()
    this.source?.dispose()
    this.offset = null
    this.source = null
  }

  /** The GPU context came back: targets are made again on the next frame. */
  contextRestored(): void {
    this.disposeTargets()
    this.width = 0
    this.height = 0
  }

  dispose(): void {
    this.disposeTargets()
    this.quad.geometry.dispose()
    this.quad.material.dispose()
    this.drawn.length = 0
  }
}

/** Meters the camera sees top to bottom at a distance (for how much of the screen a bend covers). */
function viewHeightAt(camera: Camera): (distance: number) => number {
  const ortho = camera as OrthographicCamera
  if (ortho.isOrthographicCamera) {
    const h = (ortho.top - ortho.bottom) / Math.max(1e-6, ortho.zoom)
    return () => h
  }
  const persp = camera as PerspectiveCamera
  const tan = Math.tan(((persp.fov ?? 50) * Math.PI) / 360)
  return (distance) => 2 * Math.max(0.01, distance) * tan
}

const _grid = new Vector3()
const _origin = new Vector3()

/**
 * The art pixel grid on screen for pixel art seen by an orthographic camera: screen pixels per art pixel and
 * where the world's grid lines fall (so blocks match the art). (0, 0, 0): bend smoothly.
 */
export function pixelGrid(camera: Camera, pixelsPerUnit: number, width: number, height: number): Vector3 {
  const ortho = camera as OrthographicCamera
  if (!(pixelsPerUnit > 0) || !ortho.isOrthographicCamera) return _grid.set(0, 0, 0)
  const metersHigh = (ortho.top - ortho.bottom) / Math.max(1e-6, ortho.zoom)
  const art = height / metersHigh / pixelsPerUnit
  if (!(art >= 1)) return _grid.set(0, 0, 0)
  // Where the world's origin lands on screen, as a pixel position; the grid repeats every art pixel from there.
  _origin.set(0, 0, 0).project(camera)
  const ox = (_origin.x * 0.5 + 0.5) * width
  const oy = (_origin.y * 0.5 + 0.5) * height
  return _grid.set(art, ((ox % art) + art) % art, ((oy % art) + art) % art)
}
