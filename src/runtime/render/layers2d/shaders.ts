/**
 * GLSL of the 2D layer compositor. Colors in render targets are linear and
 * premultiplied; mixing modes work on display (sRGB) colors like drawing
 * apps; the screen pass writes display colors.
 */
import { DISSOLVE_FRAGMENT, DISSOLVE_VERTEX, DISSOLVE_VERTEX_PARS } from '../sprites/dissolve'
import { COLOR_CYCLE_GLSL } from '../color-cycle'
import { BAYER4, LATTICE_CELL } from '../lattice-hash'
import { SWAY_DISSOLVE_FRAGMENT, SWAY_FRAGMENT, SWAY_VERTEX_PARS } from '../sprites/sway'

export const COLOR_FUNCTIONS = /* glsl */ `
  vec3 toDisplay( vec3 c ) {
    c = clamp( c, 0.0, 1.0 );
    return mix( c * 12.92, 1.055 * pow( c, vec3( 1.0 / 2.4 ) ) - 0.055, step( 0.0031308, c ) );
  }
  vec3 toLinear( vec3 s ) {
    s = clamp( s, 0.0, 1.0 );
    return mix( s / 12.92, pow( ( s + 0.055 ) / 1.055, vec3( 2.4 ) ), step( 0.04045, s ) );
  }
  float lumOf( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
`

export const NOISE_FUNCTIONS = /* glsl */ `
  ${LATTICE_CELL}
  float hash12( vec2 p ) {
    vec3 p3 = fract( vec3( latticeCell( p ).xyx ) * 0.1031 );
    p3 += dot( p3, p3.yzx + 33.33 );
    return fract( ( p3.x + p3.y ) * p3.z );
  }
  float vnoise( vec2 p ) {
    vec2 i = floor( p );
    vec2 f = fract( p );
    vec2 u = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( hash12( i ), hash12( i + vec2( 1.0, 0.0 ) ), u.x ), mix( hash12( i + vec2( 0.0, 1.0 ) ), hash12( i + vec2( 1.0, 1.0 ) ), u.x ), u.y );
  }
  float fbm( vec2 p ) {
    float v = 0.0;
    float a = 0.5;
    for ( int i = 0; i < 5; i++ ) {
      v += a * vnoise( p );
      p = p * 2.03 + vec2( 17.1, 3.7 );
      a *= 0.5;
    }
    return v / 0.96875;
  }
`

export const QUAD_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4( position.xy * 2.0, 0.0, 1.0 );
  }
`

/** A quad placed in normalized device coordinates by `uBounds` (x0, y0, x1, y1): light pools. */
export const BOUNDED_VERTEX = /* glsl */ `
  uniform vec4 uBounds;
  void main() {
    gl_Position = vec4( mix( uBounds.xy, uBounds.zw, uv ), 0.0, 1.0 );
  }
`

const PREMULTIPLIED_OUTPUT = /* glsl */ `
  // Premultiplied after encoding: display colors on the canvas, linear inside a layer's own buffer.
  vec4 premultipliedOutput( vec3 c, float a ) {
    vec4 o = linearToOutputTexel( vec4( c, 1.0 ) );
    return vec4( o.rgb * a, a );
  }
`

/** Snaps a sprite quad to device pixels (as the sprite materials do), from its unexpanded bottom-left corner. */
const SNAP = /* glsl */ `
  #ifdef PIXEL_SNAP
  if ( spriteSnap.x > 0.5 && projectionMatrix[ 3 ][ 3 ] == 1.0 ) {
    vec4 spriteCorner = projectionMatrix * modelViewMatrix * vec4( -0.5, -0.5, 0.0, 1.0 );
    vec2 spritePx = ( spriteCorner.xy * 0.5 + 0.5 ) * spriteSnap.yz;
    gl_Position.xy += ( floor( spritePx + 0.5 ) - spritePx ) / spriteSnap.yz * 2.0 * gl_Position.w;
  }
  #endif
`

/**
 * Sprite quads drawn by the compositor (effects, masks, glows, shadows,
 * outlines). `uExpand` grows the quad (and its texture coordinates) by a
 * fraction of the frame on each side, for shadows and outlines that reach
 * past the art.
 */
export const SPRITE_VERTEX = /* glsl */ `
  ${DISSOLVE_VERTEX_PARS}
  ${SWAY_VERTEX_PARS}
  uniform vec3 spriteSnap;
  uniform vec2 uExpand;
  uniform vec4 uRect;
  varying vec2 vUv;
  varying vec4 vColor;
  #ifdef STAND_HEIGHT
    varying float vStand;
  #endif
  void main() {
    vec2 grow = 1.0 + 2.0 * uExpand;
    vec2 center = ( uRect.xy + uRect.zw ) * 0.5;
    vUv = center + ( uv - center ) * grow;
    #ifdef USE_COLOR_ALPHA
      vColor = color;
    #elif defined( USE_COLOR )
      vColor = vec4( color, 1.0 );
    #else
      vColor = vec4( 1.0 );
    #endif
    // Swaying art (sprites/sway.ts) gets room to move; nothing changes otherwise.
    vec3 placed = vec3( position.xy * grow, position.z );
    vUv += swayGrow( placed );
    vec4 mvPosition = modelViewMatrix * vec4( placed, 1.0 );
    gl_Position = projectionMatrix * mvPosition;
    #ifdef STAND_HEIGHT
      // Height above the bottom of the art (world units): top-down shadows test standing art at its feet (shadows2d.ts).
      vStand = ( modelMatrix * vec4( position.xy * grow, position.z, 1.0 ) ).y - ( modelMatrix * vec4( position.x * grow.x, -0.5, position.z, 1.0 ) ).y;
    #endif
    ${SNAP}
    ${DISSOLVE_VERTEX}
  }
`

/** A sprite with a color overlay and/or gradient map; premultiplied output (blending set by the material). */
export const SPRITE_FX_FRAGMENT = /* glsl */ `
  ${COLOR_FUNCTIONS}
  ${PREMULTIPLIED_OUTPUT}
  uniform sampler2D map;
  uniform vec4 uOverlay;
  uniform vec3 uStops[ 5 ];
  uniform int uStopCount;
  uniform float uGradientAmount;
  varying vec2 vUv;
  varying vec4 vColor;
  ${DISSOLVE_FRAGMENT}
  #ifdef COLOR_CYCLES
  ${COLOR_CYCLE_GLSL}
  #endif
  ${SWAY_FRAGMENT}
  ${SWAY_DISSOLVE_FRAGMENT}
  void main() {
    float swayIn;
    vec2 uv = swayUv( vUv, swayIn );
    if ( swayIn < 0.5 ) discard;
    vec4 c = texture2D( map, uv );
    #ifdef COLOR_CYCLES
    c.rgb = applyColorCycles( c.rgb );
    #endif
    c *= vColor;
    if ( c.a < 0.004 ) discard;
    float edge = dissolveEdgeMixAt( swayDissolveAt( uv ) );
    c.rgb = mix( c.rgb, uOverlay.rgb, uOverlay.a );
    if ( uStopCount >= 2 && uGradientAmount > 0.0 ) {
      float l = lumOf( toDisplay( c.rgb ) );
      float seg = l * float( uStopCount - 1 );
      vec3 g = uStops[ 0 ];
      for ( int i = 0; i < 4; i++ ) {
        if ( i + 1 >= uStopCount ) break;
        float t = clamp( seg - float( i ), 0.0, 1.0 );
        if ( seg >= float( i ) ) g = mix( uStops[ i ], uStops[ i + 1 ], t );
      }
      c.rgb = mix( c.rgb, toLinear( g ), uGradientAmount );
    }
    c.rgb = mix( c.rgb, vDissolveEdge.rgb, edge );
    gl_FragColor = premultipliedOutput( c.rgb, c.a );
  }
`

/** Alpha of the frame at uv (0 outside the frame's rectangle, so neighbours in the sheet never leak in). */
const FRAME_ALPHA = /* glsl */ `
  float frameAlpha( vec2 uv ) {
    float swayIn;
    uv = swayUv( uv, swayIn );
    if ( swayIn < 0.5 ) return 0.0;
    vec2 lo = min( uRect.xy, uRect.zw );
    vec2 hi = max( uRect.xy, uRect.zw );
    if ( uv.x < lo.x || uv.y < lo.y || uv.x > hi.x || uv.y > hi.y ) return 0.0;
    return texture2D( map, uv ).a;
  }
`

/** A soft (or crisp) shadow the shape of the art. */
export const SHADOW_FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  uniform vec4 uRect;
  uniform vec2 uTexel;
  uniform float uBlur;
  uniform vec4 uShadow;
  varying vec2 vUv;
  varying vec4 vColor;
  ${DISSOLVE_FRAGMENT}
  ${SWAY_FRAGMENT}
  ${FRAME_ALPHA}
  ${PREMULTIPLIED_OUTPUT}
  void main() {
    float a = 0.0;
    if ( uBlur < 0.5 ) a = step( 0.5, frameAlpha( vUv ) );
    else {
      float total = 0.0;
      for ( int y = -3; y <= 3; y++ ) {
        for ( int x = -3; x <= 3; x++ ) {
          vec2 o = vec2( float( x ), float( y ) ) / 3.0;
          float w = 1.0 - length( o ) * 0.5;
          if ( w <= 0.0 ) continue;
          a += frameAlpha( vUv + o * uBlur * uTexel ) * w;
          total += w;
        }
      }
      a /= total;
    }
    a *= uShadow.a * vColor.a * ( 1.0 - vDissolve.x );
    if ( a < 0.004 ) discard;
    gl_FragColor = premultipliedOutput( uShadow.rgb, a );
  }
`

/** An outline around the art, `uWidth` art pixels wide. */
export const OUTLINE_FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  uniform vec4 uRect;
  uniform vec2 uTexel;
  uniform float uWidth;
  uniform vec4 uOutline;
  varying vec2 vUv;
  varying vec4 vColor;
  ${DISSOLVE_FRAGMENT}
  ${SWAY_FRAGMENT}
  ${FRAME_ALPHA}
  ${PREMULTIPLIED_OUTPUT}
  void main() {
    if ( frameAlpha( vUv ) >= 0.5 ) discard;
    float near = 0.0;
    for ( int y = -4; y <= 4; y++ ) {
      for ( int x = -4; x <= 4; x++ ) {
        if ( abs( float( x ) ) > uWidth || abs( float( y ) ) > uWidth ) continue;
        if ( abs( float( x ) ) + abs( float( y ) ) > uWidth + 0.5 && uWidth < 1.5 ) continue;
        near = max( near, step( 0.5, frameAlpha( vUv + vec2( float( x ), float( y ) ) * uTexel ) ) );
      }
    }
    float a = near * uOutline.a * vColor.a * ( 1.0 - vDissolve.x );
    if ( a < 0.004 ) discard;
    gl_FragColor = premultipliedOutput( uOutline.rgb, a );
  }
`

/**
 * The light mask of a lit layer: the art's shape for light in screen space
 * (xy of the normal), whether 2D light changes it (b) and coverage (a).
 * Normals from a normal map are turned from the art's texture directions to
 * screen directions with derivatives, so flips, turns and mirroring by
 * negative scale all light correctly.
 */
export const MASK_FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  uniform sampler2D normalMap;
  uniform float uHasNormal;
  uniform float uEmissive;
  varying vec2 vUv;
  varying vec4 vColor;
  #ifdef STAND_HEIGHT
    varying float vStand;
  #endif
  ${DISSOLVE_FRAGMENT}
  ${SWAY_FRAGMENT}
  ${SWAY_DISSOLVE_FRAGMENT}
  void main() {
    float swayIn;
    vec2 uv = swayUv( vUv, swayIn );
    if ( swayIn < 0.5 ) discard;
    float a = texture2D( map, uv ).a * vColor.a;
    if ( a < 0.5 ) discard;
    dissolveEdgeMixAt( swayDissolveAt( uv ) );
    vec3 n = vec3( 0.0, 0.0, 1.0 );
    if ( uHasNormal > 0.5 ) {
      vec3 t = texture2D( normalMap, uv ).xyz * 2.0 - 1.0;
      // The art's directions from the unswayed coordinates (sway only moves pixels sideways).
      vec2 dx = dFdx( vUv );
      vec2 dy = dFdy( vUv );
      float det = dx.x * dy.y - dy.x * dx.y;
      if ( abs( det ) > 1e-14 ) {
        vec2 du = normalize( vec2( dy.y, -dx.y ) / det );
        vec2 dv = normalize( vec2( -dy.x, dx.x ) / det );
        n = normalize( vec3( t.x * du + t.y * dv, max( t.z, 0.05 ) ) );
      }
    }
    // Alpha: how high above its feet this is (/ 8 world units; standing art seen from above), else 0.
    #ifdef STAND_HEIGHT
      float stand = clamp( vStand / 8.0, 0.0, 1.0 );
    #else
      float stand = 0.0;
    #endif
    gl_FragColor = vec4( n.xy * 0.5 + 0.5, uEmissive > 0.5 ? 0.0 : 1.0, stand );
  }
`

/** Bright parts of the art for the halo of glowing sprites (color added; alpha: the art's coverage, kept with MAX). */
export const GLOW_FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  uniform float uHalo;
  varying vec2 vUv;
  varying vec4 vColor;
  ${DISSOLVE_FRAGMENT}
  #ifdef COLOR_CYCLES
  ${COLOR_CYCLE_GLSL}
  #endif
  ${SWAY_FRAGMENT}
  ${SWAY_DISSOLVE_FRAGMENT}
  void main() {
    float swayIn;
    vec2 uv = swayUv( vUv, swayIn );
    if ( swayIn < 0.5 ) discard;
    vec4 c = texture2D( map, uv );
    // The halo shows the colors the art shows now (pulsing runes pulse their glow too).
    #ifdef COLOR_CYCLES
    c.rgb = applyColorCycles( c.rgb );
    #endif
    c *= vColor;
    if ( c.a < 0.004 ) discard;
    dissolveEdgeMixAt( swayDissolveAt( uv ) );
    gl_FragColor = vec4( c.rgb * c.a * uHalo, c.a );
  }
`

/** One 2D light (or the directional/uniform part) added into a lit layer's light buffer. */
export const LIGHT_FRAGMENT = /* glsl */ `
  uniform sampler2D tMask;
  uniform vec2 uResolution;
  uniform vec4 uRect;
  uniform float uPixel;
  uniform vec2 uPos;
  uniform vec2 uRadius;
  uniform vec3 uColor;
  uniform float uSoft;
  uniform float uBands;
  uniform float uShape;
  uniform float uHeight;
  uniform int uKind;
  uniform vec2 uDir;
  uniform vec2 uCone;
  uniform vec3 uDir3;
  void main() {
    vec2 uv = gl_FragCoord.xy / uResolution;
    vec4 m = texture2D( tMask, uv );
    vec3 n = vec3( m.xy * 2.0 - 1.0, 0.0 );
    n.z = sqrt( max( 0.0, 1.0 - dot( n.xy, n.xy ) ) );
    float f = 1.0;
    vec3 L = vec3( 0.0, 0.0, 1.0 );
    if ( uKind <= 1 ) {
      vec2 p = uRect.xy + uv * uRect.zw;
      if ( uPixel > 0.0 ) p = ( floor( p / uPixel ) + 0.5 ) * uPixel;
      vec2 d = p - uPos;
      float q = length( d / uRadius );
      if ( q >= 1.0 ) discard;
      float w = 1.0 - q * q;
      f = w * w / ( 1.0 + ( 2.0 + 10.0 * uSoft ) * q * q );
      float spot = 1.0;
      if ( uKind == 1 ) {
        float c = dot( normalize( d + vec2( 1e-6 ) ), uDir );
        spot = smoothstep( uCone.x, uCone.y, c );
      }
      f *= spot;
      #ifdef LIGHT_SHADOWS
        // Shadows from things that block light (shadow-shaders.ts); standing art seen from above is tested at its feet.
        float vis = lightShadowPoint( p, m.a * 8.0, uPos, max( uRadius.x, uRadius.y ), uRect );
        #ifdef SHADOW_DARKEN
          // Before the lights: the fill light in this light's shadow goes too, most near the light.
          float dark = clamp( uDarken * ( 1.0 - vis ) * w * spot, 0.0, 1.0 );
          if ( uBands > 0.0 ) dark = floor( dark * uBands + 0.5 ) / uBands;
          gl_FragColor = vec4( 0.0, 0.0, 0.0, dark );
          return;
        #endif
        f *= vis;
      #endif
      L = normalize( vec3( -d, uHeight ) );
    } else if ( uKind == 2 ) {
      L = uDir3;
      #ifdef LIGHT_SHADOWS
        f *= lightShadowSun( uv, uRect, uPixel, uDir3, m.a * 8.0 );
      #endif
    }
    if ( uBands > 0.0 ) f = ceil( f * uBands - 1e-4 ) / uBands;
    float facing = max( dot( n, L ), 0.0 ) / max( L.z, 0.05 );
    float term = clamp( mix( 1.0, facing, uShape ), 0.0, 3.0 );
    gl_FragColor = vec4( uColor * f * term, 1.0 );
  }
`

/** Generated fills (wash, gradient, mist, clouds, vignette, shafts); premultiplied output. */
export const FILL_FRAGMENT = /* glsl */ `
  ${COLOR_FUNCTIONS}
  ${NOISE_FUNCTIONS}
  uniform int uKind;
  uniform vec4 uRect;
  uniform float uPixel;
  uniform float uTime;
  uniform vec3 uColor;
  uniform vec3 uStops[ 5 ];
  uniform int uStopCount;
  uniform float uAngle;
  uniform float uAmount;
  uniform float uScale;
  uniform float uHeight;
  uniform float uThickness;
  uniform float uSpeed;
  uniform float uSoft;
  uniform float uSeed;
  uniform float uAspect;
  uniform vec2 uResolution;
  varying vec2 vUv;

  float band( float y ) {
    if ( uThickness <= 0.0 ) return 1.0;
    float hb = uThickness * 0.5;
    return 1.0 - smoothstep( hb * ( 1.0 - 0.85 * uSoft ), hb, abs( y - uHeight ) );
  }

  void main() {
    vec2 p = uRect.xy + vUv * uRect.zw;
    if ( uPixel > 0.0 ) p = ( floor( p / uPixel ) + 0.5 ) * uPixel;
    vec2 q = ( p - uRect.xy ) / uRect.zw;
    vec2 seed = vec2( uSeed * 7.13, uSeed * 3.71 );
    vec3 col = toLinear( uColor );
    float a = 1.0;
    // Fog, clouds and rays read the noise twice at most: worked out once here for all three, not in each of them (a
    // graphics driver takes every reading apart on its own, which took most of the time to prepare this shader).
    vec2 at1 = vec2( 0.0 );
    vec2 at2 = vec2( 0.0 );
    if ( uKind == 2 || uKind == 3 ) {
      float s = max( uScale, 0.1 );
      at1 = vec2( p.x / s, p.y / ( s * ( uKind == 3 ? 0.6 : 0.42 ) ) ) + seed;
      at1 += vec2( uTime * 0.035 * uSpeed, uTime * 0.008 * uSpeed );
      at2 = at1 * 0.5 - vec2( uTime * 0.02 * uSpeed, 0.0 );
    } else if ( uKind > 4 ) {
      float ang = radians( uAngle );
      float across = p.x * cos( ang ) + p.y * sin( ang );
      float s = max( uScale, 0.1 );
      at1 = vec2( across / s + uTime * 0.02 * uSpeed, 0.37 ) + seed;
      at2 = vec2( across / ( s * 3.1 ) - uTime * 0.013 * uSpeed, 4.1 ) + seed;
    }
    float n1 = 0.0;
    float n2 = 0.0;
    if ( uKind == 2 || uKind == 3 || uKind > 4 ) n1 = fbm( at1 );
    if ( uKind == 2 || uKind > 4 ) n2 = fbm( at2 );
    if ( uKind == 0 ) {
      a = 1.0;
    } else if ( uKind == 1 ) {
      float ang = radians( uAngle );
      vec2 dir = vec2( sin( ang ), -cos( ang ) );
      float t = clamp( dot( q - 0.5, dir ) + 0.5, 0.0, 1.0 );
      float seg = t * float( uStopCount - 1 );
      vec3 g = uStops[ 0 ];
      for ( int i = 0; i < 4; i++ ) {
        if ( i + 1 >= uStopCount ) break;
        if ( seg >= float( i ) ) g = mix( uStops[ i ], uStops[ i + 1 ], clamp( seg - float( i ), 0.0, 1.0 ) );
      }
      // Dither the smooth bands away (in art pixels when pixelated).
      vec2 cell = uPixel > 0.0 ? floor( p / uPixel ) : gl_FragCoord.xy;
      g += ( hash12( cell ) - 0.5 ) / 255.0;
      col = toLinear( g );
    } else if ( uKind == 2 || uKind == 3 ) {
      bool clouds = uKind == 3;
      float n = clouds ? n1 : mix( n1, n2, 0.4 );
      float thr = 1.0 - uAmount * 0.9;
      float w = clouds ? 0.02 + 0.2 * uSoft : 0.05 + 0.35 * uSoft;
      a = smoothstep( thr - w, thr + w, n ) * band( p.y );
      if ( clouds ) col *= mix( 0.74, 1.0, smoothstep( thr, thr + 0.22, n ) );
      a *= clouds ? 1.0 : mix( 0.55, 0.95, uAmount );
    } else if ( uKind == 4 ) {
      vec2 c = ( vUv - 0.5 ) * vec2( uAspect, 1.0 );
      float d = length( c ) / length( vec2( uAspect, 1.0 ) * 0.5 );
      float inner = mix( 0.95, 0.15, uAmount );
      a = smoothstep( inner, inner + 0.04 + 0.85 * uSoft, d );
    } else {
      float b = mix( n1, n2, 0.35 );
      float w = 0.03 + 0.25 * uSoft;
      float beam = smoothstep( 0.62 - w, 0.62 + w, b );
      float fade = uThickness > 0.0 ? band( p.y ) : mix( 0.15, 1.0, q.y );
      a = clamp( beam * fade * uAmount * 1.6, 0.0, 1.0 );
    }
    if ( a < 0.002 ) discard;
    gl_FragColor = vec4( col * a, a );
  }
`

/** A layer onto what is below it: lighting, tint, opacity and the mixing mode. */
export const COMPOSITE_FRAGMENT = /* glsl */ `
  ${COLOR_FUNCTIONS}
  uniform sampler2D tAcc;
  uniform sampler2D tLayer;
  uniform sampler2D tMask;
  uniform sampler2D tLight;
  uniform float uLit;
  uniform float uOpacity;
  uniform vec3 uTint;
  uniform int uMode;
  varying vec2 vUv;

  vec3 setLum( vec3 c, float l ) {
    float d = l - lumOf( c );
    c += d;
    float L = lumOf( c );
    float n = min( min( c.r, c.g ), c.b );
    float x = max( max( c.r, c.g ), c.b );
    if ( n < 0.0 ) c = L + ( c - L ) * L / max( L - n, 1e-5 );
    if ( x > 1.0 ) c = L + ( c - L ) * ( 1.0 - L ) / max( x - L, 1e-5 );
    return c;
  }
  float satOf( vec3 c ) { return max( max( c.r, c.g ), c.b ) - min( min( c.r, c.g ), c.b ); }
  vec3 setSat( vec3 c, float s ) {
    float mx = max( max( c.r, c.g ), c.b );
    float mn = min( min( c.r, c.g ), c.b );
    if ( mx - mn < 1e-5 ) return vec3( 0.0 );
    return ( c - mn ) * s / ( mx - mn );
  }
  float softLight1( float b, float s ) {
    if ( s <= 0.5 ) return b - ( 1.0 - 2.0 * s ) * b * ( 1.0 - b );
    float d = b <= 0.25 ? ( ( 16.0 * b - 12.0 ) * b + 4.0 ) * b : sqrt( b );
    return b + ( 2.0 * s - 1.0 ) * ( d - b );
  }
  vec3 hardLight( vec3 b, vec3 s ) {
    return mix( 2.0 * b * s, 1.0 - 2.0 * ( 1.0 - b ) * ( 1.0 - s ), step( 0.5, s ) );
  }
  vec3 blendDisplay( vec3 b, vec3 s, int m ) {
    if ( m == 1 ) return b * s;
    if ( m == 2 ) return min( b, s );
    if ( m == 3 ) return vec3(
      b.r >= 1.0 ? 1.0 : s.r <= 0.0 ? 0.0 : 1.0 - min( 1.0, ( 1.0 - b.r ) / s.r ),
      b.g >= 1.0 ? 1.0 : s.g <= 0.0 ? 0.0 : 1.0 - min( 1.0, ( 1.0 - b.g ) / s.g ),
      b.b >= 1.0 ? 1.0 : s.b <= 0.0 ? 0.0 : 1.0 - min( 1.0, ( 1.0 - b.b ) / s.b ) );
    if ( m == 4 ) return b + s - b * s;
    if ( m == 5 ) return max( b, s );
    if ( m == 7 ) return vec3(
      b.r <= 0.0 ? 0.0 : s.r >= 1.0 ? 1.0 : min( 1.0, b.r / ( 1.0 - s.r ) ),
      b.g <= 0.0 ? 0.0 : s.g >= 1.0 ? 1.0 : min( 1.0, b.g / ( 1.0 - s.g ) ),
      b.b <= 0.0 ? 0.0 : s.b >= 1.0 ? 1.0 : min( 1.0, b.b / ( 1.0 - s.b ) ) );
    if ( m == 8 ) return hardLight( s, b );
    if ( m == 9 ) return vec3( softLight1( b.r, s.r ), softLight1( b.g, s.g ), softLight1( b.b, s.b ) );
    if ( m == 10 ) return hardLight( b, s );
    if ( m == 11 ) return abs( b - s );
    if ( m == 12 ) return max( b - s, 0.0 );
    if ( m == 13 ) return setLum( setSat( s, satOf( b ) ), lumOf( b ) );
    if ( m == 14 ) return setLum( setSat( b, satOf( s ) ), lumOf( b ) );
    if ( m == 15 ) return setLum( s, lumOf( b ) );
    if ( m == 16 ) return setLum( b, lumOf( s ) );
    return s;
  }

  void main() {
    vec4 dst = texture2D( tAcc, vUv );
    vec4 src = texture2D( tLayer, vUv );
    if ( uLit > 0.5 ) {
      vec4 m = texture2D( tMask, vUv );
      vec3 L = texture2D( tLight, vUv ).rgb;
      src.rgb *= mix( vec3( 1.0 ), L, m.b );
    }
    src.rgb *= uTint;
    src *= uOpacity;
    vec3 result;
    if ( uMode == 6 ) {
      result = dst.rgb + src.rgb;
    } else if ( src.a <= 0.0005 ) {
      result = dst.rgb;
    } else {
      vec3 b = toDisplay( dst.rgb );
      vec3 s = toDisplay( src.rgb / src.a );
      vec3 mixed = uMode == 0 ? s : clamp( blendDisplay( b, s, uMode ), 0.0, 1.0 );
      float a = clamp( src.a, 0.0, 1.0 );
      // Light brighter than white below (bloom reads it) is kept by mixing in linear there.
      if ( max( max( dst.r, dst.g ), dst.b ) > 1.0 ) result = mix( dst.rgb, toLinear( mixed ), a );
      else result = toLinear( mix( b, mixed, a ) );
    }
    gl_FragColor = vec4( result, 1.0 );
  }
`

/** One layer alone, as display colors with coverage (layer thumbnails). */
export const SOLO_FRAGMENT = /* glsl */ `
  ${COLOR_FUNCTIONS}
  uniform sampler2D tLayer;
  varying vec2 vUv;
  void main() {
    vec4 c = texture2D( tLayer, vUv );
    float a = clamp( max( c.a, max( c.r, max( c.g, c.b ) ) ), 0.0, 1.0 );
    vec3 s = a > 0.0 ? toDisplay( c.rgb / a ) : vec3( 0.0 );
    gl_FragColor = vec4( s, a );
  }
`

/** Bright parts and glows for the bloom (half resolution). */
export const BLOOM_PREFILTER = /* glsl */ `
  uniform sampler2D tAcc;
  uniform sampler2D tGlow;
  uniform float uBright;
  uniform float uGlow;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D( tAcc, vUv ).rgb;
    float b = max( c.r, max( c.g, c.b ) );
    float w = smoothstep( 0.85, 1.6, b );
    vec3 g = texture2D( tGlow, vUv ).rgb;
    gl_FragColor = vec4( c * w * uBright + g * uGlow, 1.0 );
  }
`

export const BLOOM_DOWN = /* glsl */ `
  uniform sampler2D tSource;
  uniform vec2 uTexel;
  varying vec2 vUv;
  vec3 tap( vec2 o ) { return texture2D( tSource, vUv + o * uTexel ).rgb; }
  void main() {
    vec3 c = tap( vec2( 0.0 ) ) * 4.0;
    c += tap( vec2( -1.0, -1.0 ) ) + tap( vec2( 1.0, -1.0 ) ) + tap( vec2( -1.0, 1.0 ) ) + tap( vec2( 1.0, 1.0 ) );
    gl_FragColor = vec4( c / 8.0, 1.0 );
  }
`

export const BLOOM_UP = /* glsl */ `
  uniform sampler2D tSource;
  uniform vec2 uTexel;
  varying vec2 vUv;
  vec3 tap( vec2 o ) { return texture2D( tSource, vUv + o * uTexel ).rgb; }
  void main() {
    vec3 c = tap( vec2( -2.0, 0.0 ) ) + tap( vec2( 2.0, 0.0 ) ) + tap( vec2( 0.0, -2.0 ) ) + tap( vec2( 0.0, 2.0 ) );
    c += ( tap( vec2( -1.0, 1.0 ) ) + tap( vec2( 1.0, 1.0 ) ) + tap( vec2( -1.0, -1.0 ) ) + tap( vec2( 1.0, -1.0 ) ) ) * 2.0;
    gl_FragColor = vec4( c / 12.0, 1.0 );
  }
`

/** The finished picture: bloom, exposure, white balance, grade, vignette, screen effects; writes display colors. */
export const SCREEN_FRAGMENT = /* glsl */ `
  ${COLOR_FUNCTIONS}
  uniform sampler2D tAcc;
  uniform sampler2D tBloom;
  uniform vec2 uResolution;
  uniform float uBloom;
  uniform float uExposure;
  uniform vec3 uWhiteBalance;
  uniform vec3 uLift;
  uniform vec3 uGamma;
  uniform vec3 uGain;
  uniform float uContrast;
  uniform float uSaturation;
  uniform float uVignette;
  uniform float uScanlines;
  uniform float uAberration;
  uniform float uGrain;
  uniform float uCurvature;
  uniform float uColors;
  uniform float uArtPixel;
  uniform float uTime;
  varying vec2 vUv;

  float hash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
  ${BAYER4}

  void main() {
    vec2 uv = vUv;
    if ( uCurvature > 0.0 ) {
      vec2 c = uv * 2.0 - 1.0;
      c *= 1.0 + dot( c.yx, c.yx ) * 0.08 * uCurvature;
      uv = c * 0.5 + 0.5;
      if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) { gl_FragColor = vec4( 0.0, 0.0, 0.0, 1.0 ); return; }
    }
    // The picture arrives as display colors (it was drawn into the canvas).
    vec3 c = toLinear( texture2D( tAcc, uv ).rgb );
    if ( uAberration > 0.0 ) {
      vec2 off = ( uv - 0.5 ) * uAberration * 0.012;
      c.r = toLinear( texture2D( tAcc, uv + off ).rgb ).r;
      c.b = toLinear( texture2D( tAcc, uv - off ).rgb ).b;
    }
    if ( uBloom > 0.0 ) c += texture2D( tBloom, uv ).rgb * uBloom;
    c *= uExposure * uWhiteBalance;
    vec3 s = toDisplay( c );
    float luma = lumOf( s );
    s = mix( vec3( luma ), s, 1.0 + uSaturation );
    s = ( s - 0.5 ) * ( 1.0 + uContrast ) + 0.5;
    s = uGain * ( s + uLift * ( 1.0 - s ) );
    s = pow( max( s, vec3( 0.0 ) ), 1.0 / uGamma );
    if ( uVignette > 0.0 ) {
      vec2 q = ( uv - 0.5 ) * vec2( uResolution.x / uResolution.y, 1.0 );
      s *= 1.0 - uVignette * smoothstep( 0.25, 1.1, length( q ) * 1.15 );
    }
    vec2 cell = floor( gl_FragCoord.xy / max( uArtPixel, 1.0 ) );
    if ( uScanlines > 0.0 ) {
      float row = fract( gl_FragCoord.y / max( uArtPixel, 2.0 ) );
      s *= 1.0 - uScanlines * 0.55 * smoothstep( 0.45, 0.95, row );
    }
    if ( uGrain > 0.0 ) s += ( hash( cell + fract( uTime * 13.7 ) * 91.0 ) - 0.5 ) * uGrain * 0.16;
    if ( uColors >= 2.0 ) {
      float levels = uColors - 1.0;
      s = floor( clamp( s, 0.0, 1.0 ) * levels + bayer4( cell ) ) / levels;
    }
    gl_FragColor = vec4( clamp( s, 0.0, 1.0 ), 1.0 );
  }
`

// --- display-space compositing (second pass design) -------------------------------------
//
// The picture is drawn straight into the canvas (or the output target) the
// way scenes without layers always were: plain layers render there with
// their own materials (pixel-identical to the old path). A layer that needs
// its own pass is drawn into a linear premultiplied target and mixed onto
// the picture on display colors, like drawing apps do.

/** Coverage of premultiplied content, counting pure emission (additive light) as coverage. */
const COVERAGE = /* glsl */ `
  float coverageOf( vec4 c ) {
    return clamp( max( c.a, max( c.r, max( c.g, c.b ) ) ), 0.0, 1.0 );
  }
`

/**
 * A layer onto the picture with fixed-function blending (normal, add,
 * multiply, screen). uMode: 0 normal, 6 add, 1 multiply, 4 screen.
 */
export const COMPOSITE_SIMPLE_FRAGMENT = /* glsl */ `
  ${COLOR_FUNCTIONS}
  ${COVERAGE}
  uniform sampler2D tLayer;
  uniform float uOpacity;
  uniform vec3 uTint;
  uniform int uMode;
  varying vec2 vUv;
  void main() {
    vec4 src = texture2D( tLayer, vUv );
    src.rgb *= uTint;
    src *= uOpacity;
    float a = clamp( src.a, 0.0, 1.0 );
    vec3 covered = min( max( src.rgb, 0.0 ), vec3( a ) );
    vec3 emitted = max( src.rgb - covered, 0.0 );
    vec3 s = a > 0.0 ? toDisplay( covered / a ) : vec3( 0.0 );
    vec3 S = s * a + toDisplay( emitted );
    if ( uMode == 1 ) gl_FragColor = vec4( mix( vec3( 1.0 ), s, a ), 1.0 );
    else if ( uMode == 6 || uMode == 4 ) gl_FragColor = vec4( S, 1.0 );
    else gl_FragColor = vec4( S, a );
  }
`

/** A layer onto a copy of the picture for the other mixing modes (writes the result, no blending). */
export const COMPOSITE_ADVANCED_FRAGMENT = /* glsl */ `
  ${COVERAGE}
  uniform sampler2D tBackdrop;
  ${COLOR_FUNCTIONS}
  uniform sampler2D tLayer;
  uniform float uOpacity;
  uniform vec3 uTint;
  uniform int uMode;
  varying vec2 vUv;
  vec3 setLum( vec3 c, float l ) {
    float d = l - lumOf( c );
    c += d;
    float L = lumOf( c );
    float n = min( min( c.r, c.g ), c.b );
    float x = max( max( c.r, c.g ), c.b );
    if ( n < 0.0 ) c = L + ( c - L ) * L / max( L - n, 1e-5 );
    if ( x > 1.0 ) c = L + ( c - L ) * ( 1.0 - L ) / max( x - L, 1e-5 );
    return c;
  }
  float satOf( vec3 c ) { return max( max( c.r, c.g ), c.b ) - min( min( c.r, c.g ), c.b ); }
  vec3 setSat( vec3 c, float s ) {
    float mx = max( max( c.r, c.g ), c.b );
    float mn = min( min( c.r, c.g ), c.b );
    if ( mx - mn < 1e-5 ) return vec3( 0.0 );
    return ( c - mn ) * s / ( mx - mn );
  }
  float softLight1( float b, float s ) {
    if ( s <= 0.5 ) return b - ( 1.0 - 2.0 * s ) * b * ( 1.0 - b );
    float d = b <= 0.25 ? ( ( 16.0 * b - 12.0 ) * b + 4.0 ) * b : sqrt( b );
    return b + ( 2.0 * s - 1.0 ) * ( d - b );
  }
  vec3 hardLight( vec3 b, vec3 s ) {
    return mix( 2.0 * b * s, 1.0 - 2.0 * ( 1.0 - b ) * ( 1.0 - s ), step( 0.5, s ) );
  }
  vec3 blendDisplay( vec3 b, vec3 s, int m ) {
    if ( m == 1 ) return b * s;
    if ( m == 2 ) return min( b, s );
    if ( m == 3 ) return vec3(
      b.r >= 1.0 ? 1.0 : s.r <= 0.0 ? 0.0 : 1.0 - min( 1.0, ( 1.0 - b.r ) / s.r ),
      b.g >= 1.0 ? 1.0 : s.g <= 0.0 ? 0.0 : 1.0 - min( 1.0, ( 1.0 - b.g ) / s.g ),
      b.b >= 1.0 ? 1.0 : s.b <= 0.0 ? 0.0 : 1.0 - min( 1.0, ( 1.0 - b.b ) / s.b ) );
    if ( m == 4 ) return b + s - b * s;
    if ( m == 5 ) return max( b, s );
    if ( m == 7 ) return vec3(
      b.r <= 0.0 ? 0.0 : s.r >= 1.0 ? 1.0 : min( 1.0, b.r / ( 1.0 - s.r ) ),
      b.g <= 0.0 ? 0.0 : s.g >= 1.0 ? 1.0 : min( 1.0, b.g / ( 1.0 - s.g ) ),
      b.b <= 0.0 ? 0.0 : s.b >= 1.0 ? 1.0 : min( 1.0, b.b / ( 1.0 - s.b ) ) );
    if ( m == 8 ) return hardLight( s, b );
    if ( m == 9 ) return vec3( softLight1( b.r, s.r ), softLight1( b.g, s.g ), softLight1( b.b, s.b ) );
    if ( m == 10 ) return hardLight( b, s );
    if ( m == 11 ) return abs( b - s );
    if ( m == 12 ) return max( b - s, 0.0 );
    if ( m == 13 ) return setLum( setSat( s, satOf( b ) ), lumOf( b ) );
    if ( m == 14 ) return setLum( setSat( b, satOf( s ) ), lumOf( b ) );
    if ( m == 15 ) return setLum( s, lumOf( b ) );
    if ( m == 16 ) return setLum( b, lumOf( s ) );
    return s;
  }

  void main() {
    vec3 b = texture2D( tBackdrop, vUv ).rgb;
    vec4 src = texture2D( tLayer, vUv );
    src.rgb *= uTint;
    src *= uOpacity;
    float a = clamp( src.a, 0.0, 1.0 );
    vec3 covered = min( max( src.rgb, 0.0 ), vec3( a ) );
    vec3 emitted = toDisplay( max( src.rgb - covered, 0.0 ) );
    if ( a <= 0.0005 ) { gl_FragColor = vec4( b + emitted, 1.0 ); return; }
    vec3 s = toDisplay( covered / a );
    vec3 mixed = clamp( blendDisplay( b, s, uMode ), 0.0, 1.0 );
    gl_FragColor = vec4( mix( b, mixed, a ) + emitted, 1.0 );
  }
`

/** Multiplies a lit layer by its light (where 2D light falls: mask b). Blending: dst * src. */
export const APPLY_LIGHT_FRAGMENT = /* glsl */ `
  uniform sampler2D tMask;
  uniform sampler2D tLight;
  varying vec2 vUv;
  void main() {
    vec4 m = texture2D( tMask, vUv );
    vec3 L = texture2D( tLight, vUv ).rgb;
    // A shoulder above "as drawn": strong light brightens art up to half again, never burns it to white.
    float peak = max( L.r, max( L.g, L.b ) );
    if ( peak > 1.0 ) L *= ( 1.0 + 0.5 * ( 1.0 - exp( -2.0 * ( peak - 1.0 ) ) ) ) / peak;
    gl_FragColor = vec4( mix( vec3( 1.0 ), L, m.b ), 1.0 );
  }
`

/**
 * How much a picture pixel (linear) feeds the bloom. By how bright it looks
 * (luminance), not by its strongest channel, and only near white: saturated or
 * pale art (a cream belly, yellow grass tips) is art as drawn, not light, and
 * must not glow; what light has pushed to white does.
 */
const BLOOM_WEIGHT = /* glsl */ `
  float bloomWeight( vec3 c ) {
    return smoothstep( 0.82, 1.0, dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) );
  }
`

/** Bright parts of the picture (display values) and glowing sprites' halos, for the bloom. */
export const BLOOM_PREFILTER_DISPLAY = /* glsl */ `
  ${COLOR_FUNCTIONS}
  ${BLOOM_WEIGHT}
  uniform sampler2D tPicture;
  uniform sampler2D tGlow;
  uniform float uBright;
  uniform float uGlow;
  varying vec2 vUv;
  void main() {
    vec3 c = uBright > 0.0 ? toLinear( texture2D( tPicture, vUv ).rgb ) : vec3( 0.0 );
    float w = bloomWeight( c );
    vec3 g = texture2D( tGlow, vUv ).rgb;
    gl_FragColor = vec4( c * w * uBright + g * uGlow, 1.0 );
  }
`

/**
 * Adds the bloom onto the picture, never over the art it comes from (those
 * pixels stay as drawn): not over glowing sprites, and not over the bright
 * parts of the picture themselves, or pale pixel art (a cream character under
 * a warm light) would wash out to white. The halo lands around them.
 * Blending: add.
 */
export const BLOOM_ADD_FRAGMENT = /* glsl */ `
  ${COLOR_FUNCTIONS}
  ${BLOOM_WEIGHT}
  uniform sampler2D tBloom;
  uniform sampler2D tGlow;
  uniform sampler2D tPicture;
  uniform float uBright;
  uniform float uStrength;
  varying vec2 vUv;
  void main() {
    float art = texture2D( tGlow, vUv ).a;
    if ( uBright > 0.0 ) {
      // The same weight the prefilter gave this pixel as a source of bloom.
      art = max( art, bloomWeight( toLinear( texture2D( tPicture, vUv ).rgb ) ) );
    }
    vec3 add = texture2D( tBloom, vUv ).rgb * uStrength * ( 1.0 - art );
    gl_FragColor = vec4( toDisplay( add ), 1.0 );
  }
`

/** A picture copied as it is. */
export const COPY_FRAGMENT = /* glsl */ `
  uniform sampler2D tSource;
  varying vec2 vUv;
  void main() {
    gl_FragColor = texture2D( tSource, vUv );
  }
`

/**
 * A fill-only layer drawn straight onto the picture (no buffer of its own): the fill, then what
 * COMPOSITE_SIMPLE does with it (tint, opacity, mixing on display colors, fixed-function blending).
 * Same result as filling a cleared layer buffer and mixing that in, without the extra full-screen
 * clear and pass (the buffer's half-float rounding aside).
 */
export const FILL_DIRECT_FRAGMENT = /* glsl */ `
  ${FILL_FRAGMENT.replace('void main() {', 'vec4 fillColor() {').replace('gl_FragColor = vec4( col * a, a );', 'return vec4( col * a, a );')}
  ${COVERAGE}
  uniform float uOpacity;
  uniform vec3 uTint;
  uniform int uMode;
  void main() {
    vec4 src = fillColor();
    src.rgb *= uTint;
    src *= uOpacity;
    float a = clamp( src.a, 0.0, 1.0 );
    vec3 covered = min( max( src.rgb, 0.0 ), vec3( a ) );
    vec3 emitted = max( src.rgb - covered, 0.0 );
    vec3 s = a > 0.0 ? toDisplay( covered / a ) : vec3( 0.0 );
    vec3 S = s * a + toDisplay( emitted );
    if ( uMode == 1 ) gl_FragColor = vec4( mix( vec3( 1.0 ), s, a ), 1.0 );
    else if ( uMode == 6 || uMode == 4 ) gl_FragColor = vec4( S, 1.0 );
    else gl_FragColor = vec4( S, a );
  }
`
