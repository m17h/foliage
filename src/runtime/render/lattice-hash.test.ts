import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ShaderChunk } from 'three'
import { describe, expect, it } from 'vitest'
import { LATTICE_HASH, latticeHashGlsl } from './lattice-hash'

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

  it('no shader reads the one-liner at the corners of a grid', () => {
    // A function of a cell (as noise uses it): the rounding differs from card to card. Used on a pixel or a thing itself it is fine.
    const found: string[] = []
    const look = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) look(path)
        else if (/\.tsx?$/.test(entry.name) && !entry.name.includes('.test.')) {
          const text = readFileSync(path, 'utf8')
          for (const [, name] of text.matchAll(/float (\w+)\s*\(\s*vec2 \w+\s*\)\s*\{\s*return fract\(\s*sin\(\s*dot\(/g)) {
            if (new RegExp(`${name}\\(\\s*\\w+ \\+ vec2\\(`).test(text)) found.push(`${entry.name}: ${name}`)
          }
        }
      }
    }
    for (const dir of ['runtime', 'demos', 'templates', 'test-projects', 'shared']) look(join(process.cwd(), 'src', dir))
    expect(found).toEqual([])
  })
})
