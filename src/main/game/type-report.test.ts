import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ProjectInfo } from '@shared/project'
import { setCurrentProject } from '../project/state'
import { repoLayout, setEnginePaths } from './engine-paths'
import { typeScriptCompiler } from './engine-types'
import { checkTypesForBuild, enableGameTypeChecks, playTypeNote, summarizeTypes, typeReportAfterChange } from './type-report'

const engine = repoLayout(resolve(import.meta.dirname, '../../..'))

describe('what check_game_code reports about types', () => {
  const e = (file: string | undefined, line: number, code: number) => ({ ...(file ? { file, line, column: 1 } : {}), code, text: `e${code}` })
  it('leaves out errors the build reported at the same place, and syntax errors when the build failed', () => {
    const result = { checked: true, durationMs: 5, errors: [e('a.ts', 1, 2339), e('a.ts', 2, 1005), e('b.ts', 3, 2304)] }
    const ok = summarizeTypes(result, { ok: true, errors: [], warnings: [{ text: 'w', file: 'b.ts', line: 3 }] })
    expect(ok).toMatchObject({ checked: true, count: 2, errors: [{ file: 'a.ts', line: 1, text: 'e2339' }, { file: 'a.ts', line: 2 }] })
    expect(ok.errors[0]).not.toHaveProperty('code')
    expect(ok.note).toContain('do not stop the game')
    expect(summarizeTypes(result, { ok: false, errors: [{ text: 'x', file: 'c.ts', line: 1 }], warnings: [] }).count).toBe(2)
    expect(summarizeTypes({ checked: true, durationMs: 1, errors: [] }, { ok: true, errors: [], warnings: [] })).toEqual({ checked: true, count: 0, errors: [] })
    expect(summarizeTypes({ checked: false, durationMs: 1, errors: [], note: 'Types were not checked: x.' }, { ok: true, errors: [], warnings: [] }))
      .toEqual({ checked: false, count: 0, errors: [], note: 'Types were not checked: x.' })
  })

  it('caps the list', () => {
    const many = Array.from({ length: 25 }, (_, i) => e('a.ts', i + 1, 2339))
    const summary = summarizeTypes({ checked: true, durationMs: 1, errors: many }, { ok: true, errors: [], warnings: [] })
    expect(summary.count).toBe(25)
    expect(summary.errors).toHaveLength(10)
  })
})

describe.runIf(typeScriptCompiler(engine) !== null)('the type check in the running app', () => {
  let base = ''
  let root = ''
  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), 'foliage-type-report-'))
    root = join(base, 'game')
    await mkdir(join(root, 'behaviors'), { recursive: true })
    await writeFile(join(root, 'behaviors', 'Hero.ts'), `import { defineBehavior } from 'engine'
export default defineBehavior({
  name: 'Hero',
  params: { jumpHeight: { type: 'number', default: 2 } },
  setup({ entity, params }) {
    return { update(dt) { entity.position.y += params.jumpHieght * dt } }
  },
})
`)
    await writeFile(join(root, 'notes.md'), 'x')
    setEnginePaths(engine)
    enableGameTypeChecks(true, join(base, 'cache'))
    setCurrentProject({ path: root, name: 'Game' } as ProjectInfo)
  })
  afterAll(async () => {
    setCurrentProject(null)
    enableGameTypeChecks(false)
    setEnginePaths(null)
    await rm(base, { recursive: true, force: true })
  })

  it('reports after a code file changed, not after other files', async () => {
    const text = await typeReportAfterChange(root, ['behaviors/Hero.ts', 'notes.md'])
    expect(text).toMatch(/^Type check: 1 type error in game code\./)
    expect(text).toContain("behaviors/Hero.ts:6:")
    expect(text).toContain("'jumpHieght'")
    expect(await typeReportAfterChange(root, ['notes.md'])).toBeNull()
    // The first check starts the compiler: over 20 s on a busy machine.
  }, 60_000)

  it('gives check_game_code the errors and play_game one line', async () => {
    const summary = await checkTypesForBuild(root, { ok: true, errors: [], warnings: [] })
    expect(summary).toMatchObject({ checked: true, count: 1, errors: [{ file: 'behaviors/Hero.ts', line: 6 }] })
    expect(await playTypeNote()).toMatch(/^Type check: 1 error in game code \(they don't stop Play\), first: behaviors\/Hero\.ts:6 Property 'jumpHieght'.*check_game_code lists them\.$/)
  })

  it('stays quiet when turned off', async () => {
    enableGameTypeChecks(false)
    try {
      expect(await typeReportAfterChange(root, ['behaviors/Hero.ts'])).toBeNull()
      expect(await playTypeNote()).toBeNull()
    } finally {
      enableGameTypeChecks(true, join(base, 'cache'))
    }
  })
})
