/**
 * Shaders of shadows from 2D light (see shadows2d.ts for how they fit):
 *   - the occluder mask: sprites that block light (their art or a box at their
 *     base) and tile maps' blocking cells, drawn into a small screen-space
 *     picture covering the view and a margin around it. Red: blocks; green:
 *     how deep light reaches into it from the side facing the light (/ 8 units);
 *   - the polar pass: per casting light, one row of a texture holding, for each
 *     direction around the light, how far light goes before something blocks
 *     it (a 1D shadow map), how deep it reaches into what it hits, and where
 *     it leaves the blocker the light itself sits in (a torch in a wall);
 *   - the light shader's part (`LIGHT_SHADOW_PARS`, joined to LIGHT_FRAGMENT
 *     with LIGHT_SHADOWS defined): soft shadows from that row with a blocker
 *     search and percentage-closer filtering across directions (penumbrae
 *     widen away from the blocker, scaled by the light's softness), and the
 *     sun's shadows by marching toward it through the mask.
 */

/** Most casting lights per frame (rows of the polar texture). */
export const MAX_SHADOW_ROWS = 8
/** Most steps along a ray (the polar pass loop bound). */
export const MAX_POLAR_STEPS = 384
/** Depth values are stored over this many world units (mask green channel). */
export const DEPTH_RANGE = 8

/** Sprite quads into the occluder mask (the shared quad: positions -0.5..0.5). */
export const OCCLUDER_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec2 vPos;
  varying float vAlpha;
  void main() {
    vUv = uv;
    vPos = position.xy + 0.5;
    #ifdef USE_COLOR_ALPHA
      vAlpha = color.a;
    #else
      vAlpha = 1.0;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  }
`

export const OCCLUDER_FRAGMENT = /* glsl */ `
  uniform sampler2D map;
  uniform float uBox;
  uniform vec2 uBoxSize;
  uniform float uDepth;
  varying vec2 vUv;
  varying vec2 vPos;
  varying float vAlpha;
  void main() {
    if ( vAlpha < 0.5 ) discard;
    if ( uBox > 0.5 ) {
      if ( abs( vPos.x - 0.5 ) > uBoxSize.x * 0.5 || vPos.y > uBoxSize.y ) discard;
    } else if ( texture2D( map, vUv ).a < 0.5 ) discard;
    gl_FragColor = vec4( 1.0, uDepth, 0.0, 1.0 );
  }
`

/** A tile map's window of cells (one byte each: 0 light passes, else depth in cells * 32 / 255). */
export const TILE_OCCLUDER_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  }
`

export const TILE_OCCLUDER_FRAGMENT = /* glsl */ `
  uniform sampler2D tCells;
  uniform float uCellDepth;
  varying vec2 vUv;
  void main() {
    float v = texture2D( tCells, vUv ).r;
    if ( v < 0.5 / 255.0 ) discard;
    // Bytes hold depth * 32 (cells); uCellDepth turns cells into mask depth (cell size / range).
    gl_FragColor = vec4( 1.0, clamp( v * 255.0 / 32.0 * uCellDepth, 0.0, 1.0 ), 0.0, 1.0 );
  }
`

/**
 * One texel per direction (x) and casting light (y): (first blocker, depth
 * light reaches into it, where it leaves the blocker the light starts in,
 * how deep that one is lit), all over the light's range.
 */
export const POLAR_FRAGMENT = /* glsl */ `
  uniform sampler2D tOcc;
  uniform vec4 uLights[ ${MAX_SHADOW_ROWS} ];
  uniform float uSteps[ ${MAX_SHADOW_ROWS} ];
  uniform vec2 uMaskWorld;
  uniform vec2 uSize;
  void main() {
    int row = int( gl_FragCoord.y );
    vec4 L = uLights[ 0 ];
    float steps = uSteps[ 0 ];
    for ( int i = 1; i < ${MAX_SHADOW_ROWS}; i++ ) {
      if ( i == row ) { L = uLights[ i ]; steps = uSteps[ i ]; }
    }
    float R = max( L.z, 1e-4 );
    float ang = ( gl_FragCoord.x / uSize.x ) * 6.28318530718 - 3.14159265359;
    vec2 dir = vec2( cos( ang ), sin( ang ) ) / uMaskWorld;
    float dt = R / max( steps, 1.0 );
    vec2 start = L.xy;
    bool inside0 = all( greaterThanEqual( start, vec2( 0.0 ) ) ) && all( lessThanEqual( start, vec2( 1.0 ) ) );
    vec4 s0 = inside0 ? textureLod( tOcc, start, 0.0 ) : vec4( 0.0 );
    bool inStart = s0.r > 0.5;
    float d0 = inStart ? s0.g * ${DEPTH_RANGE.toFixed(1)} : 0.0;
    float e0 = 0.0;
    float hit = 2.0 * R;
    float depth = 0.0;
    for ( int i = 0; i < ${MAX_POLAR_STEPS}; i++ ) {
      if ( float( i ) >= steps ) break;
      float t = ( float( i ) + 0.5 ) * dt;
      vec2 q = start + dir * t;
      // Outside the mask nothing blocks (a light off the view still reaches into it).
      vec4 o = q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0 ? vec4( 0.0 ) : textureLod( tOcc, q, 0.0 );
      if ( inStart ) {
        if ( o.r < 0.5 ) { inStart = false; e0 = t; }
        continue;
      }
      if ( o.r > 0.5 ) { hit = t; depth = o.g * ${DEPTH_RANGE.toFixed(1)}; break; }
    }
    if ( inStart ) e0 = R;
    gl_FragColor = vec4( hit / R, depth / R, e0 / R, d0 / R );
  }
`

/**
 * Joined before LIGHT_FRAGMENT (with LIGHT_SHADOWS defined): its point and
 * cone lights call `lightShadowPoint`, the even (directional) light
 * `lightShadowSun`. Positions are the layer's world (rect = its view).
 */
export const LIGHT_SHADOW_PARS = /* glsl */ `
  uniform sampler2D tPolar;
  uniform sampler2D tOcc;
  uniform float uPolarV;
  uniform float uMaskK;
  uniform float uLightSize;
  uniform float uMinAngle;
  uniform float uEdge;
  uniform float uShadowStrength;
  uniform float uDarken;
  uniform float uSunReach;
  uniform float uStandLift;

  // Standing art seen from above is tested at its feet, lifted a little into what it stands on (never on its edge).
  vec2 shadowStandAt( vec2 p, float stand ) {
    return stand > 0.0 ? vec2( p.x, p.y - stand + uStandLift ) : p;
  }

  vec2 shadowMaskUv( vec2 p, vec4 rect ) {
    return ( ( p - rect.xy ) / rect.zw - 0.5 ) / uMaskK + 0.5;
  }

  float shadowOccAt( vec2 m ) {
    if ( m.x < 0.0 || m.y < 0.0 || m.x > 1.0 || m.y > 1.0 ) return 0.0;
    return textureLod( tOcc, m, 0.0 ).r;
  }

  vec4 shadowPolar( float ang, float R ) {
    return textureLod( tPolar, vec2( ang * 0.15915494309 + 0.5, uPolarV ), 0.0 ) * R;
  }

  float lightShadowPoint( vec2 at, float stand, vec2 lightPos, float R, vec4 rect ) {
    vec2 p = shadowStandAt( at, stand );
    vec2 d = p - lightPos;
    float dist = length( d );
    if ( dist < 1e-4 ) return 1.0;
    float ang = atan( d.y, d.x );
    float inside = step( 0.5, shadowOccAt( shadowMaskUv( p, rect ) ) );
    vec4 c = shadowPolar( ang, R );
    // Inside the blocker the light sits in (a torch on a wall): lit as deep as that blocker's face.
    if ( inside > 0.5 && dist <= c.b + uEdge ) return 1.0 - smoothstep( max( c.a, uEdge ), max( c.a, uEdge ) * 2.0, dist );
    // Nearest blocker over the widest penumbra this point can have.
    float wide = clamp( uLightSize / dist, uMinAngle, 0.45 );
    float near = c.r;
    near = min( near, shadowPolar( ang - wide, R ).r );
    near = min( near, shadowPolar( ang + wide, R ).r );
    near = min( near, shadowPolar( ang - wide * 0.5, R ).r );
    near = min( near, shadowPolar( ang + wide * 0.5, R ).r );
    if ( dist < near - uEdge ) return 1.0;
    float pen = uLightSize * max( dist - near, 0.0 ) / max( near, uEdge );
    float spread = clamp( 0.5 * pen / dist, uMinAngle, 0.45 );
    float vis = 0.0;
    for ( int i = 0; i < 7; i++ ) {
      vec4 s = shadowPolar( ang + ( float( i ) / 3.0 - 1.0 ) * spread, R );
      // Light reaches past where it first hits by how deep that blocker's face is lit, when this point is in it.
      float reach = s.r + inside * s.g;
      float soft = inside > 0.5 ? max( s.g * 0.5, uEdge ) : uEdge;
      vis += 1.0 - smoothstep( reach - soft, reach + uEdge, dist );
    }
    return mix( 1.0, vis / 7.0, uShadowStrength );
  }

  float lightShadowSun( vec2 uv, vec4 rect, float pixel, vec3 dir3, float stand ) {
    vec2 p = rect.xy + uv * rect.zw;
    if ( pixel > 0.0 ) p = ( floor( p / pixel ) + 0.5 ) * pixel;
    p = shadowStandAt( p, stand );
    float across = length( dir3.xy );
    if ( across < 1e-3 ) return 1.0;
    vec2 dir = dir3.xy / across;
    float reach = clamp( across / max( dir3.z, 0.05 ), 0.0, 4.0 ) * uSunReach;
    if ( reach < uEdge ) return 1.0;
    bool own = shadowOccAt( shadowMaskUv( p, rect ) ) > 0.5;
    float shade = 0.0;
    for ( int i = 0; i < 24; i++ ) {
      float t = ( float( i ) + 0.5 ) / 24.0 * reach;
      float o = shadowOccAt( shadowMaskUv( p + dir * t, rect ) );
      if ( own ) {
        if ( o < 0.5 ) own = false;
        continue;
      }
      shade = max( shade, o * ( 1.0 - smoothstep( 0.55 * reach, reach, t ) ) );
    }
    return 1.0 - shade * uShadowStrength;
  }
`
