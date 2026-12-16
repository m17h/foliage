import { mkdtemp, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OUTPUT_LIMIT } from '../project/folders'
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

describe('read-only reply comparisons', () => {
  const all = (paths: string[]) => ({ claude: paths, conflicts: [], kept: [] })
  const scene = 'scenes/main.scene.json'
  const write = (entities: unknown[]) => put(scene, JSON.stringify({ format: 'foliage.scene', version: 1, name: 'Town', entities }))

  it('limits review to the reply and mixed edits, keeping the current project and checkpoints intact', async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const parent = { id: 'shop', name: 'Shop', transform: { position: [3, 2, 1] } }
    const child = { id: 'stall', name: 'Stall', parent: 'shop', transform: { position: [0, 2, 0] } }
    await write([parent, child])
    const before = (await store.create('before-reply')).id
    await write([{ ...parent, name: 'Market' }])
    await put('scripts/player.ts', 'export const speed = 2')
    await put('assets/notes.md', 'A hand edit during the reply')
    const after = (await store.create('after-reply')).id
    await write([{ ...parent, name: 'Bakery' }])
    const current = await read(scene)
    const count = await objectCount()
    const review = await store.review(before, after, () => ({
      claude: [scene], conflicts: [{ path: 'scripts/player.ts', reason: 'both' }], kept: ['assets/notes.md'],
    }))
    expect(review.files.map((file) => file.path)).toEqual([scene, 'scripts/player.ts'])
    expect(review.files[0]?.later).toBe(true)
    expect(review.files[1]).toMatchObject({ conflict: 'both', later: false })
    const parts = review.files[0]!.parts
    expect(parts.find((p) => p.key === 'shop')?.fields).toContainEqual({ label: 'Name', before: 'Shop', after: 'Market', current: 'Bakery' })
    expect(parts.find((p) => p.key === 'stall')?.former?.map((t) => t.position)).toEqual([[3, 2, 1], [0, 2, 0]])
    expect(await objectCount()).toBe(count)
    expect(await read(scene)).toBe(current)
    expect(await read('assets/notes.md')).toBe('A hand edit during the reply')
  })

  it('links relative sheet paths in both directions and distinguishes a later deletion', async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const sheet = 'art/actors/shop.sprite.json', png = 'art/img/shop.png'
    const before = (await store.create('before-reply')).id
    await put(sheet, '{"image":"../img/shop.png"}')
    await put(png, '')
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
    await writeFile(join(project, png), bytes)
    await put('art/shop.png', 'invalid')
    const after = (await store.create('after-reply')).id
    await rm(join(project, png))
    const review = await store.review(before, after, all)
    const image = review.files.find((f) => f.path === png)!
    expect(image.later).toBe(true)
    expect(image.images?.after).toBe('data:image/png;base64,' + bytes.toString('base64'))
    expect(image.links).toEqual([{ path: sheet, incoming: true, when: 'after' }])
    expect(review.files.find((f) => f.path === sheet)?.links).toEqual([{ path: png, incoming: false, when: 'after' }])
    expect(review.files.find((f) => f.path === 'art/shop.png')?.images).toBeUndefined()
    expect(await exists(png)).toBe(false)
  })

  it('links a scene to its declared behavior and the behavior to an asset when both are new', async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const script = 'behaviors/mail/deliver.ts', png = 'art/letters.png'
    const before = (await store.create('before-reply')).id
    await write([{ id: 'post', name: 'Post', components: { behaviors: { MailRoute: {} } } }])
    await put(script, "export default defineBehavior({name:'MailRoute', setup({game}) { game.url('art/letters.png') }})")
    await put(png, 'letters')
    const after = (await store.create('after-reply')).id
    const review = await store.review(before, after, all)
    expect(review.files.find(f => f.path === scene)?.links).toEqual([{ path: script, incoming: false, when: 'after' }])
    expect(review.files.find(f => f.path === script)?.links).toEqual(expect.arrayContaining([
      { path: scene, incoming: true, when: 'after' }, { path: png, incoming: false, when: 'after' },
    ]))
  })

  it('reports unavailable versions and limits the file list without inventing deletions', async () => {
    const store = new CheckpointStore({ dir: storeDir, projectDir: project, maxFileBytes: 128 })
    const before = (await store.create('before-reply')).id
    await put(scene, 'x'.repeat(500))
    await Promise.all(Array.from({ length: 102 }, (_, i) => put('scripts/' + i + '.ts', 'export {}')))
    const after = (await store.create('after-reply')).id
    const report = await store.review(before, after, all)
    expect(report.files).toHaveLength(100)
    expect(report.omitted).toBe(3)
    expect(report.files[0]).toMatchObject({ path: scene, later: null, parts: [], note: expect.stringContaining('unavailable') })
    await expect(store.review('not-kept', after, all)).rejects.toThrow(/no longer kept/)
  })
})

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
    await put('tools/__pycache__/a.pyc', 'built')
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

  it('undoes changes in folders named like build output', async () => {
    await put('src/target/enemy.ts', 'mine')
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const before = (await store.create('before-reply')).id
    await put('src/target/enemy.ts', 'theirs')
    await put('dist/new.ts', 'new')
    const after = (await store.create('after-reply')).id
    expect(await store.changes(before, after)).toEqual(['dist/new.ts', 'src/target/enemy.ts'])
    await store.restore(undoOf(before, after))
    expect(await read('src/target/enemy.ts')).toBe('mine')
    expect(await scanProject(project).then((s) => s.files.has('dist/new.ts'))).toBe(false)
  })

  it('never takes a folder it did not save for a change', async () => {
    await put('build/level.json', '1')
    await put('.vscode/settings.json', '{}')
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const before = (await store.create('before-reply')).id
    // As saved by a version that left output folders out.
    const manifest = join(store.dir, 'checkpoints', `${before}.json`)
    const { skipped: _, ...old } = JSON.parse(await readFile(manifest, 'utf8'))
    delete old.files['build/level.json']
    delete old.files['.vscode/settings.json']
    await writeFile(manifest, JSON.stringify(old))
    const again = new CheckpointStore({ dir: storeDir, projectDir: project })
    const now = await again.create('after-reply')
    expect(now.reused).toBe(false)
    expect(await again.changes(before, now.id)).toEqual([])
    await again.restore({ target: before, from: before, to: null, expected: null })
    expect([await read('build/level.json'), await read('.vscode/settings.json')]).toEqual(['1', '{}'])
    // One that grows too big to save.
    for (let i = 0; i <= OUTPUT_LIMIT.files; i++) writeFileSync(join(project, 'build', `${i}.txt`), '')
    const big = await again.create('after-reply')
    expect(await again.changes(now.id, big.id)).toEqual([])
    await again.restore(undoOf(now.id, big.id))
    expect(await read('build/level.json')).toBe('1')
  }, 30_000)

  it('still follows saved files in a folder that outgrows the limit', async () => {
    await put('dist/page.html', 'mine')
    await put('dist/old.html', 'old')
    const store = new CheckpointStore({ dir: storeDir, projectDir: project })
    const before = (await store.create('before-reply')).id
    const grow = () => { for (let i = 0; i <= OUTPUT_LIMIT.files; i++) writeFileSync(join(project, 'dist', `${i}.txt`), '') }
    await put('dist/page.html', 'theirs')
    await put('dist/new.html', 'new')
    const after = (await store.create('after-reply')).id
    // A hand edit, then an export that makes the folder too big: the edit is in the copy Undo takes.
    await put('dist/page.html', 'by hand')
    grow()
    const plan = await store.plan(undoOf(before, after))
    const undone = await store.restore({ ...undoOf(before, after), seen: plan.seen })
    if (undone.stale) throw new Error('stale')
    expect([await read('dist/page.html'), undone.restored]).toEqual(['mine', ['dist/new.html', 'dist/page.html']])
    expect((await store.read(undone.savedAs, 'dist/page.html'))?.toString()).toBe('by hand')
    // A reply that changes and deletes files there itself.
    const start = (await store.create('before-reply')).id
    await put('dist/page.html', 'theirs')
    await rm(join(project, 'dist/old.html'))
    const end = (await store.create('after-reply')).id
    expect(await store.changes(start, end)).toEqual(['dist/old.html', 'dist/page.html'])
    await store.restore(undoOf(start, end))
    expect([await read('dist/page.html'), await read('dist/old.html')]).toEqual(['mine', 'old'])
  }, 60_000)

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
