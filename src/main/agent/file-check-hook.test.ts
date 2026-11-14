import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkWrittenFile } from './file-check-hook'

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

  it('stays quiet for good files, other files, other tools and paths outside the project', async () => {
    expect(await checkWrittenFile('Write', { file_path: join(dir, 'assets', 'ok.material.json') }, dir)).toBeNull()
    expect(await checkWrittenFile('Write', { file_path: join(dir, 'notes.md') }, dir)).toBeNull()
    expect(await checkWrittenFile('Read', { file_path: join(dir, 'assets', 'wall.material.json') }, dir)).toBeNull()
    expect(await checkWrittenFile('Write', { file_path: join(tmpdir(), 'elsewhere.material.json') }, dir)).toBeNull()
    expect(await checkWrittenFile('Write', { file_path: join(dir, 'missing.scene.json') }, dir)).toBeNull()
  })
})
