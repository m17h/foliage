import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEMO_IDS } from '@shared/demos'
import { PROJECT_TEMPLATES } from '@shared/project'
import { buildDemoFiles, buildTemplateFiles, type ProjectFiles } from '../project/templates'
import { repoLayout } from './engine-paths'
import { engineTypesKey, rewriteSharedImports, typeScriptCompiler } from './engine-types'
import { engineExports } from './engine-exports'
import {
  ENGINE_TSCONFIG, formatTypeErrors, isGameCodePath, parseCompilerOutput, prepareProjectTypes, PROJECT_TSCONFIG,
  projectTsconfigText, shortenTypes, sortTypeErrors, typeCheckProject, TYPES_DIR, type TypeErrorMessage,
} from './type-check'

const engine = repoLayout(resolve(import.meta.dirname, '../../..'))
const hasCompiler = typeScriptCompiler(engine) !== null
let base = ''
let cacheRoot = ''

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'foliage-typecheck-'))
  cacheRoot = join(base, 'cache')
})
// Thousands of engine type files: deleting them takes longer than the default 10 s on Windows runners.
afterAll(async () => {
  await rm(base, { recursive: true, force: true, maxRetries: 5 })
}, 120_000)

let count = 0
async function project(files: ProjectFiles | Record<string, string>): Promise<string> {
  const root = join(base, `p${++count}`)
  const entries = files instanceof Map ? [...files] : Object.entries(files)
  for (const [path, content] of entries) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  return root
}

const check = (root: string, focus?: string[]) => typeCheckProject(root, { engine, cacheRoot, ...(focus ? { focus } : {}) })

const HERO = `import * as THREE from 'three'
import { defineBehavior } from 'engine'

export default defineBehavior({
  name: 'Hero',
  params: {
    jumpHeight: { type: 'number', default: 2 },
  },
  setup({ entity, params }) {
    return {
      update(dt) {
        entity.sprite?.plya('run')
        entity.position.y += params.jumpHieght * dt
        entity.position.add(new THREE.Vector3(0, 1, 0))
      },
    }
  },
})
`

describe.runIf(hasCompiler)('type checking game code', () => {
  it('reports a misspelled method and a misspelled parameter with file:line, and writes the project tsconfig', async () => {
    const root = await project({ 'behaviors/Hero.ts': HERO })
    const result = await check(root)
    expect(result.checked).toBe(true)
    const found = result.errors.map((e) => [e.file, e.line, e.code])
    expect(found).toContainEqual(['behaviors/Hero.ts', 12, 2339])
    expect(found).toContainEqual(['behaviors/Hero.ts', 13, 2551])
    expect(result.errors).toHaveLength(2)
    expect(result.errors.find((e) => e.line === 12)!.text).toBe("Property 'plya' does not exist on type 'Sprite'.")
    // The inferred params type is long; it is shortened to its head.
    expect(result.errors.find((e) => e.line === 13)!.text).toMatch(/'jumpHieght' does not exist on type 'Params<…>'\. Did you mean 'jumpHeight'\?/)
    const text = formatTypeErrors(result)!
    expect(text).toContain('behaviors/Hero.ts:12:')
    expect(text).toContain('behaviors/Hero.ts:13:')
    expect(text.length).toBeLessThan(800)
    expect(await readFile(join(root, PROJECT_TSCONFIG), 'utf8')).toBe(projectTsconfigText())
    expect(existsSync(join(root, ENGINE_TSCONFIG))).toBe(true)
    expect(existsSync(join(root, TYPES_DIR, 'node_modules', 'engine', 'runtime', 'index.d.ts'))).toBe(true)
    expect(existsSync(join(root, TYPES_DIR, 'node_modules', '@types', 'three', 'index.d.ts'))).toBe(true)
  })

  it('types the tables of the project: the fields of a row have their types and a misspelled field is caught', async () => {
    const weapons = { format: 'foliage.data', version: 1, name: 'Weapons', fields: [{ key: 'name', type: 'text' }, { key: 'attack', type: 'number' }, { key: 'kind', type: 'choice', options: ['sword', 'bow'] }], rows: [{ id: 'iron-sword', name: 'Iron sword', attack: 5, kind: 'sword' }] }
    const root = await project({
      'data/weapons.data.json': JSON.stringify(weapons),
      'game.ts': `import { defineGame } from 'engine'
export default defineGame((game) => {
  const sword = game.data.get('weapons', 'iron-sword')
  const n: number = sword.attack
  const k: 'sword' | 'bow' | '' = sword.kind
  console.log(n, k, sword.atack)
  const other = game.data.get('anything', 'x')
  console.log(other?.whatever, game.inventories.get('bag').stat('attack', n))
})
`,
    })
    const result = await check(root)
    expect(result.checked).toBe(true)
    expect(result.errors.map((e) => [e.file, e.line, e.code])).toEqual([['game.ts', 6, 2551]])
    expect(result.errors[0]!.text).toMatch(/'atack' does not exist.*Did you mean 'attack'/)
  })

  it('checks game.ts and code imported from outside behaviors/, and wrong argument types', async () => {
    const root = await project({
      'game.ts': `import { defineGame } from 'engine'\nimport { speed } from './lib/tuning'\nexport default defineGame((game) => { game.events.emit(speed) })\n`,
      'lib/tuning.ts': `export const speed: number = 'fast'\n`,
    })
    const result = await check(root)
    expect(result.errors.map((e) => e.file)).toContain('lib/tuning.ts')
    expect(result.errors.some((e) => e.file === 'game.ts' && e.code === 2345)).toBe(true)
  })

  it.each(DEMO_IDS)('demo %s checks clean', async (demo) => {
    const result = await check(await project(buildDemoFiles('Demo', demo)))
    expect(result.checked).toBe(true)
    expect(result.errors).toEqual([])
  })

  it.each(PROJECT_TEMPLATES)('template %s checks clean (no code yet), and a first behavior in it too', async (template) => {
    const root = await project(buildTemplateFiles('Demo', template))
    expect(await check(root)).toMatchObject({ checked: true, errors: [] })
    await writeFile(join(root, 'behaviors', 'Spin.ts'), `import { defineBehavior } from 'engine'\nexport default defineBehavior({ name: 'Spin', params: { speed: { type: 'number', default: 1 } }, setup({ entity, params }) { return { update(dt) { entity.rotation.y += params.speed * dt } } } })\n`)
    expect(await check(root)).toMatchObject({ checked: true, errors: [] })
  })

  it('every engine behavior, copied into a project as "Customize this behavior" does, checks clean', async () => {
    // They are game code on the public API (2D and 3D characters, cameras, enemies, HUD, ...): the
    // declarations shipped to projects must carry everything they use.
    const dir = join(engine.runtimeDir, 'builtin')
    const files: Record<string, string> = {}
    for (const name of await readdir(dir)) {
      if (/^[A-Z]\w*\.ts$/.test(name)) files[`behaviors/${name}`] = await readFile(join(dir, name), 'utf8')
    }
    expect(Object.keys(files).length).toBeGreaterThan(20)
    const result = await check(await project(files))
    expect(result.checked).toBe(true)
    expect(result.errors).toEqual([])
  })

  it('the shipped declarations carry every export of the runtime (made from src/runtime/index.ts, so new API appears by itself)', async () => {
    const { names } = engineExports(engine.runtimeDir)
    expect(names.length).toBeGreaterThan(50)
    // The runtime's export list is read from its sources (engine-exports.ts), independently of the declarations.
    const root = await project({ 'behaviors/All.ts': `import type { ${names.join(', ')} } from 'engine'\nexport {}\n` })
    expect(await check(root)).toMatchObject({ checked: true, errors: [] })
    // And the check does see a name the runtime lacks.
    await writeFile(join(root, 'behaviors', 'All.ts'), `import type { NotAnEngineExport } from 'engine'\nexport {}\n`)
    expect((await check(root)).errors.map((e) => e.code)).toEqual([2305])
  })

  it('explains old or unknown imports', async () => {
    const root = await project({
      'behaviors/Old.ts': `import { Enemy, defineBehaviour } from 'engine'
import { parseScene } from '@shared/scene'
import { thing } from 'engine/runtime'
import lodash from 'lodash'
export const x = [Enemy, defineBehaviour, parseScene, thing, lodash]
`,
    })
    const result = await check(root)
    const text = (fragment: string) => result.errors.find((e) => e.text.includes(fragment))?.text ?? ''
    expect(text("'Enemy'")).toContain('engine behavior, not an export')
    expect(text("'defineBehaviour'")).toMatch(/defineBehavior/)
    expect(text("'@shared/scene'")).toContain('from "engine" only')
    expect(text("'engine/runtime'")).toContain('from "engine" only')
    expect(text("'lodash'")).toContain('File › Packages')
  })

  it('keeps the project\'s own tsconfig.json, uses its options, and checks with the engine\'s settings when it does not extend them', async () => {
    const root = await project({
      'behaviors/Loose.ts': `export function f(a: string | undefined) { return a.length }\n`,
      [PROJECT_TSCONFIG]: `{ "extends": "./${ENGINE_TSCONFIG}", "compilerOptions": { "strictNullChecks": true } }\n`,
    })
    const strict = await check(root)
    expect(strict.errors.map((e) => e.code)).toContain(18048)
    expect(await readFile(join(root, PROJECT_TSCONFIG), 'utf8')).toContain('strictNullChecks')
    await writeFile(join(root, PROJECT_TSCONFIG), `{ "compilerOptions": { "strict": true }, "include": ["nothing/**/*"] }\n`)
    // Not built on the engine's settings (paths, includes): the engine's own config is used.
    expect(await check(root)).toMatchObject({ checked: true, errors: [] })
  })

  it('rewrites the engine types when they are missing or from another engine version', async () => {
    const root = await project({ 'behaviors/A.ts': `import { defineBehavior } from 'engine'\nexport default defineBehavior({ name: 'A', setup() { return {} } })\n` })
    await prepareProjectTypes(root, { engine, cacheRoot })
    const marker = join(root, TYPES_DIR, 'node_modules', 'engine', 'runtime', 'index.d.ts')
    await rm(join(root, TYPES_DIR, 'node_modules'), { recursive: true })
    await writeFile(join(root, TYPES_DIR, 'tsconfig.json'), '{}')
    expect(await check(root)).toMatchObject({ checked: true, errors: [] })
    expect(existsSync(marker)).toBe(true)
    expect(await readFile(join(root, TYPES_DIR, 'tsconfig.json'), 'utf8')).toContain('"engine"')
    await writeFile(join(root, TYPES_DIR, 'engine-types.json'), '{"hash":"old"}')
    await prepareProjectTypes(root, { engine, cacheRoot, refresh: true })
    expect(JSON.parse(await readFile(join(root, TYPES_DIR, 'engine-types.json'), 'utf8')).hash).not.toBe('old')
  })

  it('is fast enough to run after every write (warm check well under a few seconds)', async () => {
    const root = await project(buildDemoFiles('Demo', 'lantern-hollow'))
    const first = await check(root)
    const times: number[] = []
    for (let i = 0; i < 3; i++) {
      await writeFile(join(root, 'behaviors', 'Extra.ts'), `import { defineBehavior } from 'engine'\nexport default defineBehavior({ name: 'Extra${i}', setup({ entity }) { return { update() { entity.position.x += ${i} } } } })\n`)
      times.push((await check(root, ['behaviors/Extra.ts'])).durationMs)
    }
    console.log(`type check timings (ms): first ${first.durationMs}, then ${times.join(', ')}`)
    expect(Math.max(...times)).toBeLessThan(5000)
  })

  it('shares one check between requests made while one runs', async () => {
    const root = await project({ 'behaviors/Hero.ts': HERO })
    const results = await Promise.all([check(root), check(root), check(root, ['behaviors/Hero.ts'])])
    for (const r of results) expect(r.errors).toHaveLength(2)
    // The second and third requests waited for the same (second) run.
    expect(results[2]!.durationMs).toBe(results[1]!.durationMs)
  })
})

describe('the engine types cache', () => {
  it('is made again when an engine source file changes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'foliage-types-key-'))
    try {
      const fake = { runtimeDir: join(dir, 'runtime'), sharedDir: join(dir, 'shared'), nodeModulesDir: join(dir, 'node_modules') }
      await mkdir(fake.runtimeDir, { recursive: true })
      await mkdir(fake.sharedDir, { recursive: true })
      await writeFile(join(fake.runtimeDir, 'index.ts'), 'export const a = 1')
      await writeFile(join(fake.runtimeDir, 'x.test.ts'), 'test')
      const compiler = join(dir, 'tsc')
      await writeFile(compiler, 'bin')
      const first = await engineTypesKey(fake, compiler)
      expect(await engineTypesKey(fake, compiler)).toBe(first)
      await writeFile(join(fake.runtimeDir, 'x.test.ts'), 'tests do not count')
      expect(await engineTypesKey(fake, compiler)).toBe(first)
      await writeFile(join(fake.sharedDir, 'settings.ts'), 'export const b = 2')
      expect(await engineTypesKey(fake, compiler)).not.toBe(first)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('reading compiler output', () => {
  const root = resolve('/proj')
  it('keeps project files with line and column, adds the first reasons, drops engine type files and files outside', () => {
    const output = [
      'behaviors/A.ts(3,7): error TS2322: Type \'string\' is not assignable to type \'number\'.',
      '  The expected type comes from property \'x\'.',
      '  Second reason.',
      '  Third reason (dropped).',
      '.foliage/types/node_modules/engine/runtime/api.d.ts(1,1): error TS1000: inside engine types',
      '../elsewhere/B.ts(1,1): error TS2304: Cannot find name \'q\'.',
      'error TS5083: Cannot read file \'tsconfig.json\'.',
      'Found 3 errors.',
    ].join('\n')
    expect(parseCompilerOutput(output, root)).toEqual([
      { file: 'behaviors/A.ts', line: 3, column: 7, code: 2322, text: 'Type \'string\' is not assignable to type \'number\'. The expected type comes from property \'x\'. Second reason.' },
      { code: 5083, text: 'Cannot read file \'tsconfig.json\'.' },
    ])
  })

  it('shortens long types to their head', () => {
    expect(shortenTypes(`on type 'Params<{ readonly moveSpeed: { readonly type: "number"; readonly default: 5; }; }>'.`)).toBe(`on type 'Params<…>'.`)
    expect(shortenTypes(`type '{ readonly moveSpeed: { readonly type: "number"; readonly default: 5; readonly min: 0; }; }'`)).toBe(`type '{ … }'`)
    expect(shortenTypes(`type 'Sprite'`)).toBe(`type 'Sprite'`)
  })

  it('puts the written files and wrong names first, and caps the report', () => {
    const e = (file: string, line: number, code: number): TypeErrorMessage => ({ file, line, column: 1, code, text: `e${code}` })
    const sorted = sortTypeErrors([e('b.ts', 1, 2322), e('a.ts', 5, 2339), e('c.ts', 9, 2322), e('a.ts', 2, 9999)], ['c.ts'])
    expect(sorted.map((x) => `${x.file}:${x.line}`)).toEqual(['c.ts:9', 'a.ts:5', 'b.ts:1', 'a.ts:2'])
    const many = Array.from({ length: 20 }, (_, i) => e('a.ts', i + 1, 2339))
    const text = formatTypeErrors({ checked: true, errors: many, durationMs: 1 }, { max: 4 })!
    expect(text.split('\n')).toHaveLength(6)
    expect(text).toContain('…and 16 more (check_game_code lists them).')
    expect(formatTypeErrors({ checked: true, errors: [], durationMs: 1 })).toBeNull()
  })

  it('knows which files are game code', () => {
    expect(isGameCodePath('behaviors/Hero.ts')).toBe(true)
    expect(isGameCodePath('game.js')).toBe(true)
    expect(isGameCodePath('lib/util.mts')).toBe(true)
    expect(isGameCodePath('behaviors/types.d.ts')).toBe(false)
    expect(isGameCodePath('.foliage/types/x.ts')).toBe(false)
    expect(isGameCodePath('node_modules/a/index.js')).toBe(false)
    expect(isGameCodePath('scenes/main.scene.json')).toBe(false)
  })

  it('makes @shared imports in engine declarations relative', () => {
    expect(rewriteSharedImports(`import type { A } from '@shared/scene';\nexport * from "@shared/x/y";\ntype B = import('@shared/play').C; // see @shared/motion`, 'runtime/render/a.d.ts'))
      .toBe(`import type { A } from '../../shared/scene';\nexport * from "../../shared/x/y";\ntype B = import('../../shared/play').C; // see @shared/motion`)
  })
})
