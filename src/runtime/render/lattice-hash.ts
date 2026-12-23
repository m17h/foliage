/**
 * The random number of a grid cell, for noise in shaders, without seams on any graphics card.
 *
 * The usual one-liner, `fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453)`, blows the last bit of the dot
 * product up to a whole new number. Noise asks for the same corner from the four cells around it, and a card may
 * round the product differently for each of them (one multiplication and addition done as a single step, or as
 * two): the corners then no longer meet and soft patches turn into hard squares. Measured on one PC: never
 * through Direct3D 11, at 27 of 100 corners through Vulkan. Which way a card goes is its own business.
 *
 * Here the product is made of whole numbers, which every card computes alike. Where they fit (cells within
 * about 35 of the middle) the numbers are those the one-liner gives through Direct3D 11, so pictures stay as
 * they were; farther out they are other, equally random ones.
 *
 * `latticeHash(vec2 cell)` is in three's `<common>` chunk: any material's shader can use it, game code too.
 */
import { ShaderChunk } from 'three'

/** A constant as 32-bit floats hold it, as a whole number of 1/2^n. */
function whole(value: number): { mantissa: number; bits: number } {
  let mantissa = Math.fround(value)
  let bits = 0
  for (; mantissa % 1; bits++) mantissa *= 2
  return { mantissa, bits }
}

/** GLSL for `float name(vec2 cell)`: `fract(sin(dot(cell, vec2(a, b))) * scale)`, for whole cells, the same everywhere. */
export function latticeHashGlsl(name: string, a = 127.1, b = 311.7, scale = 43758.5453): string {
  const x = whole(a)
  const y = whole(b)
  const bits = Math.max(x.bits, y.bits)
  const [kx, ky] = [x.mantissa * 2 ** (bits - x.bits), y.mantissa * 2 ** (bits - y.bits)]
  // The first product is rounded to a float and the second added to it, then rounded: as Direct3D 11 does.
  return /* glsl */ `
#ifndef HASH_${name}
#define HASH_${name}
highp float ${name}( highp vec2 cell ) {
  highp ivec2 i = ivec2( floor( cell + 0.5 ) );
  highp int d = int( float( i.x * ${kx} ) ) + i.y * ${ky};
  return fract( sin( float( d ) / ${2 ** bits}.0 ) * ${scale} );
}
#endif
`
}

export const LATTICE_HASH = latticeHashGlsl('latticeHash')

if (!ShaderChunk.common.includes('latticeHash')) ShaderChunk.common += LATTICE_HASH
