import { build } from 'esbuild'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { processesFor } from './processes'
import { decodeMappings, describeSource, SourceMapIndex, StackMapper } from './sourcemap'

const temps: string[] = []
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})

/** Bundles a small project with esbuild exactly like the game build does (external map, paths relative to the project). */
async function bundle(files: Record<string, string>, entry: string) {
  const root = mkdtempSync(join(tmpdir(), 'foliage-map-'))
  temps.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const result = await build({
    entryPoints: [join(root, entry)], absWorkingDir: root, outfile: join(root, '__foliage_game__.js'), bundle: true,
    write: false, format: 'esm', sourcemap: 'external', logLevel: 'silent',
  })
  const js = result.outputFiles.find((f) => f.path.endsWith('.js'))!.text
  const map = JSON.parse(result.outputFiles.find((f) => f.path.endsWith('.map'))!.text) as { sources: string[]; mappings: string }
  return { root, js, map }
}

/** 1-based line and column of `needle` in `text`. */
function position(text: string, needle: string): { line: number; column: number } {
  const index = text.indexOf(needle)
  if (index < 0) throw new Error(`missing ${needle}`)
  const before = text.slice(0, index).split('\n')
  return { line: before.length, column: before.at(-1)!.length + 1 }
}

describe('source map lookup', () => {
  it('decodes VLQ segments and handles empty lines', () => {
    // "AAAA;;AACA": line 1 col 0 -> source 0 line 0 col 0; line 3 col 0 -> source 0 line 1 col 0.
    const lines = decodeMappings('AAAA;;AACA')
    expect(lines).toHaveLength(3)
    expect([...lines[0]!]).toEqual([0, 0, 0, 0])
    expect([...lines[1]!]).toEqual([])
    expect([...lines[2]!]).toEqual([0, 0, 1, 0])
    expect(decodeMappings('AAAA,!!!').length).toBeGreaterThanOrEqual(0)
  })

  it('maps bundle positions back to TypeScript lines', async () => {
    const files = {
      'behaviors/Player.ts': `import { speed } from '../lib/math'\n\ntype Unused = { a: number }\n\nexport function update(value: { x?: { y: number } }) {\n  const factor: number = speed * 2\n  return value.x!.y * factor\n}\n`,
      'lib/math.ts': `export const speed: number = 3\n`,
    }
    const { js, map } = await bundle(files, 'behaviors/Player.ts')
    const index = new SourceMapIndex(map)
    const generated = position(js, 'value.x.y')
    const original = index.lookup(generated.line, generated.column)!
    expect(map.sources[original.source]).toBe('behaviors/Player.ts')
    expect(original.line).toBe(7)
    expect(index.lookup(10_000, 1)).toBeNull()
  })

  it('maps mixed runtime and game stacks and keeps the first project location', () => {
    const options = { projectRoot: '/project', engineFolders: { 'engine/runtime': '/runtime' } }
    const runtime = new StackMapper(new SourceMapIndex({ sources: ['/runtime/boot.ts'], mappings: 'AAAA' }), options)
    const mapper = new StackMapper(new SourceMapIndex({ sources: ['game.ts'], mappings: 'AACA' }), {
      ...options, runtimeMapper: name => name === 'play-core-12345678.js' ? runtime : null,
    })
    const mapped = mapper.mapStack('at age-game://game/play-core-12345678.js:1:1\nat age-game://game/game.js?build=4:1:1\nat play-chunk-AAAAAAAA.js:1:1')
    expect(mapped.stack).toBe('at engine/runtime/boot.ts:1:1\nat game.ts:2:1\nat play-chunk-AAAAAAAA.js:1:1')
    expect(mapped.location).toEqual({ file: 'game.ts', line: 2, column: 1 })
  })

  it('rewrites stack frames and picks the first project frame', async () => {
    const { root, js, map } = await bundle({
      'behaviors/Boom.ts': `export function explode() {\n  throw new Error('boom')\n}\n`,
    }, 'behaviors/Boom.ts')
    const mapper = new StackMapper(new SourceMapIndex(map), { projectRoot: root, engineFolders: {} })
    const at = position(js, 'throw new Error')
    const stack = [
      'Error: boom',
      `    at explode (age-game://game/game.js?build=12:${at.line}:${at.column})`,
      `    at age-game://game/game.js:${at.line}:${at.column}`,
      '    at somewhere (other.js:1:1)',
    ].join('\n')
    const mapped = mapper.mapStack(stack)
    expect(mapped.location).toEqual({ file: 'behaviors/Boom.ts', line: 2, column: 3 })
    expect(mapped.stack).toContain('at explode (behaviors/Boom.ts:2:3)')
    expect(mapped.stack).toContain('at behaviors/Boom.ts:2:3')
    expect(mapped.stack).toContain('other.js:1:1')
  })

  it('labels engine and package sources and never reports them as project code', () => {
    const options = { projectRoot: '/p', engineFolders: { 'engine/runtime': '/e/runtime', 'engine/packages': '/e/node_modules' } }
    expect(describeSource('behaviors/A.ts', options)).toEqual({ label: 'behaviors/A.ts', project: true })
    expect(describeSource('../e/runtime/boot.ts', options)).toEqual({ label: 'engine/runtime/boot.ts', project: false })
    expect(describeSource('../e/node_modules/three/build/three.module.js', options)).toEqual({ label: 'engine/packages/three/build/three.module.js', project: false })
    expect(describeSource('node_modules/x/index.js', options)).toEqual({ label: 'node_modules/x/index.js', project: false })
    expect(describeSource('foliage:entry', options)).toEqual({ label: 'game entry', project: false })
  })
})

describe('hung game processes', () => {
  it('only ends processes of the named frames, never the editor or the main process', () => {
    const tracked = new Map([['age-game-play-1', 100], ['age-game-inspect-2', 100], ['age-game-play-3', 200], ['editor', 5]])
    expect(processesFor(['age-game-play-1', 'age-game-inspect-2'], tracked, [5, 1])).toEqual([100])
    expect(processesFor(['editor', 'missing', 42], tracked, [5, 1])).toEqual([])
    expect(processesFor(['age-game-play-3'], tracked, [200])).toEqual([])
  })
})
