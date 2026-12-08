/**
 * Screen-space selection and hover outlines, drawn the same way by the
 * editor's viewport and the paused game (Play in the editor: runtime/edit).
 * Meshes opt in with the render layers `LAYER_SELECTED` / `LAYER_HOVER`
 * (they stay on `LAYER_SCENE` too, so the picture is unchanged).
 *
 * 1. A multisampled mask target is filled with:
 *      depth  the depth of the whole scene (prepass, no color)
 *      R      selected meshes where visible (depth-tested against the prepass)
 *      G      selected meshes everywhere (silhouette, no depth test)
 *      B / A  the same two channels for the hovered entity
 *    Channels are combined with MAX blending; multisampling gives fractional
 *    edge coverage, which keeps the inner edge of the outline anti-aliased.
 * 2. A full-screen pass dilates the silhouettes by a constant pixel width
 *    (distance-weighted, so the outer edge is anti-aliased too) and draws
 *    the outline only outside the silhouette. Segments next to occluded parts
 *    of the object are drawn with a dimmer style.
 *
 * Both passes are scissored to the screen-space bounds of the highlighted
 * meshes, so a small selection costs little.
 *
 * Sprites are masked by their image: the mask materials sample the sprite's
 * texture (set per object in `onBeforeRender`) and drop transparent texels,
 * so outlines follow the visible shape, and see-through parts of sprites in
 * front never hide what is behind them.
 */
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  Mesh,
  MaxEquation,
  NoBlending,
  OneFactor,
  OrthographicCamera,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector4,
  WebGLRenderTarget,
  Vector3,
  type Camera,
  type Material,
  type Object3D,
  type PerspectiveCamera,
  type SkinnedMesh,
  type Texture,
  type WebGLRenderer,
} from 'three'

/** Render layers: everything drawn is on SCENE; highlighted meshes also opt into SELECTED or HOVER for the outline's mask passes. */
export const LAYER_SCENE = 0
export const LAYER_SELECTED = 1
export const LAYER_HOVER = 2

/** Outline colors (sRGB hex): the editor's accent (styles/theme.css `--accent`), its lighter hover, and the dark band between object and stroke. */
export const OUTLINE_COLORS = { select: '#6e7bff', hover: '#b4bbff', gap: '#0b0c10' } as const

/** "#rrggbb" as normalized sRGB components (the composite shader writes sRGB directly). */
function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

// Skinning and morph chunks: animated models are outlined in their current pose, not their bind pose.
const maskVertex = /* glsl */ `
  #include <common>
  #include <morphtarget_pars_vertex>
  #include <skinning_pars_vertex>
  varying vec2 vUv;
  void main() {
    vUv = uv;
    #include <skinbase_vertex>
    #include <begin_vertex>
    #include <morphtarget_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
  }
`

const maskFragment = /* glsl */ `
  uniform vec4 uColor;
  uniform sampler2D tMap;
  uniform float uUseMap;
  varying vec2 vUv;
  void main() {
    if (uUseMap > 0.5 && texture2D(tMap, vUv).a < 0.5) discard;
    gl_FragColor = uColor;
  }
`

/** Texture whose alpha masks the object (sprites), or null. */
function spriteMap(object: Object3D): Texture | null {
  if (!object.userData.sprite && !object.userData.spriteView) return null
  const material = (object as Mesh).material as Material & { map?: Texture | null }
  return material.map ?? null
}

/** Mask material: a flat color, or the sprite's alpha shape for sprites. */
function shapeMaterial(r: number, g: number, b: number, a: number, depthTest: boolean, colorWrite = true): ShaderMaterial {
  const material = new ShaderMaterial({
    vertexShader: maskVertex,
    fragmentShader: maskFragment,
    uniforms: {
      uColor: { value: new Vector4(r, g, b, a) },
      tMap: { value: null },
      uUseMap: { value: 0 },
    },
    depthTest,
    depthWrite: !colorWrite,
    colorWrite,
  })
  material.onBeforeRender = (_renderer, _scene, _camera, _geometry, object) => {
    const map = spriteMap(object)
    const u = material.uniforms
    if (u.tMap!.value !== map || u.uUseMap!.value !== (map ? 1 : 0)) {
      u.tMap!.value = map
      u.uUseMap!.value = map ? 1 : 0
      material.uniformsNeedUpdate = true
    }
  }
  return material
}

function maskMaterial(r: number, g: number, b: number, a: number, depthTest: boolean): ShaderMaterial {
  const material = shapeMaterial(r, g, b, a, depthTest)
  material.blending = CustomBlending
  material.blendEquation = MaxEquation
  material.blendEquationAlpha = MaxEquation
  material.blendSrc = OneFactor
  material.blendDst = OneFactor
  material.blendSrcAlpha = OneFactor
  material.blendDstAlpha = OneFactor
  return material
}

const compositeVertex = /* glsl */ `
  void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const compositeFragment = /* glsl */ `
  uniform sampler2D tMask;
  uniform vec3 uSelectColor;
  uniform vec3 uHoverColor;
  uniform float uSelectWidth;
  uniform float uGapWidth;
  uniform vec3 uGapColor;
  uniform float uHoverWidth;
  uniform float uHoverGap;
  uniform float uOccludedAlpha;
  uniform float uHoverAlpha;
  const int MAX_R = 7;

  void main() {
    ivec2 size = textureSize(tMask, 0);
    ivec2 p = ivec2(gl_FragCoord.xy);
    vec4 center = texelFetch(tMask, clamp(p, ivec2(0), size - 1), 0);
    if (center.g >= 0.999 && center.a >= 0.999) discard;

    // A thin dark band separates the silhouette from the accent stroke so the
    // outline reads even on objects that share the accent color.
    float rg = uGapWidth + 0.5;
    float rs = uGapWidth + uSelectWidth + 0.5;
    float rhg = uHoverGap + 0.5;
    float rh = uHoverGap + uHoverWidth + 0.5;
    float rMax = max(rs, rh);
    int R = int(ceil(rMax));

    float selVis = 0.0;
    float selAll = 0.0;
    float gapVis = 0.0;
    float gapAll = 0.0;
    float hovVis = 0.0;
    float hovGap = 0.0;
    for (int y = -MAX_R; y <= MAX_R; y++) {
      if (y < -R || y > R) continue;
      for (int x = -MAX_R; x <= MAX_R; x++) {
        if (x < -R || x > R) continue;
        float d = length(vec2(float(x), float(y)));
        if (d > rMax) continue;
        vec4 m = texelFetch(tMask, clamp(p + ivec2(x, y), ivec2(0), size - 1), 0);
        float ws = clamp(rs - d, 0.0, 1.0);
        float wg = clamp(rg - d, 0.0, 1.0);
        float wh = clamp(rh - d, 0.0, 1.0);
        float whg = clamp(rhg - d, 0.0, 1.0);
        selVis = max(selVis, m.r * ws);
        selAll = max(selAll, m.g * ws);
        gapVis = max(gapVis, m.r * wg);
        gapAll = max(gapAll, m.g * wg);
        hovVis = max(hovVis, m.b * wh);
        hovGap = max(hovGap, m.b * whg);
      }
    }

    float outsideSel = 1.0 - center.g;
    float sel = max(selVis, selAll * uOccludedAlpha) * outsideSel;
    float gap = max(gapVis, gapAll * uOccludedAlpha) * outsideSel;
    vec3 selColor = mix(uSelectColor, uGapColor, sel > 0.0 ? clamp(gap / sel, 0.0, 1.0) : 0.0);
    float hov = hovVis * (1.0 - center.a) * (1.0 - center.g) * uHoverAlpha;
    // A dark band next to the object (when asked for) keeps the light hover stroke readable on light scenes.
    vec3 hovColor = uHoverGap > 0.0 && hovVis > 0.0 ? mix(uHoverColor, uGapColor, clamp(hovGap / hovVis, 0.0, 1.0)) : uHoverColor;
    float alpha = sel + hov * (1.0 - sel);
    if (alpha < 0.003) discard;
    vec3 color = (selColor * sel + hovColor * hov * (1.0 - sel)) / alpha;
    gl_FragColor = vec4(color, alpha);
  }
`

export interface ScissorRect {
  /** Device pixels, lower-left origin. */
  x: number
  y: number
  width: number
  height: number
}

export class OutlinePass {
  private readonly target: WebGLRenderTarget
  private readonly depthMaterial = shapeMaterial(0, 0, 0, 0, true, false)
  private readonly selectVisible = maskMaterial(1, 0, 0, 0, true)
  private readonly selectAll = maskMaterial(0, 1, 0, 0, false)
  private readonly hoverVisible = maskMaterial(0, 0, 1, 0, true)
  private readonly hoverAll = maskMaterial(0, 0, 0, 1, false)
  private readonly composite: ShaderMaterial
  private readonly quadScene = new Scene()
  private readonly quadCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly clearColor = new Color()

  /** Outline widths in CSS pixels. */
  selectWidth = 2
  gapWidth = 1
  hoverWidth = 1
  /** A dark band between the object and the hover stroke (CSS pixels; 0: none). */
  hoverGapWidth = 0
  /** How strong the hover stroke is (0..1). */
  hoverAlpha = 0.55

  constructor() {
    this.target = new WebGLRenderTarget(1, 1, {
      samples: 4,
      format: RGBAFormat,
      type: UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    })
    this.depthMaterial.blending = NoBlending

    this.composite = new ShaderMaterial({
      vertexShader: compositeVertex,
      fragmentShader: compositeFragment,
      uniforms: {
        tMask: { value: this.target.texture },
        uSelectColor: { value: hexToRgb(OUTLINE_COLORS.select) },
        uHoverColor: { value: hexToRgb(OUTLINE_COLORS.hover) },
        uSelectWidth: { value: 2 },
        uGapWidth: { value: 1 },
        uGapColor: { value: hexToRgb(OUTLINE_COLORS.gap) },
        uHoverWidth: { value: 1 },
        uHoverGap: { value: 0 },
        uOccludedAlpha: { value: 0.38 },
        uHoverAlpha: { value: 0.55 },
      },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
    const geometry = new BufferGeometry()
    // One triangle covering the screen.
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    const quad = new Mesh(geometry, this.composite)
    quad.frustumCulled = false
    this.quadScene.add(quad)
  }

  /** Extra pixels (device) the outline extends beyond the silhouette. */
  reach(pixelRatio: number): number {
    return Math.ceil(Math.max(this.selectWidth + this.gapWidth, this.hoverWidth + this.hoverGapWidth) * pixelRatio) + 2
  }

  setSize(width: number, height: number): void {
    if (this.target.width !== width || this.target.height !== height) this.target.setSize(width, height)
  }

  /**
   * Renders the mask and composites the outline over whatever is currently
   * in the default framebuffer. `rect` limits the work (device pixels).
   */
  render(
    renderer: WebGLRenderer,
    scene: Scene,
    camera: Camera,
    pixelRatio: number,
    rect: ScissorRect | null,
  ): void {
    const prevMask = camera.layers.mask
    const prevOverride = scene.overrideMaterial
    const prevAlpha = renderer.getClearAlpha()
    renderer.getClearColor(this.clearColor)
    const reach = this.reach(pixelRatio)

    // --- mask
    // The target's scissor is applied when it is bound, so set it first.
    if (rect) {
      this.target.scissor.set(rect.x - reach * 2, rect.y - reach * 2, rect.width + reach * 4, rect.height + reach * 4)
      this.target.scissorTest = true
    } else {
      this.target.scissorTest = false
    }
    renderer.setRenderTarget(this.target)
    renderer.setClearColor(0x000000, 0)
    renderer.clear(true, true, false)

    camera.layers.set(LAYER_SCENE)
    scene.overrideMaterial = this.depthMaterial
    renderer.render(scene, camera)

    camera.layers.set(LAYER_SELECTED)
    scene.overrideMaterial = this.selectVisible
    renderer.render(scene, camera)
    scene.overrideMaterial = this.selectAll
    renderer.render(scene, camera)

    camera.layers.set(LAYER_HOVER)
    scene.overrideMaterial = this.hoverVisible
    renderer.render(scene, camera)
    scene.overrideMaterial = this.hoverAll
    renderer.render(scene, camera)

    scene.overrideMaterial = prevOverride
    camera.layers.mask = prevMask
    renderer.setClearColor(this.clearColor, prevAlpha)
    renderer.setRenderTarget(null)

    // --- composite
    const u = this.composite.uniforms
    u.uSelectWidth!.value = this.selectWidth * pixelRatio
    u.uGapWidth!.value = this.gapWidth * pixelRatio
    u.uHoverWidth!.value = this.hoverWidth * pixelRatio
    u.uHoverGap!.value = this.hoverGapWidth * pixelRatio
    u.uHoverAlpha!.value = this.hoverAlpha
    if (rect) {
      renderer.setScissor(
        (rect.x - reach) / pixelRatio,
        (rect.y - reach) / pixelRatio,
        (rect.width + reach * 2) / pixelRatio,
        (rect.height + reach * 2) / pixelRatio,
      )
      renderer.setScissorTest(true)
    }
    renderer.render(this.quadScene, this.quadCamera)
    if (rect) renderer.setScissorTest(false)
  }

  dispose(): void {
    this.target.dispose()
    this.depthMaterial.dispose()
    this.selectVisible.dispose()
    this.selectAll.dispose()
    this.hoverVisible.dispose()
    this.hoverAll.dispose()
    this.composite.dispose()
    for (const child of this.quadScene.children) (child as Mesh).geometry.dispose()
  }
}

const _box = new Box3()
const _corner = new Vector3()

/**
 * The screen rectangle (device pixels, lower-left origin) covering `meshes` drawn by `camera` on a
 * `width` x `height` buffer, grown by `pad`: what `OutlinePass.render` needs to draw. Null: the whole
 * view (an animated skinned mesh, or a mesh reaching behind a perspective camera); `offscreen`: nothing to draw.
 */
export function outlineRect(meshes: readonly Mesh[], camera: Camera, width: number, height: number, pad: number): ScissorRect | null | 'offscreen' {
  if (meshes.length === 0) return 'offscreen'
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const perspective = (camera as PerspectiveCamera).isPerspectiveCamera === true
  const near = perspective ? (camera as PerspectiveCamera).near : 0
  for (const mesh of meshes) {
    // Animated skinned meshes move outside their geometry's (bind pose) box: outline the whole view.
    if ((mesh as SkinnedMesh).isSkinnedMesh) return null
    const geometry = mesh.geometry
    if (!geometry.boundingBox) geometry.computeBoundingBox()
    _box.copy(geometry.boundingBox!)
    for (let i = 0; i < 8; i++) {
      _corner.set(i & 1 ? _box.max.x : _box.min.x, i & 2 ? _box.max.y : _box.min.y, i & 4 ? _box.max.z : _box.min.z)
      _corner.applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
      if (perspective && _corner.z > -near) return null
      _corner.applyMatrix4(camera.projectionMatrix)
      const x = (_corner.x * 0.5 + 0.5) * width
      const y = (_corner.y * 0.5 + 0.5) * height
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
  }
  const x0 = Math.max(0, Math.floor(minX) - pad)
  const y0 = Math.max(0, Math.floor(minY) - pad)
  const x1 = Math.min(width, Math.ceil(maxX) + pad)
  const y1 = Math.min(height, Math.ceil(maxY) + pad)
  if (x1 <= x0 || y1 <= y0) return 'offscreen'
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}
