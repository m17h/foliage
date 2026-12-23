import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ShaderChunk } from 'three'
import { describe, expect, it } from 'vitest'
import { BAYER4, LATTICE_HASH, latticeHashGlsl } from './lattice-hash'

/** The shader's arithmetic, step by step. */
function argument(glsl: string, x: number, y: number): number {
  const [, kx, ky, unit] = /i\.x \* (\d+) \) \) \+ i\.y \* (\d+);[\s\S]*?float\( d \) \/ (\d+)\.0/.exec(glsl)!.map(Number)
  const d = (Math.fround(Math.imul(x, kx!)) | 0) + Math.imul(y, ky!)
  return Math.fround(d | 0) / unit!
}

describe('random numbers for cells in shaders', () => {
  it('start from what Direct3D 11 makes of the one-liner, so pictures stay as they were', () => {
    const [a, b] = [Math.fround(127.1), Math.fround(311.7)]
    for (let x = -37; x <= 37; x++) for (let y = -37; y <= 37; y++) expect(argument(LATTICE_HASH, x, y)).toBe(Math.fround(Math.fround(x * a) + y * b))
  })

  it('use whole numbers that fit', () => {
    for (const glsl of [LATTICE_HASH, latticeHashGlsl('waterHash', 41.3, 289.1, 15731.7)]) {
      for (const k of glsl.match(/\* (\d+)/g)!) expect(Number(k.slice(2))).toBeLessThan(2 ** 31)
    }
    expect(ShaderChunk.common).toContain('float latticeHash(')
  })

  it('dithering keeps the order of the usual table', () => {
    const at = (x: number, y: number) => {
      const [bx, by] = [Math.floor(x / 2), Math.floor(y / 2)]
      const m = (a: number, b: number) => 2 * a + 3 * b - 4 * a * b
      return m(x - bx * 2, y - by * 2) * 4 + m(bx, by)
    }
    expect(BAYER4).toContain('2.0 * vec2( small.x, big.x ) + 3.0 * vec2( small.y, big.y ) - 4.0 * vec2( small.x, big.x ) * vec2( small.y, big.y )')
    expect([0, 1, 2, 3].map((y) => [0, 1, 2, 3].map((x) => at(x, y)))).toEqual([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]])
  })

  it('no shader reads a hash that cards round differently at the corners of a grid', () => {
    // A function of a cell, read one cell on (as noise does). Used on a pixel or a thing itself it is fine.
    const found: string[] = []
    const look = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) look(path)
        else if (/\.tsx?$/.test(entry.name) && !entry.name.includes('.test.')) {
          const text = readFileSync(path, 'utf8')
          for (const [, name, body] of text.matchAll(/float (\w+)\s*\(\s*vec[23] \w+\s*\)\s*\{([^}]*fract\([^}]*)\}/g)) {
            if (/latticeCell\(|texture|texelFetch/.test(body!)) continue
            if (new RegExp(`\\b${name}\\(\\s*\\w+ ?\\+ ?(vec[23]\\(|o\\.)`).test(text)) found.push(`${entry.name}: ${name}`)
          }
        }
      }
    }
    for (const dir of ['runtime', 'demos', 'templates', 'test-projects', 'shared']) look(join(process.cwd(), 'src', dir))
    expect(found).toEqual([])
  })
})
