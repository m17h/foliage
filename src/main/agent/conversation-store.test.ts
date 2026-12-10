import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ConversationStore, MAX_KEPT } from './conversation-store'

let dir = ''
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'foliage-conversations-')) })
afterEach(() => rm(dir, { recursive: true, force: true }))
const record = (id: string, updatedAt = 1, open = false) => ({ id, title: `Chat ${id}`, updatedAt, open, preview: 'hi', data: { items: [id] } })

it('keeps conversations across restarts, newest first, whole', async () => {
  const store = new ConversationStore(dir)
  await store.save(record('a', 1))
  await Promise.all([store.save(record('b', 2, true)), store.save({ ...record('b', 3, true), title: 'Renamed' })])
  const later = new ConversationStore(dir)
  expect((await later.list()).map((c) => [c.id, c.title, c.open])).toEqual([['b', 'Renamed', true], ['a', 'Chat a', false]])
  expect(await later.read('a')).toEqual(record('a', 1))
  await later.delete('a')
  expect(await later.read('a')).toBeNull()
  expect((await readdir(dir)).sort()).toEqual(['b.json'])
})

it('ignores broken files and unsafe ids, and cleans up unfinished writes', async () => {
  await writeFile(join(dir, 'bad.json'), '{ nope')
  await writeFile(join(dir, 'x.json.123.tmp'), '{}')
  const store = new ConversationStore(dir)
  expect(await store.list()).toEqual([])
  await store.save(record('../escape'))
  expect(await store.read('../escape')).toBeNull()
  expect(await readdir(dir)).toEqual(['bad.json'])
})

it('lets the oldest go past the limit, never an open tab', async () => {
  const store = new ConversationStore(dir)
  await store.save(record('tab', 0, true))
  for (let i = 1; i <= MAX_KEPT + 2; i++) await store.save(record(`c${i}`, i))
  const ids = (await store.list()).map((c) => c.id)
  expect(ids).toHaveLength(MAX_KEPT + 1)
  expect(ids).toContain('tab')
  expect(ids).not.toContain('c1')
  expect(ids).not.toContain('c2')
}, 20_000)
