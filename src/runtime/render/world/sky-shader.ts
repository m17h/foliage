/**
 * The sky's shader: a full-screen triangle at the far plane (depth 1) that
 * reconstructs each pixel's view ray from the camera's own matrices, so the
 * same material draws the visible sky and the six faces of the environment
 * capture. See ./sky.ts for what feeds it and @shared/look/atmosphere for
 * the atmosphere model.
 */
import { SKY_SAMPLES } from '@shared/look/atmosphere'
import { WORLD_FOG_FUNCTIONS } from './fog'

export const skyVertex = /* glsl */ `
  varying vec3 vSkyDir;
  void main() {
    vec2 clip = position.xy;
    vec3 view;
    if ( projectionMatrix[ 3 ][ 3 ] > 0.5 ) {
      // Orthographic: every pixel looks the same way.
      view = vec3( 0.0, 0.0, -1.0 );
    } else {
      view = vec3( ( clip.x + projectionMatrix[ 2 ][ 0 ] ) / projectionMatrix[ 0 ][ 0 ], ( clip.y + projectionMatrix[ 2 ][ 1 ] ) / projectionMatrix[ 1 ][ 1 ], -1.0 );
    }
    // World direction: the inverse of the view rotation is its transpose.
    vSkyDir = vec3( dot( viewMatrix[ 0 ].xyz, view ), dot( viewMatrix[ 1 ].xyz, view ), dot( viewMatrix[ 2 ].xyz, view ) );
    gl_Position = vec4( clip, 1.0, 1.0 );
  }
`

export const skyFragment = /* glsl */ `
  #define SKY_SAMPLES ${SKY_SAMPLES}
  varying vec3 vSkyDir;

  uniform int uMode;              // 0 procedural, 1 equirect image, 2 cube image, 3 flat color
  uniform int uStylized;
  uniform float uEnvPass;         // 1 while capturing the environment: no sun disc, no stars twinkle
  uniform float uEnvSaturation;   // saturation of the captured light (low suns: a softer, less purple fill)
  uniform vec3 uRayleigh[ SKY_SAMPLES ];
  uniform vec3 uMie[ SKY_SAMPLES ];
  uniform vec3 uBaseZenith;
  uniform vec3 uBaseHorizon;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;         // sunlight color times strength
  uniform float uSunDisc;         // disc brightness (0 hides it)
  uniform vec3 uMoonDir;
  uniform float uMoonStrength;
  uniform float uNight;
  uniform vec3 uGround;
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform float uCoverage;
  uniform float uCloudShade;
  uniform vec2 uCloudOffset;
  uniform sampler2D uNoise;
  uniform float uStars;
  uniform float uTime;
  uniform float uBrightness;
  uniform vec3 uFlat;
  uniform sampler2D uImage;
  uniform samplerCube uCube;
  uniform float uImageRotation;
  // Ground fog on the horizon (same function as the world's fog).
  uniform float uFogDensity;
  uniform vec4 uFogParams;
  uniform vec3 uFogBase;
  uniform vec3 uFogRayleigh;
  uniform vec3 uFogMie;
  uniform float uFogOn;

  ${WORLD_FOG_FUNCTIONS}

  vec3 tableAt( const in vec3 table[ SKY_SAMPLES ], float s ) {
    float x = sqrt( clamp( s, 0.0, 1.0 ) ) * float( SKY_SAMPLES - 1 );
    int i = int( min( floor( x ), float( SKY_SAMPLES - 2 ) ) );
    float f = x - float( i );
    return mix( table[ i ], table[ i + 1 ], f );
  }

  vec3 atmosphere( vec3 dir ) {
    float c = dot( dir, uSunDir );
    float s = max( dir.y, 0.0 );
    vec3 col = tableAt( uRayleigh, s ) * worldFogRayleighPhase( c ) + tableAt( uMie, s ) * worldFogMiePhase( c );
    col += mix( uBaseHorizon, uBaseZenith, sqrt( s ) );
    // Moon glow.
    col += vec3( 0.06, 0.07, 0.1 ) * uMoonStrength * worldFogMiePhase( dot( dir, uMoonDir ) ) * 0.25;
    return col;
  }

  vec3 stylized( vec3 dir ) {
    float s = max( dir.y, 0.0 );
    float c = dot( dir, uSunDir );
    float day = 1.0 - uNight;
    vec3 col = mix( uHorizon, uTop, pow( s, 0.55 ) ) * mix( 0.06, 1.0, day );
    col += uSunColor * ( smoothstep( 0.9, 1.0, c ) * 0.35 + smoothstep( 0.99, 1.0, c ) * 0.4 );
    col += mix( uBaseHorizon, uBaseZenith, sqrt( s ) ) * uNight * 2.0;
    return col;
  }

  float hash13( vec3 p ) {
    p = fract( p * 0.1031 );
    p += dot( p, p.zyx + 31.32 );
    return fract( ( p.x + p.y ) * p.z );
  }

  float cloudNoise( vec2 p ) {
    float n = texture2D( uNoise, p ).r * 0.62;
    n += texture2D( uNoise, p * 2.7 + 0.31 ).r * 0.26;
    n += texture2D( uNoise, p * 7.3 + 0.67 ).r * 0.12;
    return n;
  }

  void main() {
    vec3 dir = normalize( vSkyDir );
    vec3 col;
    if ( uMode == 3 ) {
      col = uFlat;
    } else if ( uMode == 1 ) {
      float a = atan( dir.z, dir.x ) + uImageRotation;
      vec2 uv = vec2( a * 0.15915494 + 0.5, asin( clamp( dir.y, -1.0, 1.0 ) ) * 0.31830989 + 0.5 );
      col = texture2D( uImage, uv ).rgb * uBrightness;
    } else if ( uMode == 2 ) {
      float cr = cos( uImageRotation );
      float sr = sin( uImageRotation );
      vec3 d = vec3( cr * dir.x - sr * dir.z, dir.y, sr * dir.x + cr * dir.z );
      col = textureCube( uCube, vec3( - d.x, d.y, d.z ) ).rgb * uBrightness;
    } else {
      vec3 horizonDir = normalize( vec3( dir.x, max( dir.y, 0.0 ), dir.z ) + vec3( 0.0, 1e-4, 0.0 ) );
      vec3 sky = uStylized == 1 ? stylized( horizonDir ) : atmosphere( horizonDir );
      // Below the horizon (where no ground covers it): the horizon's haze continues, a little paler,
      // and only slowly gives way to a soft ground tone straight down. Never a dark band.
      if ( dir.y < 0.0 ) {
        float l = dot( sky, vec3( 0.2126, 0.7152, 0.0722 ) );
        vec3 haze = mix( vec3( l ), sky, 0.7 );
        sky = mix( haze, uGround, smoothstep( 0.0, -0.45, dir.y ) * 0.9 );
      }

      float up = dir.y;
      float c = dot( dir, uSunDir );
      // Stars and moon behind everything else.
      if ( uNight > 0.0 && up > 0.0 ) {
        vec3 q = dir * 260.0;
        vec3 id = floor( q );
        float h = hash13( id );
        if ( h > 0.9965 ) {
          float d = length( fract( q ) - 0.5 );
          float twinkle = uEnvPass > 0.5 ? 1.0 : 0.75 + 0.25 * sin( uTime * ( 2.0 + h * 9.0 ) + h * 40.0 );
          sky += vec3( 0.9, 0.95, 1.0 ) * smoothstep( 0.32, 0.0, d ) * ( h - 0.9965 ) * 260.0 * 0.06 * uStars * uNight * twinkle * smoothstep( 0.0, 0.15, up );
        }
        float m = dot( dir, uMoonDir );
        float r = 0.022;
        if ( m > cos( r * 1.4 ) ) {
          vec3 off = ( dir - uMoonDir * m ) / r;
          float z = sqrt( max( 0.0, 1.0 - dot( off, off ) ) );
          vec3 n = normalize( off + uMoonDir * z );
          float lit = smoothstep( -0.05, 0.25, dot( n, uSunDir ) * 0.85 + 0.15 );
          float disc = smoothstep( cos( r ), cos( r * 0.96 ), m );
          sky = mix( sky, vec3( 0.75, 0.78, 0.86 ) * ( 0.06 + 0.94 * lit ) * 0.9, disc * uNight );
        }
      }
      // The sun's disc.
      if ( uSunDisc > 0.0 && uEnvPass < 0.5 ) {
        float r = 0.0095;
        float disc = smoothstep( cos( r * 1.25 ), cos( r ), c );
        sky += uSunColor * disc * uSunDisc;
      }
      // Under heavy cloud the horizon (and the haze below it) is the clouds' gray, not a clear band.
      if ( uCoverage > 0.7 ) {
        vec3 skyLight = atmosphere( normalize( vec3( 0.0, 0.6, 0.8 ) ) ) * 1.6 + uBaseZenith * 4.0;
        vec3 cloudGray = skyLight * mix( 1.0, 0.4, uCloudShade ) + uSunColor * mix( 0.2, 0.03, uCloudShade );
        float w = smoothstep( 0.7, 1.0, uCoverage ) * ( 1.0 - smoothstep( 0.05, 0.3, up ) ) * 0.85;
        sky = mix( sky, cloudGray * ( up < 0.0 ? mix( 1.0, 0.75, smoothstep( 0.0, -0.4, up ) ) : 1.0 ), w );
      }
      // Clouds on a curved layer above.
      if ( uCoverage > 0.001 && up > -0.02 ) {
        vec2 p = dir.xz / ( max( up, 0.0 ) + 0.12 ) * 0.11 + uCloudOffset;
        float n = cloudNoise( p );
        float threshold = mix( 0.62, 0.18, uCoverage );
        float soft = uStylized == 1 ? 0.03 : 0.16;
        float density = smoothstep( threshold, threshold + soft, n );
        if ( uCoverage > 0.85 ) density = mix( density, 1.0, smoothstep( 0.85, 1.0, uCoverage ) );
        // Light: thinner toward the sun means brighter.
        vec2 toSun = normalize( uSunDir.xz + vec2( 1e-4 ) ) * 0.018;
        float ahead = cloudNoise( p + toSun );
        float shade = clamp( 0.5 + ( n - ahead ) * 6.0, 0.0, 1.0 );
        if ( uStylized == 1 ) shade = step( 0.5, shade ) * 0.6 + 0.4;
        vec3 ambient = atmosphere( normalize( vec3( 0.0, 0.6, 0.8 ) ) ) * 1.6 + uBaseZenith * 4.0;
        vec3 lit = uSunColor * ( 0.75 + 0.25 * shade ) + ambient;
        vec3 dark = ambient * mix( 1.1, 0.35, uCloudShade ) + uSunColor * mix( 0.35, 0.04, uCloudShade );
        float under = clamp( density * mix( 0.35, 1.0, uCloudShade ) - shade * 0.45 + uCloudShade * uCoverage * 0.5, 0.0, 1.0 );
        vec3 cloud = mix( lit, dark, under );
        // Silver lining toward the sun.
        cloud += uSunColor * worldFogMiePhase( c ) * 0.06 * ( 1.0 - density );
        // Thin out toward the horizon, where the layer is seen edge-on.
        float fade = smoothstep( 0.0, 0.2, up );
        sky = mix( sky, cloud, density * fade );
      }
      col = sky * uBrightness;
    }
    // Ground fog on the horizon.
    if ( uFogOn > 0.5 ) {
      float tau = worldFogDepth( cameraPosition, dir, 4000.0, 0.0, uFogParams );
      vec3 tint = worldFogTint( uFogBase, dir, uSunDir, uFogRayleigh, uFogMie );
      col = mix( col, tint, 1.0 - exp( - tau ) );
    }
    if ( uEnvPass > 0.5 ) col = mix( vec3( dot( col, vec3( 0.2126, 0.7152, 0.0722 ) ) ), col, uEnvSaturation );
    gl_FragColor = vec4( col, 1.0 );
  }
`
