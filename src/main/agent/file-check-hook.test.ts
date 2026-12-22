import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkWrittenFile, WriteBefore } from './file-check-hook'
import { handBaselines } from './hand-baselines'

describe('the check after the agent writes a project file', () => {
  let dir = ''
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'foliage-file-check-'))
    await mkdir(join(dir, 'assets'), { recursive: true })
    await writeFile(join(dir, 'assets', 'wall.material.json'), JSON.stringify({ base: 'bricks' }))
    await writeFile(join(dir, 'assets', 'ok.material.json'), JSON.stringify({ base: 'brick' }))
    await writeFile(join(dir, 'sliders.json'), '{ "sliders": [ }')
    await writeFile(join(dir, 'notes.md'), 'anything')
  })
  afterAll(() => rm(dir, { recursive: true, force: true }))

  it('answers a wrong file written with Write, Edit or MultiEdit, by its project path', async () => {
    const problem = await checkWrittenFile('Write', { file_path: join(dir, 'assets', 'wall.material.json') }, dir)
    expect(problem).toContain('assets/wall.material.json is not a valid material')
    expect(problem).toContain('base')
    expect(await checkWrittenFile('Edit', { file_path: 'sliders.json' }, dir)).toContain('Invalid JSON')
  })

  it("a retry after a broken write is compared with the last valid text: hand-set values it drops are still told", async () => {
    handBaselines.clear()
    const file = join(dir, 'effects', 'fire.effect.json')
    await mkdir(join(dir, 'effects'), { recursive: true })
    const effect = (rate: number, hand = true) => JSON.stringify({ format: 'foliage.effect', version: 1, name: 'Fire', emitters: [{ name: 'flames', rate }], ...(hand ? { hand: { flames: ['rate'] } } : {}) })
    await writeFile(file, effect(40))
    const writes = new WriteBefore()
    // A write that does not read.
    await writes.before('w1', 'Write', { file_path: file }, dir)
    await writeFile(file, '{ "format": "foliage.effect", ')
    expect(await checkWrittenFile('Write', { file_path: file }, dir, undefined, writes.take('w1'))).toContain('not a valid effect')
    // The retry is valid but drops the hand-set rate (and the record): told, though the text before it was broken.
    await writes.before('w2', 'Write', { file_path: file }, dir)
    await writeFile(file, effect(90, false))
    const told = await checkWrittenFile('Write', { file_path: file }, dir, undefined, writes.take('w2'))
    expect(told).toContain('flames rate')
    // A file that did not exist before has nothing of the user's to lose.
    await writes.before('w3', 'Write', { file_path: join(dir, 'effects', 'new.effect.json') }, dir)
    expect(writes.take('w3')).toBeNull()
  })

  it('tells what the person set by hand in a sound made by a program when a write drops it', async () => {
    handBaselines.clear()
    await mkdir(join(dir, 'sounds'), { recursive: true })
    const file = join(dir, 'sounds', 'crate.sound.json')
    const sound = (value: number, gain: number, hand = true) => JSON.stringify({ format: 'foliage.sound', version: 1, name: 'Crate', code: 'sounds/crate.js', sliders: { weight: { value } }, parts: [{ name: 'rattle', gain }], ...(hand ? { hand: ['sliders/weight/value', 'parts/rattle/gain'] } : {}) })
    await writeFile(file, sound(0.9, -6))
    const writes = new WriteBefore()
    await writes.before('s1', 'Write', { file_path: file }, dir)
    await writeFile(file, sound(0.2, 0, false))
    const told = await checkWrittenFile('Write', { file_path: file }, dir, undefined, writes.take('s1'))
    expect(told).toContain('weight')
    expect(told).toContain('rattle')
    await writes.before('s2', 'Write', { file_path: file }, dir)
    await writeFile(file, '{ "code": "sounds/crate.exe" }')
    expect(await checkWrittenFile('Write', { file_path: file }, dir, undefined, writes.take('s2'))).toContain('JavaScript file')
  })

  it('stays quiet for good files, other files, other tools and paths outside the project', async () => {
    expect(await checkWrittenFile('Write', { file_path: join(dir, 'assets', 'ok.material.json') }, dir)).toBeNull()
    expect(await checkWrittenFile('Write', { file_path: join(dir, 'notes.md') }, dir)).toBeNull()
    expect(await checkWrittenFile('Read', { file_path: join(dir, 'assets', 'wall.material.json') }, dir)).toBeNull()
    expect(await checkWrittenFile('Write', { file_path: join(tmpdir(), 'elsewhere.material.json') }, dir)).toBeNull()
    expect(await checkWrittenFile('Write', { file_path: join(dir, 'missing.scene.json') }, dir)).toBeNull()
  })
})

describe('the type check after the agent writes game code', () => {
  it('type-checks a written code file (with that file first), and only code files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'foliage-file-check-types-'))
    try {
      await mkdir(join(dir, 'behaviors'), { recursive: true })
      await writeFile(join(dir, 'behaviors', 'Hero.ts'), 'export {}')
      await writeFile(join(dir, 'notes.md'), 'anything')
      const calls: [string, readonly string[]][] = []
      const report = async (root: string, files: readonly string[]) => {
        calls.push([root, files])
        return 'Type check: 1 type error in game code.'
      }
      expect(await checkWrittenFile('Edit', { file_path: join(dir, 'behaviors', 'Hero.ts') }, dir, report)).toBe('Type check: 1 type error in game code.')
      expect(calls).toEqual([[dir, ['behaviors/Hero.ts']]])
      expect(await checkWrittenFile('Write', { file_path: join(dir, 'notes.md') }, dir, report)).toBeNull()
      expect(await checkWrittenFile('Write', { file_path: join(dir, '.foliage', 'types', 'x.ts') }, dir, report)).toBeNull()
      expect(calls).toHaveLength(1)
      // A failing check never breaks the hook.
      expect(await checkWrittenFile('Write', { file_path: join(dir, 'behaviors', 'Hero.ts') }, dir, () => Promise.reject(new Error('x')))).toBeNull()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
