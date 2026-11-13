/**
 * Infinite editor grid on the XZ plane.
 *
 * Drawn as one full-screen triangle: each pixel casts the camera ray onto
 * y = 0 analytically and writes its own depth, so the grid is exact out to
 * the horizon, is occluded by geometry correctly, and never z-fights with a
 * ground plane at y = 0 (its depth is nudged a hair toward the camera; a
 * large clipped quad could not guarantee that).
 *
 * Lines are anti-aliased with screen-space derivatives and drawn at decimal
 * levels (…, 0.1, 1, 10, 100 m, …). The level of detail is chosen per pixel,
 * so lines fade out before they get dense enough to alias (no moiré), coarse
 * levels take over in the distance and as you zoom out, and lines keep a
 * constant pixel width. The X and Z axes use the theme's axis colors.
 *
 * Flat 2D view (`setFlat`): the grid lies on the XY plane instead, its
 * levels are the 2D cell size times powers of two (pixel subdivisions when
 * zoomed in, groups of cells when zoomed out; `gridLevels2D` in view2d.ts
 * mirrors this), the X and Y axes are drawn, and it is drawn over the
 * sprites (late render order, no depth test) so layouts can be read against it.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Matrix4,
  Mesh,
  ShaderMaterial,
  Vector2,
  Vector3,
  type OrthographicCamera,
  type PerspectiveCamera,
} from 'three'
import { LAYER_HELPERS, RENDER_ORDER_GRID_3D, RENDER_ORDER_GRID_FLAT, THEME, hexToRgb } from './constants'
import { GRID2D_PX_FULL, GRID2D_PX_MIN, GRID2D_SUB_PX_MIN } from './view2d'

const vertexShader = /* glsl */ `
  varying vec2 vNdc;
  void main() {
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const fragmentShader = /* glsl */ `
  uniform vec3 uLineColor;
  uniform vec3 uAxisXColor;
  uniform vec3 uAxisZColor;
  uniform float uOpacity;
  uniform float uLineWidth;
  uniform float uAxisWidth;
  uniform float uFadeRadius;
  uniform float uOrtho;
  uniform vec3 uOrigin;
  uniform vec3 uRight;
  uniform vec3 uUp;
  uniform vec3 uForward;
  uniform vec2 uHalf;
  uniform mat4 uViewProj;
  uniform float uFlat;
  uniform float uCell;
  uniform float uMinSpacing;
  uniform float uPixelRatio;
  varying vec2 vNdc;

  // On-screen spacing (px) at which a level starts to appear, and at which it is at full strength.
  const float PX_MIN = 5.0;
  const float PX_FULL = 260.0;
  // Flat view (CSS px; see view2d.ts).
  const float FLAT_PX_MIN = ${GRID2D_PX_MIN.toFixed(1)};
  const float FLAT_PX_FULL = ${GRID2D_PX_FULL.toFixed(1)};
  const float FLAT_SUB_PX_MIN = ${GRID2D_SUB_PX_MIN.toFixed(1)};

  float log10(float x) { return log2(x) * 0.30102999566; }

  float lineCoverage(vec2 cells, vec2 cellsPerPx, float width) {
    vec2 distPx = abs(fract(cells + 0.5) - 0.5) / max(cellsPerPx, vec2(1e-7));
    vec2 cov = clamp(width * 0.5 + 0.5 - distPx, 0.0, 1.0);
    return max(cov.x, cov.y);
  }

  void main() {
    bool isFlat = uFlat > 0.5;
    // Camera ray for this pixel.
    vec3 offset = uRight * (vNdc.x * uHalf.x) + uUp * (vNdc.y * uHalf.y);
    vec3 o = uOrtho > 0.5 ? uOrigin + offset : uOrigin;
    vec3 d = uOrtho > 0.5 ? uForward : normalize(uForward + offset);
    // Height above the grid plane: y for the ground grid, z for the flat XY grid.
    float oh = isFlat ? o.z : o.y;
    float dh = isFlat ? d.z : d.y;
    float dy = abs(dh) < 1e-7 ? -1e-7 : dh;
    float t = -oh / dy;
    bool valid = t > 0.0;
    vec3 world = o + d * abs(t);

    // Derivatives are taken before any discard (uniform control flow).
    vec2 p = isFlat ? world.xy : world.xz;
    // Gradient length (not fwidth) keeps diagonal lines as wide as axis-aligned ones.
    vec2 ddx = dFdx(p);
    vec2 ddy = dFdy(p);
    vec2 fw = vec2(length(vec2(ddx.x, ddy.x)), length(vec2(ddx.y, ddy.y)));
    float footprint = max(max(fw.x, fw.y), 1e-7); // world units per pixel

    // Window depth of the hit point (nudged toward the camera) and its slope across the pixel.
    vec4 clip = uViewProj * vec4(world - d * (abs(t) * 2e-4), 1.0);
    float depth = (clip.z / clip.w) * 0.5 + 0.5;
    float depthSlope = fwidth(depth);

    float alpha = 0.0;
    if (isFlat) {
      // Cell size times powers of two; strength from the CSS-pixel spacing.
      float cssFootprint = footprint * uPixelRatio;
      float k = ceil(log2(FLAT_PX_MIN * cssFootprint / uCell));
      for (int i = 0; i < 5; i++) {
        float spacing = uCell * exp2(k);
        float lo = k < 0.0 ? FLAT_SUB_PX_MIN : FLAT_PX_MIN;
        float px = spacing / cssFootprint;
        float s = clamp(log2(px / lo) / log2(FLAT_PX_FULL / lo), 0.0, 1.0);
        float strength = s * s * (3.0 - 2.0 * s) * step(uMinSpacing * 0.999, spacing);
        alpha = max(alpha, lineCoverage(p / spacing, fw / spacing, uLineWidth) * strength);
        k += 1.0;
      }
    } else {
      float level = floor(log10(footprint * PX_MIN));
      float spacing = pow(10.0, level);
      for (int i = 0; i < 3; i++) {
        float px = spacing / footprint;
        float s = clamp(log10(px / PX_MIN) / log10(PX_FULL / PX_MIN), 0.0, 1.0);
        float strength = s * s * (3.0 - 2.0 * s);
        alpha = max(alpha, lineCoverage(p / spacing, fw / spacing, uLineWidth) * strength);
        spacing *= 10.0;
      }
    }

    // Axis lines through the origin: z = 0 is the X axis, x = 0 the Z axis (Y axis in the flat view).
    float axisX = clamp(uAxisWidth * 0.5 + 0.5 - abs(p.y) / max(fw.y, 1e-7), 0.0, 1.0);
    float axisZ = clamp(uAxisWidth * 0.5 + 0.5 - abs(p.x) / max(fw.x, 1e-7), 0.0, 1.0);

    float grazing = smoothstep(0.0, 0.06, abs(dh));
    float dist = uOrtho > 0.5 ? 0.0 : t;
    float fade = (1.0 - smoothstep(uFadeRadius * 0.3, uFadeRadius, dist)) * grazing;

    vec3 color = uLineColor;
    float a = alpha * uOpacity;
    float axisCov = max(axisX, axisZ);
    if (axisCov > 0.0) {
      color = mix(color, axisX >= axisZ ? uAxisXColor : uAxisZColor, axisCov);
      a = max(a, axisCov * 0.9);
    }
    a *= fade;

    if (!valid || a <= 0.002) discard;
    if (depth > 1.0) discard;
    // Coplanar ground planes must never win, at any MSAA sample of the pixel: one depth is
    // written for all samples, so it is pulled in by the depth slope across the pixel.
    gl_FragDepth = max(0.0, depth - depthSlope * 0.75);
    gl_FragColor = vec4(color, a);
  }
`

const _right = new Vector3()
const _up = new Vector3()
const _forward = new Vector3()

const LINE_COLOR = '#9aa0ad'
const OPACITY_3D = 0.3
const OPACITY_FLAT = 0.2

export class Grid {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>
  private readonly material: ShaderMaterial
  private flat = false

  constructor() {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    this.material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uLineColor: { value: hexToRgb(LINE_COLOR) },
        uAxisXColor: { value: hexToRgb(THEME.axisX) },
        uAxisZColor: { value: hexToRgb(THEME.axisZ) },
        uOpacity: { value: OPACITY_3D },
        uLineWidth: { value: 1 },
        uAxisWidth: { value: 1.5 },
        uFadeRadius: { value: 100 },
        uOrtho: { value: 0 },
        uOrigin: { value: new Vector3() },
        uRight: { value: new Vector3(1, 0, 0) },
        uUp: { value: new Vector3(0, 1, 0) },
        uForward: { value: new Vector3(0, 0, -1) },
        uHalf: { value: new Vector2(1, 1) },
        uViewProj: { value: new Matrix4() },
        uFlat: { value: 0 },
        uCell: { value: 1 },
        uMinSpacing: { value: 0 },
        uPixelRatio: { value: 1 },
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
    })
    this.mesh = new Mesh(geometry, this.material)
    this.mesh.name = 'EditorGrid'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = RENDER_ORDER_GRID_3D
    this.mesh.layers.set(LAYER_HELPERS)
  }

  /**
   * Switches between the 3D ground grid and the flat 2D grid. `cell` is the
   * 2D cell size and `minSpacing` the smallest subdivision (one image pixel), in world units.
   */
  setFlat(flat: boolean, cell = 1, minSpacing = 0): void {
    const u = this.material.uniforms
    u.uCell!.value = cell > 0 ? cell : 1
    u.uMinSpacing!.value = Math.max(0, minSpacing)
    if (flat === this.flat) return
    this.flat = flat
    u.uFlat!.value = flat ? 1 : 0
    u.uOpacity!.value = flat ? OPACITY_FLAT : OPACITY_3D
    u.uAxisZColor!.value = hexToRgb(flat ? THEME.axisY : THEME.axisZ)
    // Drawn over the sprites (below editor helpers) in the flat view.
    this.material.depthTest = !flat
    this.mesh.renderOrder = flat ? RENDER_ORDER_GRID_FLAT : RENDER_ORDER_GRID_3D
  }

  /** Updates the ray setup for the camera. Call after the camera matrices are current. */
  update(camera: PerspectiveCamera | OrthographicCamera, focusDistance: number, pixelRatio: number): void {
    const u = this.material.uniforms
    const e = camera.matrixWorld.elements
    _right.set(e[0]!, e[1]!, e[2]!).normalize()
    _up.set(e[4]!, e[5]!, e[6]!).normalize()
    _forward.set(-e[8]!, -e[9]!, -e[10]!).normalize()
    ;(u.uOrigin!.value as Vector3).setFromMatrixPosition(camera.matrixWorld)
    ;(u.uRight!.value as Vector3).copy(_right)
    ;(u.uUp!.value as Vector3).copy(_up)
    ;(u.uForward!.value as Vector3).copy(_forward)
    ;(u.uViewProj!.value as Matrix4).multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)

    const half = u.uHalf!.value as Vector2
    if ((camera as OrthographicCamera).isOrthographicCamera) {
      const o = camera as OrthographicCamera
      half.set((o.right - o.left) / 2 / o.zoom, (o.top - o.bottom) / 2 / o.zoom)
      u.uOrtho!.value = 1
    } else {
      const p = camera as PerspectiveCamera
      const tanY = Math.tan((p.fov * Math.PI) / 360) / p.zoom
      half.set(tanY * p.aspect, tanY)
      u.uOrtho!.value = 0
    }
    const height = Math.abs((u.uOrigin!.value as Vector3).y)
    u.uFadeRadius!.value = Math.min(1e6, Math.max(25, Math.max(height, focusDistance * 0.35) * 90))
    u.uLineWidth!.value = Math.max(1, pixelRatio * 0.9)
    u.uAxisWidth!.value = Math.max(2, pixelRatio * 1.6)
    u.uPixelRatio!.value = pixelRatio
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.material.dispose()
  }
}
