/**
 * Splat shaders, in two steps.
 *
 * 1. Preprocessing (`prepVertex`/`prepFragment`, one point per drawn splat,
 *    one draw per splat file): reads the splat (position, colour, shape,
 *    higher-order colour) and its object (matrix, look, effects), and writes
 *    what drawing needs into two integer targets, one texel per splat:
 *      t0: screen position (16-bit x, y), depth (float), alpha + blue, red + green
 *      t1: the ellipse's two axes in pixels (1 sigma), the depth slope of a
 *          flat splat, selection flags
 *    Done once per splat per frame (or per camera), instead of once per quad
 *    corner and pass.
 *    Colour: display colour (+ view-dependent shine) -> linear -> saturation
 *    -> inverse tone curve (the final tone mapping gives the captured colour
 *    back) -> tint and brightness -> the mood's light -> world fog.
 * 2. Drawing (`splatVertex`/`splatFragment`, a quad per splat in back-to-front
 *    order): reads the order and the preprocessed texel. Flat splats (ground,
 *    walls, table tops) get the depth of their plane at each pixel, not their
 *    centre's, so a character's feet in front of the floor are not covered by
 *    floor splats whose centre is nearer the camera.
 *    Variants: DEPTH_PASS writes depth where splats are mostly opaque;
 *    MASK_PASS writes the editor's outline mask.
 */
import { WORLD_FOG_FUNCTIONS } from '../world/fog'
import { INVERSE_LUT_SIZE } from './tonemap'
import { ORDER_WIDTH, PREP_WIDTH, RUN_WIDTH } from './layout'
import { PACK_WIDTH } from './pack'

export const prepVertex = /* glsl */ `
precision highp float;
precision highp int;
precision highp usampler2D;
precision highp sampler2D;

in vec3 position;

uniform usampler2D uData;
uniform usampler2D uSH;
uniform int uShStored;   // degree the SH texture holds (0 none)
uniform int uShUse;      // degree to draw
uniform float uShScale;
uniform usampler2D uRuns;
uniform int uRunOffset;
uniform int uRunCount;
uniform int uBase;
uniform ivec2 uPrepSize;
uniform sampler2D uObjects;
uniform sampler2D uInvTone;
uniform int uToneRow;
uniform vec3 uMoodFollow;
uniform float uMoodFixed;
uniform mat4 uView;
uniform mat4 uProj;
uniform vec3 uCamPos;
uniform vec2 uViewport;
uniform vec2 uFocal;
uniform float uOrtho;
uniform float uTime;
uniform float uMaxRadius;
uniform int uFogMode;    // 0 none, 1 world fog (exp2), 2 linear
uniform vec3 fogColor;
uniform float fogDensity;
uniform float fogNear;
uniform float fogFar;
uniform vec4 worldFogParams;
uniform vec3 worldFogRayleigh;
uniform vec3 worldFogMie;
uniform vec3 worldFogSun;

flat out uvec4 vOut0;
flat out uvec4 vOut1;

${WORLD_FOG_FUNCTIONS}

float invTone(float y) {
    float u = pow(clamp(y, 0.0, 1.0), 1.0 / 2.2) * ${(INVERSE_LUT_SIZE - 1).toFixed(1)};
    int i = int(floor(u));
    int j = min(i + 1, ${INVERSE_LUT_SIZE - 1});
    float a = texelFetch(uInvTone, ivec2(i, uToneRow), 0).r;
    float b = texelFetch(uInvTone, ivec2(j, uToneRow), 0).r;
    return mix(a, b, u - float(i));
}

vec3 srgbToLinear(vec3 c) {
    return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}

float hash11(uint n) {
    n = (n ^ 61u) ^ (n >> 16u);
    n *= 9u;
    n = n ^ (n >> 4u);
    n *= 0x27d4eb2du;
    n = n ^ (n >> 15u);
    return float(n & 0xffffffu) / 16777216.0;
}

uvec4 runAt(int i) {
    return texelFetch(uRuns, ivec2(i % ${RUN_WIDTH}, i / ${RUN_WIDTH}), 0);
}

// Signed byte b (0..3) of word w.
float sbyte(uint w, int b) {
    return float(int(w << uint(24 - 8 * b)) >> 24);
}

// The k-th signed byte of a splat's higher-order colour block.
float shByte(int splat, int k) {
    int texels = uShStored == 1 ? 1 : uShStored == 2 ? 2 : 3;
    int t = splat * texels + (k >> 4);
    uvec4 v = texelFetch(uSH, ivec2(t % ${PACK_WIDTH}, t / ${PACK_WIDTH}), 0);
    int c = (k >> 2) & 3;
    uint w = c == 0 ? v.x : c == 1 ? v.y : c == 2 ? v.z : v.w;
    return sbyte(w, k & 3);
}

vec3 shCoef(int splat, int k) {
    return vec3(shByte(splat, k * 3), shByte(splat, k * 3 + 1), shByte(splat, k * 3 + 2)) * (uShScale / 127.0);
}

// View-dependent colour (3DGS convention), direction in the file's frame.
vec3 shShine(int splat, vec3 d) {
    float x = d.x, y = d.y, z = d.z;
    vec3 r = 0.4886025119029199 * (-y * shCoef(splat, 0) + z * shCoef(splat, 1) - x * shCoef(splat, 2));
    if (uShUse >= 2) {
        float xx = x * x, yy = y * y, zz = z * z;
        r += 1.0925484305920792 * x * y * shCoef(splat, 3)
           - 1.0925484305920792 * y * z * shCoef(splat, 4)
           + 0.31539156525252005 * (2.0 * zz - xx - yy) * shCoef(splat, 5)
           - 1.0925484305920792 * x * z * shCoef(splat, 6)
           + 0.5462742152960396 * (xx - yy) * shCoef(splat, 7);
        if (uShUse >= 3) {
            r += -0.5900435899266435 * y * (3.0 * xx - yy) * shCoef(splat, 8)
               + 2.890611442640554 * x * y * z * shCoef(splat, 9)
               - 0.4570457994644658 * y * (4.0 * zz - xx - yy) * shCoef(splat, 10)
               + 0.3731763325901154 * z * (2.0 * zz - 3.0 * xx - 3.0 * yy) * shCoef(splat, 11)
               - 0.4570457994644658 * x * (4.0 * zz - xx - yy) * shCoef(splat, 12)
               + 1.445305721320277 * z * (xx - yy) * shCoef(splat, 13)
               - 0.5900435899266435 * x * (xx - 3.0 * yy) * shCoef(splat, 14);
        }
    }
    return r;
}

void writeCulled() {
    vOut0 = uvec4(0u);
    vOut1 = uvec4(0u);
}

void main() {
    int vid = gl_InstanceID;
    int k = uBase + vid;
    gl_Position = vec4((float(k % uPrepSize.x) + 0.5) / float(uPrepSize.x) * 2.0 - 1.0, (float(k / uPrepSize.x) + 0.5) / float(uPrepSize.y) * 2.0 - 1.0, 0.0, 1.0);
    gl_PointSize = 1.0;

    // Which object and splat: the run (of this file's block) that holds vid.
    int lo = 0;
    int hi = uRunCount - 1;
    while (lo < hi) {
        int mid = (lo + hi + 1) >> 1;
        if (int(runAt(uRunOffset + mid).x) <= vid) lo = mid; else hi = mid - 1;
    }
    uvec4 run = runAt(uRunOffset + lo);
    int slot = int(run.z);
    int index = int(run.w) + vid - int(run.x);

    vec4 m0 = texelFetch(uObjects, ivec2(0, slot), 0);
    vec4 m1 = texelFetch(uObjects, ivec2(1, slot), 0);
    vec4 m2 = texelFetch(uObjects, ivec2(2, slot), 0);
    vec4 look = texelFetch(uObjects, ivec2(3, slot), 0);
    vec4 opts = texelFetch(uObjects, ivec2(4, slot), 0);
    vec4 fx = texelFetch(uObjects, ivec2(5, slot), 0);
    vec4 flags = texelFetch(uObjects, ivec2(6, slot), 0);

    int texel = index * 2;
    ivec2 c0 = ivec2(texel % ${PACK_WIDTH}, texel / ${PACK_WIDTH});
    uvec4 a = texelFetch(uData, c0, 0);
    uvec4 b = texelFetch(uData, c0 + ivec2(1, 0), 0);
    vec3 p = uintBitsToFloat(a.xyz);
    vec4 rgba = vec4(float(a.w & 255u), float((a.w >> 8u) & 255u), float((a.w >> 16u) & 255u), float(a.w >> 24u)) / 255.0;
    float alpha = rgba.a * look.a;

    // Effects: 1 dissolve (fx.x = shown share), 2 reveal by distance (fx.xyz centre, fx.w radius), 3 wind (fx.x strength).
    int effect = int(opts.w + 0.5);
    float grow = 1.0;
    if (effect == 1) {
        float h = hash11(uint(index));
        float edge = smoothstep(h - 0.08, h, fx.x);
        alpha *= edge;
        grow = mix(0.2, 1.0, edge);
    }
    mat3 M = mat3(m0.x, m1.x, m2.x, m0.y, m1.y, m2.y, m0.z, m1.z, m2.z);
    vec3 world = M * p + vec3(m0.w, m1.w, m2.w);
    if (effect == 2) {
        float d = distance(world, fx.xyz);
        float edge = 1.0 - smoothstep(fx.w * 0.85, fx.w, d);
        alpha *= edge;
        grow = mix(0.3, 1.0, edge);
    } else if (effect == 3) {
        float lift = max(0.0, world.y - fx.y);
        float sway = sin(uTime * 1.7 + world.x * 0.6 + world.z * 0.4) + 0.4 * sin(uTime * 3.1 + world.z * 1.3);
        world.xz += vec2(0.7, 0.4) * sway * fx.x * min(lift, 3.0) * 0.06;
    }
    if (alpha < 1.0 / 255.0) { writeCulled(); return; }

    vec4 view = uView * vec4(world, 1.0);
    vec4 clip = uProj * view;
    if (uOrtho < 0.5 && view.z > -1e-3) { writeCulled(); return; }
    vec3 ndc = clip.xyz / clip.w;
    if (abs(ndc.x) > 1.4 || abs(ndc.y) > 1.4 || ndc.z > 1.0 || ndc.z < -1.0) { writeCulled(); return; }

    // Shape: covariance in view space, projected (EWA, 0.3 px low-pass).
    vec2 sxy = unpackHalf2x16(b.x);
    float sz = unpackHalf2x16(b.y).x;
    vec4 q = normalize(vec4(float(b.z & 255u), float((b.z >> 8u) & 255u), float((b.z >> 16u) & 255u), float(b.z >> 24u)) / 127.5 - 1.0);
    float x = q.x, y = q.y, z = q.z, w = q.w;
    mat3 R = mat3(
        1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + w * z), 2.0 * (x * z - w * y),
        2.0 * (x * y - w * z), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + w * x),
        2.0 * (x * z + w * y), 2.0 * (y * z - w * x), 1.0 - 2.0 * (x * x + y * y)
    );
    vec3 sc = vec3(sxy, sz) * grow;
    mat3 V3 = mat3(uView);
    mat3 W = V3 * M * R * mat3(sc.x, 0.0, 0.0, 0.0, sc.y, 0.0, 0.0, 0.0, sc.z);
    mat3 Vc = W * transpose(W);
    mat3 J;
    if (uOrtho > 0.5) {
        J = mat3(uFocal.x, 0.0, 0.0, 0.0, uFocal.y, 0.0, 0.0, 0.0, 0.0);
    } else {
        float tz = -view.z;
        J = mat3(uFocal.x / tz, 0.0, 0.0, 0.0, uFocal.y / tz, 0.0, uFocal.x * view.x / (tz * tz), uFocal.y * view.y / (tz * tz), 0.0);
    }
    mat3 C = J * Vc * transpose(J);
    float ca = C[0][0] + 0.3;
    float cb = C[0][1];
    float cd = C[1][1] + 0.3;
    float mid = 0.5 * (ca + cd);
    float rad = length(vec2(0.5 * (ca - cd), cb));
    float l1 = mid + rad;
    float l2 = max(mid - rad, 0.1);
    vec2 v1 = rad > 1e-6 ? normalize(vec2(cb, l1 - ca)) : vec2(1.0, 0.0);
    vec2 v2 = vec2(-v1.y, v1.x);
    vec2 ax1 = min(sqrt(l1), uMaxRadius) * v1;
    vec2 ax2 = min(sqrt(l2), uMaxRadius) * v2;

    // Depth slope of a flat splat (its plane), in NDC depth per NDC unit.
    vec2 grad = vec2(0.0);
    float smin = min(sc.x, min(sc.y, sc.z));
    float smax = max(sc.x, max(sc.y, sc.z));
    float smid = sc.x + sc.y + sc.z - smin - smax;
    if (smin < 0.3 * smid) {
        vec3 thin = sc.x == smin ? R[0] : sc.y == smin ? R[1] : R[2];
        vec3 n = normalize(V3 * (transpose(inverse(M)) * thin));
        if (uOrtho > 0.5) {
            if (abs(n.z) > 1e-3) grad = uProj[2][2] * vec2(-n.x / (n.z * uProj[0][0]), -n.y / (n.z * uProj[1][1]));
        } else {
            float dd = dot(n, view.xyz);
            if (abs(dd) > 1e-6) grad = uProj[3][2] * vec2(n.x / (uProj[0][0] * dd), n.y / (uProj[1][1] * dd));
        }
        grad = clamp(grad, vec2(-4.0), vec2(4.0));
    }

    // Colour.
    vec3 disp = rgba.rgb;
    if (uShUse > 0 && uShStored > 0) {
        vec3 dirFile = normalize(inverse(M) * (world - uCamPos));
        disp += shShine(index, dirFile);
    }
    vec3 col = srgbToLinear(clamp(disp, 0.0, 1.0));
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = max(mix(vec3(luma), col, opts.x), vec3(0.0));
    if (uToneRow >= 0) col = vec3(invTone(col.r), invTone(col.g), invTone(col.b));
    col *= look.rgb;
    col *= opts.y > 0.5 ? uMoodFollow : vec3(uMoodFixed);
    if (uFogMode == 1) {
        vec3 ray = world - uCamPos;
        float dist = length(ray);
        vec3 dir = ray / max(dist, 1e-4);
        float f = 1.0 - exp(-worldFogDepth(uCamPos, dir, dist, fogDensity, worldFogParams));
        col = mix(col, worldFogTint(fogColor, dir, worldFogSun, worldFogRayleigh, worldFogMie), f);
    } else if (uFogMode == 2) {
        col = mix(col, fogColor, smoothstep(fogNear, fogFar, -view.z));
    }

    uint fl = (flags.x > 0.5 ? 1u : 0u) | (flags.y > 0.5 ? 2u : 0u);
    vOut0 = uvec4(packUnorm2x16((ndc.xy + 1.5) / 3.0), floatBitsToUint(ndc.z), packHalf2x16(vec2(alpha, col.b)), packHalf2x16(col.rg));
    vOut1 = uvec4(packHalf2x16(ax1), packHalf2x16(ax2), packHalf2x16(grad), fl);
}
`

export const prepFragment = /* glsl */ `
precision highp float;
precision highp int;
flat in uvec4 vOut0;
flat in uvec4 vOut1;
layout(location = 0) out uvec4 o0;
layout(location = 1) out uvec4 o1;
void main() {
    o0 = vOut0;
    o1 = vOut1;
}
`

export const splatVertex = /* glsl */ `
precision highp float;
precision highp int;
precision highp usampler2D;

uniform usampler2D uOrder;
uniform usampler2D uPrep0;
uniform usampler2D uPrep1;
uniform vec2 uViewport;
uniform float uKernel;
uniform float uDepthAlpha;

out vec4 vColor;
out vec2 vPos;

void cull() {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    vColor = vec4(0.0);
    vPos = vec2(0.0);
}

void main() {
    int i = gl_InstanceID;
    int k = int(texelFetch(uOrder, ivec2(i % ${ORDER_WIDTH}, i / ${ORDER_WIDTH}), 0).r);
    ivec2 c = ivec2(k % ${PREP_WIDTH}, k / ${PREP_WIDTH});
    uvec4 a = texelFetch(uPrep0, c, 0);
    uvec4 b = texelFetch(uPrep1, c, 0);
    vec2 ab = unpackHalf2x16(a.z);
    float alpha = ab.x;
    if (alpha <= 0.0) { cull(); return; }
    #ifdef MASK_PASS
        if ((b.w & uint(MASK_PASS)) == 0u) { cull(); return; }
    #endif
    // The quad reaches only as far as the splat is visible: faint splats get smaller quads; the depth
    // pass covers only the part opaque enough to hide what is behind.
    #ifdef DEPTH_PASS
        if (alpha < uDepthAlpha) { cull(); return; }
        float K = sqrt(2.0 * log(alpha / uDepthAlpha));
        if (K < 0.05) { cull(); return; }
    #else
        float K = min(uKernel, sqrt(2.0 * log(max(alpha * 255.0, 1.0001))));
    #endif
    vec2 ndc = unpackUnorm2x16(a.x) * 3.0 - 1.5;
    float z = uintBitsToFloat(a.y);
    vec2 ax1 = unpackHalf2x16(b.x) * K;
    vec2 ax2 = unpackHalf2x16(b.y) * K;
    vec2 grad = unpackHalf2x16(b.z);
    vec2 offset = (position.x * ax1 + position.y * ax2) / uViewport * 2.0;
    // Flat splats: the depth of their plane under each corner (affine in screen space, so exact across the quad).
    float zq = clamp(z + dot(grad, offset), -1.0, 0.9999999);
    gl_Position = vec4(ndc + offset, zq, 1.0);
    vPos = position.xy * K;
    vec2 rg = unpackHalf2x16(a.w);
    vColor = vec4(rg, ab.y, alpha);
}
`

export const splatFragment = /* glsl */ `
precision highp float;
layout(location = 0) out highp vec4 pc_fragColor;
#define gl_FragColor pc_fragColor
uniform float uDepthAlpha;
uniform vec4 uMaskColor;
in vec4 vColor;
in vec2 vPos;

void main() {
    float r2 = dot(vPos, vPos);
    if (r2 > 8.0) discard;
    float a = vColor.a * exp(-0.5 * r2);
    #if defined(DEPTH_PASS)
        if (a < uDepthAlpha) discard;
        gl_FragColor = vec4(0.0);
    #elif defined(MASK_PASS)
        if (a < 0.35) discard;
        gl_FragColor = uMaskColor;
    #else
        if (a < 1.0 / 255.0) discard;
        gl_FragColor = vec4(vColor.rgb, 1.0);
        #include <colorspace_fragment>
        gl_FragColor = vec4(gl_FragColor.rgb * a, a);
    #endif
}
`
