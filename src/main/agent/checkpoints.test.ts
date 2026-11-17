import { mkdtemp, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CheckpointError, CheckpointManager, CheckpointStore, scanProject } from './checkpoints'

let root = ''
let project = ''
let storeDir = ''

async function put(path: string, text: string): Promise<void> {
  await mkdir(join(project, path, '..'), { recursive: true })
  await writeFile(join(project, path), text)
}
const read = (path: string) => readFile(join(project, path), 'utf8')
const exists = (path: string) => stat(join(project, path)).then(() => true, () => false)
async function objectCount(): Promise<number> {
  let n = 0
  for (const prefix of await readdir(join(storeDir, 'objects')).catch(() => [] as string[])) n += (await readdir(join(storeDir, 'objects', prefix))).length
  return n
}
const undoOf = (before: string, after: string) => ({ target: before, from: before, to: after, expected: after })
const redoOf = (savedAs: string, before: string, after: string) => ({ target: savedAs, from: before, to: after, expected: before })

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'foliage-checkpoints-'))
  project = join(root, 'My Game')
  storeDir = join(root, 'store')
  await mkdir(project)
  await put('foliage.project.json', '{"name":"My Game"}')
  await put('scenes/main.scene.json', '{"entities":[1]}')
  await put('scripts/player.ts', 'export const speed = 1\n')
  await put('assets/notes.md', 'mine')
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('checkpoints of a project (Undo Claude’s changes)', () => {
  it('puts back what a reply changed, removes what it made, brings back what it deleted, and can redo it', async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const before = (await store.create('before-reply')).id
    // The reply: edits a scene, makes a new script in a new folder, deletes the notes.
    await put('scenes/main.scene.json', '{"entities":[1,2,3]}')
    await put('scripts/enemies/bat.ts', 'export const bat = true\n')
    await rm(join(project, 'assets/notes.md'))
    const after = (await store.create('after-reply')).id
    expect(await store.changes(before, after)).toEqual(['assets/notes.md', 'scenes/main.scene.json', 'scripts/enemies/bat.ts'])

    const plan = await store.plan(undoOf(before, after))
    expect(plan).toMatchObject({ revert: ['scenes/main.scene.json'], recreate: ['assets/notes.md'], remove: ['scripts/enemies/bat.ts'], laterEdits: [], unavailable: [], conflicts: [], kept: [] })

    const undone = await store.restore(undoOf(before, after))
    if (undone.stale) throw new Error("stale without a preview")
    expect(undone.failed).toEqual([])
    expect(await read('scenes/main.scene.json')).toBe('{"entities":[1]}')
    expect(await read('assets/notes.md')).toBe('mine')
    expect(await exists('scripts/enemies/bat.ts')).toBe(false)
    // The folder the reply made, now empty, goes too; the user's folders stay.
    expect(await exists('scripts/enemies')).toBe(false)
    expect(await exists('scripts/player.ts')).toBe(true)

    // Bring Claude's changes back.
    expect(await store.plan(redoOf(undone.savedAs, before, after))).toMatchObject({ revert: ['scenes/main.scene.json'], recreate: ['scripts/enemies/bat.ts'], remove: ['assets/notes.md'], laterEdits: [] })
    const redone = await store.restore(redoOf(undone.savedAs, before, after))
    if (redone.stale) throw new Error("stale without a preview")
    expect(redone.failed).toEqual([])
    expect(await read('scenes/main.scene.json')).toBe('{"entities":[1,2,3]}')
    expect(await read('scripts/enemies/bat.ts')).toBe('export const bat = true\n')
    expect(await exists('assets/notes.md')).toBe(false)
  })

  it('keeps the user’s later edits to other files, and warns about later edits to the same files', async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const before = (await store.create('before-reply')).id
    await put('scenes/main.scene.json', '{"entities":[1,2]}')
    const after = (await store.create('after-reply')).id
    // The user works on after the reply.
    await put('scripts/player.ts', 'export const speed = 2\n')
    await put('scenes/main.scene.json', '{"entities":[1,2],"note":"mine"}')

    const plan = await store.plan(undoOf(before, after))
    expect(plan.revert).toEqual(['scenes/main.scene.json'])
    expect(plan.laterEdits).toEqual(['scenes/main.scene.json'])
    await store.restore(undoOf(before, after))
    expect(await read('scenes/main.scene.json')).toBe('{"entities":[1]}')
    expect(await read('scripts/player.ts')).toBe('export const speed = 2\n')
  })

  it('stores each version once: unchanged files cost nothing and an unchanged project reuses its checkpoint', async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const first = await store.create('before-reply')
    const objects = await objectCount()
    expect(objects).toBe(4)
    const again = await store.create('after-reply')
    expect(again).toEqual({ id: first.id, reused: true })
    await put('scripts/player.ts', 'export const speed = 3\n')
    const second = await store.create('before-reply')
    expect(second.reused).toBe(false)
    expect(await objectCount()).toBe(objects + 1)
    // A fresh store (app restarted) finds the checkpoints on disk.
    const reopened = new CheckpointStore({ dir: storeDir, projectDir: project })
    expect(await reopened.has(first.id)).toBe(true)
    expect(await reopened.changes(first.id, second.id)).toEqual(['scripts/player.ts'])
  })

  it('notices a same-size change that kept the file’s time (coarse disk clocks)', async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const file = join(project, 'scripts/player.ts')
    const time = new Date()
    await utimes(file, time, time)
    const before = (await store.create('before-reply')).id
    await writeFile(file, 'export const speed = 9\n')
    await utimes(file, time, time)
    const after = (await store.create('after-reply')).id
    expect(await store.changes(before, after)).toEqual(['scripts/player.ts'])
  })

  it('leaves out what is not the user’s work and never touches .git', async () => {
    await put('node_modules/pkg/index.js', 'x')
    await put('.git/config', '[core]')
    await put('dist/game.js', 'built')
    await put('.foliage/ENGINE_GUIDE.md', '# guide')
    await put('.foliage/blender.json', '{"version":1,"scripts":{}}')
    await put('scenes/main.scene.json.0123456789abcdef.tmp', 'partial')
    const { files } = await scanProject(project)
    expect([...files.keys()].sort()).toEqual(['.foliage/blender.json', 'assets/notes.md', 'foliage.project.json', 'scenes/main.scene.json', 'scripts/player.ts'])

    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const before = (await store.create('before-reply')).id
    await put('.git/HEAD', 'ref: refs/heads/main')
    await put('node_modules/pkg/index.js', 'changed')
    const after = (await store.create('after-reply')).id
    await store.restore(undoOf(before, after))
    expect(await read('.git/HEAD')).toBe('ref: refs/heads/main')
    expect(await read('node_modules/pkg/index.js')).toBe('changed')
  })

  it('keeps the newest checkpoints and deletes contents no kept checkpoint uses', async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project, maxCheckpoints: 3 })
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      await put('scripts/player.ts', `export const speed = ${i + 10}\n`)
      ids.push((await store.create('before-reply')).id)
    }
    expect(await store.has(ids[0]!)).toBe(false)
    expect(await store.has(ids[1]!)).toBe(false)
    expect(await store.has(ids[4]!)).toBe(true)
    // 3 unchanged files + one player.ts per kept checkpoint.
    expect(await objectCount()).toBe(6)
    await expect(store.plan(undoOf(ids[0]!, ids[4]!))).rejects.toBeInstanceOf(CheckpointError)
  })

  it('a size cap drops the oldest checkpoints but always keeps the newest few', async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project, maxBytes: 1 })
    const ids: string[] = []
    for (let i = 0; i < 5; i++) {
      await put('scripts/player.ts', `export const speed = ${i + 20}\n`)
      ids.push((await store.create('before-reply')).id)
    }
    expect(await Promise.all(ids.map((id) => store.has(id)))).toEqual([false, false, true, true, true])
  })

  it('does not keep copies of very large files and never deletes one outright', async () => {
    const trashed: string[] = []
    const store = new CheckpointStore({ dir: storeDir, projectDir: project, maxFileBytes: 16, trash: async (path) => { trashed.push(path); await rm(path) } })
    const before = (await store.create('before-reply')).id
    await put('assets/big.bin', 'a large generated file')
    await put('scenes/main.scene.json', '{"entities":[1,2,3,4,5,6]}')
    const after = (await store.create('after-reply')).id
    const plan = await store.plan(undoOf(before, after))
    // The scene was small before the reply (kept) but is large now: it can still go back.
    expect(plan.revert).toEqual(['scenes/main.scene.json'])
    expect(plan.remove).toEqual(['assets/big.bin'])
    await store.restore(undoOf(before, after))
    expect(trashed).toEqual([join(project, 'assets', 'big.bin')])

    // A large file the reply changed can't be put back: said, left alone.
    const store2 = new CheckpointStore({ dir: join(root, 'store2'), projectDir: project, maxFileBytes: 16 })
    await put('assets/big.bin', 'a large generated file, v1')
    const b2 = (await store2.create('before-reply')).id
    await put('assets/big.bin', 'a large generated file, v2')
    const a2 = (await store2.create('after-reply')).id
    expect((await store2.plan(undoOf(b2, a2))).unavailable).toEqual(['assets/big.bin'])
    await store2.restore(undoOf(b2, a2))
    expect(await read('assets/big.bin')).toBe('a large generated file, v2')
  })

  it('without a checkpoint after the reply, undoes everything changed since before it', async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const before = (await store.create('before-reply')).id
    await put('scripts/new.ts', 'new')
    const plan = await store.plan({ target: before, from: before, to: null, expected: null })
    expect(plan.remove).toEqual(['scripts/new.ts'])
    expect(plan.laterEdits).toEqual([])
  })

  it("restores only Claude's files, offers files both changed as conflicts, and leaves the user's own alone", async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const before = (await store.create('before-reply')).id
    await put('scripts/player.ts', 'export const speed = 9\n') // Claude
    await put('scenes/main.scene.json', '{"entities":[1,2]}') // both
    await put('assets/notes.md', 'my own edit during the reply') // the user
    const after = (await store.create('after-reply')).id
    const scope = (changed: string[]) => ({
      claude: changed.filter((p) => p.startsWith('scripts/')),
      conflicts: changed.filter((p) => p.startsWith('scenes/')).map((path) => ({ path, reason: 'both' as const })),
      kept: changed.filter((p) => p.startsWith('assets/')),
    })
    const plan = await store.plan(undoOf(before, after), scope)
    expect(plan.revert).toEqual(['scripts/player.ts'])
    expect(plan.conflicts).toEqual([{ path: 'scenes/main.scene.json', reason: 'both', change: 'revert', later: false }])
    expect(plan.kept).toEqual(['assets/notes.md'])
    // Without choosing the conflict: only Claude's file goes back.
    const result = await store.restore({ ...undoOf(before, after), seen: plan.seen }, scope)
    expect(result.stale).toBe(false)
    expect(result.stale === false && result.restored).toEqual(['scripts/player.ts'])
    expect(await read('scripts/player.ts')).toBe('export const speed = 1\n')
    expect(await read('scenes/main.scene.json')).toBe('{"entities":[1,2]}')
    expect(await read('assets/notes.md')).toBe('my own edit during the reply')
    // Choosing it puts it back too.
    const again = await store.plan(undoOf(before, after), scope)
    await store.restore({ ...undoOf(before, after), include: ['scenes/main.scene.json'], seen: again.seen }, scope)
    expect(await read('scenes/main.scene.json')).toBe('{"entities":[1]}')
    expect(await read('assets/notes.md')).toBe('my own edit during the reply')
  })

  it('refuses a confirmation made on a preview the files have moved on from, and writes nothing', async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const before = (await store.create('before-reply')).id
    await put('scripts/player.ts', 'export const speed = 9\n')
    const after = (await store.create('after-reply')).id
    const preview = await store.plan(undoOf(before, after))
    // The user edits an affected file after looking at the preview.
    await put('scripts/player.ts', 'export const speed = 12\n')
    const result = await store.restore({ ...undoOf(before, after), seen: preview.seen })
    expect(result.stale).toBe(true)
    expect(result.plan.laterEdits).toEqual(['scripts/player.ts'])
    expect(await read('scripts/player.ts')).toBe('export const speed = 12\n')
    // Confirming the new plan works.
    const done = await store.restore({ ...undoOf(before, after), seen: result.plan.seen })
    expect(done.stale).toBe(false)
    expect(await read('scripts/player.ts')).toBe('export const speed = 1\n')
  })

  it('one store per project folder, each in its own place', async () => {
    const manager = new CheckpointManager(join(root, 'all'))
    const a = manager.for(project)
    expect(manager.for(join(project, '.'))).toBe(a)
    const other = join(root, 'Other')
    await mkdir(other)
    expect(manager.for(other).dir).not.toBe(a.dir)
  })
})
