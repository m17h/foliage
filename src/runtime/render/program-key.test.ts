import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KEY_PARAMETERS, programChange, standInDistance } from './program-key'

/** A key as three writes it. */
function key(change: Partial<Record<(typeof KEY_PARAMETERS)[number], string | number>> = {}, { head = 'physical,STANDARD,', flags = [1 << 23, 1 << 23], tail = 'srgb,' } = {}): string {
  const values = KEY_PARAMETERS.map((name) => String(change[name] ?? (name === 'precision' ? 'highp' : name.startsWith('num') ? 0 : name.endsWith('Uv') || name === 'envMapMode' || name === 'fogExp2' ? 'false' : '')))
  return [head, ...values, ...flags, tail].join()
}

describe('three.js program keys', () => {
  it('are read in the order three writes them', () => {
    const source = readFileSync(join(process.cwd(), 'node_modules/three/src/renderers/webgl/WebGLPrograms.js'), 'utf8')
    const body = source.slice(source.indexOf('function getProgramCacheKeyParameters('), source.indexOf('function getProgramCacheKeyBooleans('))
    expect([...body.matchAll(/parameters\.(\w+)/g)].map((m) => m[1])).toEqual([...KEY_PARAMETERS])
  })

  it('flags mean what the engine takes them for', () => {
    const source = readFileSync(join(process.cwd(), 'node_modules/three/src/renderers/webgl/WebGLPrograms.js'), 'utf8')
    const body = source.slice(source.indexOf('function getProgramCacheKeyBooleans('), source.indexOf('function getUniforms('))
    const [first, second] = body.split('array.push( _programLayers.mask );')
    const read = (part: string) => Object.fromEntries([...part.matchAll(/parameters\.(\w+)[^)]*\)\s*_programLayers\.enable\( (\d+) \)/g)].map((m) => [m[1], Number(m[2])]))
    expect(read(first!)).toMatchObject({ instancing: 0, instancingColor: 1, instancingMorph: 2, envMap: 4, alphaTest: 9, vertexAlphas: 11, batching: 18, batchingColor: 20, vertexNormals: 23 })
    expect(read(second!)).toMatchObject({ fog: 0, skinning: 5, morphTargets: 6, premultipliedAlpha: 9, shadowMapEnabled: 10, doubleSided: 11, flipSided: 12, opaque: 17 })
  })

  it('say what changed', () => {
    expect(programChange(key({ numPointLights: 3 }), [key({ numPointLights: 2 })])).toBe('point lights 2 to 3')
    expect(programChange(key(), [])).toBe('')
  })
})

describe('a program that draws in the place of another for a moment', () => {
  const wanted = key({ numPointLights: 3, mapUv: 'uv', numDirLights: 1 })
  it('may do less', () => {
    expect(standInDistance(wanted, key({ numPointLights: 2, mapUv: 'uv', numDirLights: 1 }), false)).toBe(1)
    expect(standInDistance(wanted, key({ numPointLights: 1, numDirLights: 1 }), false)).toBe(2)
  })
  it('may lack the extras something just brought up (extras.ts)', () => {
    const wet = key({ mapUv: 'uv' }, { head: 'physical,STANDARD,,WORLD_EXTRAS,4' })
    expect(standInDistance(wet, key({ mapUv: 'uv' }), false)).toBe(1)
    expect(programChange(wet, [key({ mapUv: 'uv' })])).toBe('wet weather, indoor light or the pixel look')
  })
  it('may not read what is not there, or feed on another shape', () => {
    expect(standInDistance(wanted, key({ numPointLights: 4, mapUv: 'uv' }), false)).toBeNull()
    expect(standInDistance(wanted, key({ mapUv: 'uv', normalMapUv: 'uv' }), false)).toBeNull()
    expect(standInDistance(wanted, key({ mapUv: 'uv', toneMapping: 4 }), false)).toBeNull()
    expect(standInDistance(wanted, key({ mapUv: 'uv', envMapMode: 306 }), false)).toBeNull()
    // Skinned or not.
    expect(standInDistance(wanted, key({ mapUv: 'uv' }, { flags: [1 << 23, (1 << 23) | (1 << 5)] }), false)).toBeNull()
    expect(standInDistance(wanted, key({}, { head: 'basic,' }), true)).toBeNull()
  })
  it('may have other shader changes only when it was made for the same material', () => {
    const other = key({ mapUv: 'uv' }, { tail: 'srgb,wet' })
    expect(standInDistance(wanted, other, false)).toBeNull()
    expect(standInDistance(wanted, other, true)).toBeGreaterThan(0)
  })
})
