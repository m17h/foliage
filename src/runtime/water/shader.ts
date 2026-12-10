/**
 * The water shader (runtime/water/pass.ts draws it over the finished picture,
 * one mesh per body of water). Everything is worked out in screen pixels from
 * the body's own coordinates (`uLocal`: screen x = ax * local x + bx, the same
 * for y), at the middle of each art pixel for pixel art, so reflections,
 * waves and wobble move by whole art pixels and the art never smears.
 *
 * Side view: the surface is `aSurface` (local y) plus the waves (spring
 * columns in `tWaves`, idle wind waves). Under it: the picture, wobbling and
 * darker with depth, mixed with the picture above the surface mirrored at it,
 * rippled, tinted and fading with depth (sprites that say `reflect: false` are
 * left out of it). Above a sunken surface (a trough) it
 * shows what is just above the still surface.
 *
 * Top-down: the picture under the water, mixed with `tReflect` (objects at the
 * edge drawn upside down about their feet), rippled and shimmering.
 */

export const WATER_VERTEX = /* glsl */ `
attribute float aSurface;
attribute vec2 aSeg;
varying float vSurface;
varying vec2 vSeg;
uniform vec3 uSnap; // on, width, height (tile maps land on whole screen pixels like their tiles)
void main() {
  vSurface = aSurface;
  vSeg = aSeg;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  if ( uSnap.x > 0.5 && projectionMatrix[ 3 ][ 3 ] == 1.0 ) {
    vec4 origin = projectionMatrix * modelViewMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
    vec2 px = ( origin.xy * 0.5 + 0.5 ) * uSnap.yz;
    gl_Position.xy += ( floor( px + 0.5 ) - px ) / uSnap.yz * 2.0 * gl_Position.w;
  }
}
`

export const WATER_FRAGMENT = /* glsl */ `
uniform sampler2D tPicture;
uniform sampler2D tMirror;  // what side-view water mirrors: the picture, or it without sprites that do not reflect
uniform sampler2D tReflect;
uniform sampler2D tGlow;
uniform sampler2D tWaves;
uniform vec2 uSize;
uniform vec4 uLocal;     // ax, bx, ay, by: screen px from local units
uniform vec3 uGrid;      // screen px per art pixel (0 smooth), grid start x, y
uniform float uArt;      // art pixels per local unit (0 smooth)
uniform float uTime;
uniform float uTop;      // 1 top-down
uniform float uHasArt;   // the water has its own picture (tile maps)
uniform float uReflect;  // reflection strength (0 off)
uniform float uRipple;
uniform float uFade;     // meters a reflection reaches
uniform float uWobble;
uniform float uShimmer;
uniform float uClear;
uniform float uSky;
uniform float uGlowOn;
uniform vec3 uColor;     // display color
uniform vec3 uIdle;      // amplitude (m), direction (-1 | 1), waves setting
uniform vec4 uRect;      // a Water area's rectangle (local x0, y0, x1, y1); empty for tile maps
uniform vec2 uWavesSize; // columns across and rows of tWaves
uniform float uColumns;  // columns per meter
varying float vSurface;
varying vec2 vSeg;

vec3 pic( vec2 px ) {
  px = clamp( px, vec2( 0.5 ), uSize - 0.5 );
  return texture2D( tPicture, ( floor( px ) + 0.5 ) / uSize ).rgb;
}

vec3 mirrored( vec2 px ) {
  px = clamp( px, vec2( 0.5 ), uSize - 0.5 );
  return texture2D( tMirror, ( floor( px ) + 0.5 ) / uSize ).rgb;
}

float column( float i ) {
  float row = floor( i / uWavesSize.x );
  float col = i - row * uWavesSize.x;
  return texture2D( tWaves, ( vec2( col, row ) + 0.5 ) / uWavesSize ).r;
}

// Height of the waves at local x along a segment (spring columns + idle wind waves).
float waveAt( float lx ) {
  float h = 0.0;
  if ( vSeg.x >= 0.0 && uWavesSize.x > 0.5 ) {
    float f = max( 0.0, ( lx - vSeg.y ) * uColumns );
    float i = floor( f );
    h = mix( column( vSeg.x + i ), column( vSeg.x + i + 1.0 ), f - i );
  }
  if ( uIdle.x > 0.0 ) {
    float t = uTime;
    h += uIdle.x * ( 0.6 * sin( 1.7 * lx - uIdle.y * 2.1 * t ) + 0.4 * sin( 3.1 * lx - uIdle.y * 3.3 * t + 1.3 ) );
  }
  return h;
}

// Whole art pixels (screen px) for an offset in screen px; smooth pictures keep it.
float whole( float px ) {
  return uGrid.x > 0.5 ? floor( px / uGrid.x + 0.5 ) * uGrid.x : px;
}

float hash( vec2 p ) {
  return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}

float noise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hash( i ), hash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( hash( i + vec2( 0.0, 1.0 ) ), hash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}

float caustic( vec2 p, float t ) {
  float a = sin( p.x * 3.1 + sin( p.y * 2.3 + t * 1.1 ) * 1.4 + t * 0.6 );
  float b = sin( p.y * 3.7 + sin( p.x * 1.9 - t * 1.3 ) * 1.4 - t * 0.5 );
  return pow( clamp( 1.0 - abs( a * b ), 0.0, 1.0 ), 8.0 );
}

float luma( vec3 c ) {
  return dot( c, vec3( 0.299, 0.587, 0.114 ) );
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  // The middle of this art pixel (pixel art), else this pixel.
  vec2 P = frag;
  if ( uGrid.x > 0.5 ) P = ( floor( ( frag - uGrid.yz ) / uGrid.x ) + 0.5 ) * uGrid.x + uGrid.yz;
  vec2 local = vec2( ( P.x - uLocal.y ) / uLocal.x, ( P.y - uLocal.w ) / uLocal.z );
  float pxPerM = abs( uLocal.z );
  float artPx = uGrid.x > 0.5 ? uGrid.x : 1.0;
  float t = uTime;

  if ( uTop > 0.5 ) {
    // Seen from above.
    vec2 rip = vec2( sin( local.y * 9.0 + t * 2.4 + sin( local.x * 1.3 ) * 2.0 ), 0.5 * cos( local.x * 7.0 - t * 1.7 ) );
    float amp = uGrid.x > 0.5 ? uRipple * 2.0 * uGrid.x : uRipple * 0.05 * pxPerM;
    vec2 roff = vec2( whole( rip.x * amp ), whole( rip.y * amp ) );
    float wob = uGrid.x > 0.5 ? uWobble * 1.6 * uGrid.x : uWobble * 0.03 * pxPerM;
    vec2 woff = vec2( whole( sin( local.y * 5.0 + t * 1.6 ) * wob ), 0.0 );
    vec3 base = pic( P + woff );
    if ( uHasArt < 0.5 ) {
      // A Water area has no picture of its own: the water's color over what is under it, glints moving on it.
      base = mix( base, uColor, 0.42 + ( 1.0 - uClear ) * 0.5 );
      // Short light streaks (two art pixels wide, one high) that come and go.
      vec2 g = floor( local * ( uArt > 0.0 ? vec2( uArt / 2.0, uArt ) : vec2( 6.0, 12.0 ) ) );
      float glint = step( 0.985, hash( g + floor( vec2( t * 0.6, t * 0.35 ) + local.y * 0.7 ) ) );
      base = mix( base, vec3( 1.0 ), glint * 0.35 );
    }
    else base = mix( base, uColor, ( 1.0 - uClear ) * 0.25 );
    if ( uSky > 0.5 ) {
      vec2 q = local * vec2( 0.16, 0.3 ) + vec2( t * 0.03 * uIdle.y, 0.0 );
      float cloud = smoothstep( 0.45, 0.85, noise( q ) * 0.65 + noise( q * 2.3 ) * 0.35 );
      if ( uGrid.x > 0.5 ) cloud = floor( cloud * 4.0 + 0.5 ) / 4.0;
      base = mix( base, vec3( 1.0 ), cloud * 0.3 * uReflect );
    }
    if ( uReflect > 0.0 ) {
      vec4 r = texture2D( tReflect, ( floor( P + roff ) + 0.5 ) / uSize );
      float shimmer = 0.82 + 0.18 * sin( local.y * 13.0 + t * 3.0 + local.x * 2.0 );
      vec3 rc = mix( r.rgb, uColor * r.a, 0.3 ) * 0.92;
      float k = clamp( uReflect * shimmer, 0.0, 1.0 );
      base = base * ( 1.0 - r.a * k ) + rc * k;
    }
    if ( uShimmer > 0.0 ) base += caustic( local * 1.4, t ) * uShimmer * 0.25 * mix( vec3( 1.0 ), uColor, 0.3 );
    if ( uRect.z > uRect.x ) {
      // A light rim where the area meets the shore.
      vec2 px = vec2( abs( uLocal.x ), abs( uLocal.z ) );
      float edge = min( min( local.x - uRect.x, uRect.z - local.x ) * px.x, min( local.y - uRect.y, uRect.w - local.y ) * px.y );
      if ( edge < artPx * ( uGrid.x > 0.5 ? 1.0 : 1.5 ) ) base = mix( base, vec3( 1.0 ), 0.35 );
    }
    gl_FragColor = vec4( base, 1.0 );
    return;
  }

  // Side view.
  float h = 0.0;
  if ( vSeg.x > -0.5 ) h = waveAt( local.x );
  if ( uArt > 0.0 ) h = floor( h * uArt + 0.5 ) / uArt;
  float still = uLocal.z * vSurface + uLocal.w;     // screen y of the still surface
  float surface = uLocal.z * ( vSurface + h ) + uLocal.w;
  if ( P.y > surface ) {
    // Above the moving surface: outside the water, or in a trough.
    if ( P.y >= still ) discard;
    gl_FragColor = vec4( pic( vec2( P.x, 2.0 * still - P.y ) ), 1.0 );
    return;
  }
  float depthPx = surface - P.y;
  float depth = depthPx / pxPerM;

  // What is under the water: carried by the waves near the top, wobbling below.
  float carry = h * pxPerM * exp( -depth / 0.6 );
  float wob = uGrid.x > 0.5 ? uWobble * 1.6 * uGrid.x : uWobble * 0.035 * pxPerM;
  wob *= smoothstep( 0.0, 3.0 * artPx, depthPx );
  float wx = whole( sin( local.y * 6.0 + t * 2.2 + local.x * 0.5 ) * wob );
  vec3 base = pic( vec2( P.x + wx, P.y - whole( carry ) ) );
  float murk = 1.0 - exp( -depth * ( ( 1.0 - uClear ) * 1.4 + 0.06 ) );
  if ( uHasArt < 0.5 ) base = mix( base, uColor, ( 1.0 - uClear ) * 0.45 + 0.12 );
  base = mix( base, uColor * ( 0.45 + 0.55 * luma( base ) ), murk * ( uHasArt > 0.5 ? 0.5 : 0.8 ) );
  base *= 1.0 - 0.28 * murk;
  if ( uShimmer > 0.0 ) base += caustic( local * 1.3, t ) * uShimmer * 0.3 * ( 1.0 - murk ) * mix( vec3( 1.0 ), uColor, 0.25 );

  vec3 color = base;
  if ( uReflect > 0.0 && vSeg.x > -0.5 ) {
    // The picture above, mirrored at the surface, rippling more the deeper it is.
    float grow = 0.35 + 0.65 * smoothstep( 0.0, 1.5, depth );
    float amp = uGrid.x > 0.5 ? uRipple * 2.0 * uGrid.x : uRipple * 0.06 * pxPerM;
    float rx = whole( sin( local.y * 11.0 - t * 2.6 + noise( vec2( local.x * 2.0, t * 0.5 ) ) * 3.0 ) * amp * grow );
    vec2 R = vec2( P.x + rx, 2.0 * surface - P.y );
    float inside = smoothstep( uSize.y + 2.0, uSize.y - 0.08 * uSize.y, R.y );
    vec3 refl = mirrored( R );
    if ( uGlowOn > 0.5 ) {
      vec2 g = R / uSize;
      vec2 s = vec2( 3.0 ) / uSize;
      vec3 glow = texture2D( tGlow, g ).rgb * 0.4 + ( texture2D( tGlow, g + vec2( s.x, 0.0 ) ).rgb + texture2D( tGlow, g - vec2( s.x, 0.0 ) ).rgb + texture2D( tGlow, g + vec2( 0.0, s.y ) ).rgb + texture2D( tGlow, g - vec2( 0.0, s.y ) ).rgb ) * 0.15;
      refl += glow;
    }
    refl = mix( refl, uColor * ( 0.35 + 0.65 * luma( refl ) ), 0.28 ) * 0.94;
    float k = uReflect * exp( -depth / max( uFade, 0.05 ) ) * inside;
    color = mix( base, refl, clamp( k, 0.0, 1.0 ) );
  }
  // The surface line (it moves with the waves): bright on a Water area, a light touch over a tile map's own.
  if ( vSeg.x > -0.5 && depthPx < artPx * ( uGrid.x > 0.5 ? 1.0 : 1.5 ) ) color = mix( color, vec3( 1.0 ), uHasArt > 0.5 ? 0.3 : 0.45 );
  gl_FragColor = vec4( color, 1.0 );
}
`
