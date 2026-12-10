import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { isQuestion, reviewPrompt, reviewResult, withoutResult } from '../../shared/agent-review'
import { CheckpointStore } from './checkpoints'
import { writeReviewFiles } from './review-files'

let root = ''
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'foliage-review-')) })
afterEach(() => rm(root, { recursive: true, force: true }))

it('puts the shared files as they were at a restore point beside the game, text only, inside the project, and drops old ones', async () => {
  const project = join(root, 'game')
  await mkdir(join(project, 'behaviors'), { recursive: true })
  await writeFile(join(project, 'behaviors', 'Bat.ts'), 'before')
  await writeFile(join(project, 'bat.png'), 'picture')
  const store = new CheckpointStore({ dir: join(root, 'store'), projectDir: project })
  const { id } = await store.create('before-reply')
  await writeFile(join(project, 'behaviors', 'Bat.ts'), 'after')
  const day = 24 * 60 * 60 * 1000
  const first = await writeReviewFiles(project, ['behaviors/Bat.ts', 'bat.png', 'hero-1', 'new.ts', '../out.ts', 'a\\b.ts'], (p) => store.read(id, p), 5 * day)
  expect(first).toEqual({ dir: expect.stringMatching(/^\.foliage\/review\//), files: ['behaviors/Bat.ts'] })
  expect(await readFile(join(project, first!.dir, 'behaviors', 'Bat.ts'), 'utf8')).toBe('before')
  expect(await writeReviewFiles(project, ['hero-1'], (p) => store.read(id, p), 7 * day)).toBeNull()
  expect(existsSync(join(project, first!.dir))).toBe(false)
})

it('asks for a check in full, and reads the result line however it is dressed', () => {
  const text = reviewPrompt({ members: [{ title: 'Bats', asks: ['add bats'], said: 'Done.' }, { title: 'Speed', asks: ['faster', 'a bit less'], said: '' }], things: ['Hero (hero)'], base: null, byHand: ['Hero (hero): moved'] })
  for (const part of ['"Bats"', '"add bats"', '"faster" then "a bit less"', 'Hero (hero)', 'Hero (hero): moved']) expect(text).toContain(part)
  expect(reviewResult('All good.\n\nResult: Everything fits together.')).toBe('Everything fits together')
  expect(reviewResult('Fine.\n**Result: Both bats and speed work**')).toBe('Both bats and speed work')
  expect(reviewResult('Hm.\n\nResult: Should the totem be grey or gold?')).toBe('Should the totem be grey or gold?')
  expect(isQuestion('Grey or gold?')).toBe(true)
  expect(withoutResult('Hm.\n\nResult: Grey or gold?')).toBe('Hm.\n\n**Grey or gold?**')
  expect(reviewResult('No line.')).toBeNull()
  expect(withoutResult('All good.\n\nResult: Fits.')).toBe('All good.')
})
