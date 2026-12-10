import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { editorWriteSeq, noteEditorWrite, resetEditorWrites } from '../project/editor-writes'
import { CheckpointStore } from './checkpoints'
import { ReplyLedger } from './reply-ledger'
import { ShellFileCheck } from './shell-file-check'

let root = ''
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'foliage-ledger-')) })
afterEach(async () => {
  resetEditorWrites()
  await rm(root, { recursive: true, force: true })
})

describe("whose changes a reply's undo covers (by stamps)", () => {
  it("restores Claude's files, offers ones the user changed too, leaves the user's own, and offers what no stamp explains", () => {
    const ledger = new ReplyLedger()
    ledger.start('t1', editorWriteSeq())
    ledger.noteClaudeWrites('t1', ['scripts/bat.ts'], 'w1', 'Write')
    ledger.action('t1', { id: 'b1', kind: 'command', tool: 'Bash', summary: 'node gen.js', files: ['art/made.png'] })
    // The editor saves: the scene (Claude's engine edit, and the user's drag), a tile map (the user's), a pixel doc (written inside Claude's call).
    noteEditorWrite('scenes/main.scene.json', '{}')
    noteEditorWrite('maps/cave.tilemap.json', '{}')
    noteEditorWrite('art/hero.pixel.json', '{}', { reply: 't1', action: 'e2' })
    ledger.finish('t1', editorWriteSeq(), { ai: ['scenes/main.scene.json'], user: ['scenes/main.scene.json', 'maps/cave.tilemap.json'], actions: { e1: ['scenes/main.scene.json'] } })
    const changed = ['art/hero.pixel.json', 'art/made.png', 'maps/cave.tilemap.json', 'scenes/main.scene.json', 'scripts/bat.ts', 'docs/notes.md', 'art/new-from-elsewhere.png']
    expect(ledger.scope('t1', changed, () => true)).toEqual({
      claude: ['art/hero.pixel.json', 'art/made.png', 'scripts/bat.ts'],
      conflicts: [{ path: 'scenes/main.scene.json', reason: 'both' }, { path: 'docs/notes.md', reason: 'unknown' }, { path: 'art/new-from-elsewhere.png', reason: 'unknown' }],
      kept: ['maps/cave.tilemap.json'],
    })
  })

  it("is unsure of the editor's saves when it never reported, and ignores saves after the reply", () => {
    const ledger = new ReplyLedger()
    ledger.start('t1', editorWriteSeq())
    noteEditorWrite('scenes/main.scene.json', '{}')
    ledger.finish('t1', editorWriteSeq(), null)
    noteEditorWrite('maps/cave.tilemap.json', '{}')
    expect(ledger.scope('t1', ['scenes/main.scene.json', 'maps/cave.tilemap.json'], () => true)).toEqual({
      claude: [],
      conflicts: [{ path: 'scenes/main.scene.json', reason: 'unsure' }, { path: 'maps/cave.tilemap.json', reason: 'unknown' }],
      kept: [],
    })
  })

  it("leaves another conversation's files alone, and offers the ones both changed", async () => {
    const ledger = new ReplyLedger()
    const dirFor = (projectDir: string) => join(projectDir, '.store', 'replies')
    ledger.configure(dirFor)
    ledger.start('mine', editorWriteSeq(), root)
    ledger.start('theirs', editorWriteSeq(), root)
    ledger.noteClaudeWrites('mine', ['a.ts', 'shared.ts'], 'w1')
    ledger.noteClaudeWrites('theirs', ['b.ts', 'shared.ts'], 'w2')
    noteEditorWrite('art/theirs.pixel.json', '{}', { reply: 'theirs', action: 'e1' })
    noteEditorWrite('scenes/main.scene.json', '{}')
    noteEditorWrite('maps/theirs.tilemap.json', '{}')
    ledger.finish('mine', editorWriteSeq(), { ai: ['scenes/main.scene.json'], user: [], others: ['scenes/main.scene.json', 'maps/theirs.tilemap.json'] })
    const changed = ['a.ts', 'art/theirs.pixel.json', 'b.ts', 'maps/theirs.tilemap.json', 'scenes/main.scene.json', 'shared.ts']
    const expected = {
      claude: ['a.ts'],
      conflicts: [{ path: 'scenes/main.scene.json', reason: 'conversation' }, { path: 'shared.ts', reason: 'conversation' }],
      kept: ['art/theirs.pixel.json', 'b.ts', 'maps/theirs.tilemap.json'],
    }
    expect(ledger.scope('mine', changed, () => true)).toEqual(expected)
    await ledger.flush()
    const later = new ReplyLedger()
    later.configure(dirFor)
    await later.load(root, 'mine')
    expect(later.scope('mine', changed, () => true)).toEqual(expected)
  })

  it('knows nothing of a reply it never saw: every file is a choice of unknown origin, none is taken', () => {
    expect(new ReplyLedger().scope('gone', ['a.ts'], () => true)).toEqual({ claude: [], conflicts: [{ path: 'a.ts', reason: 'unknown' }], kept: [] })
  })

  it('lists every action of a reply with its files, keeps them on disk, and finds them again after a restart', async () => {
    const dirFor = (projectDir: string) => join(projectDir, '.store', 'replies')
    const ledger = new ReplyLedger()
    ledger.configure(dirFor)
    ledger.start('t1', editorWriteSeq(), root)
    ledger.action('t1', { id: 'e1', kind: 'engine', tool: 'scene.createEntity', summary: 'Tree', objects: ['tree-1'] })
    ledger.noteClaudeWrites('t1', ['scripts/bat.ts'], 'w1', 'Write')
    ledger.finish('t1', editorWriteSeq(), { ai: ['scenes/main.scene.json'], user: [], actions: { e1: ['scenes/main.scene.json'] } })
    ledger.setUndone('t1', ['scripts/bat.ts'])
    await ledger.flush()
    const listed = ledger.actions('t1').map(({ at: _at, ...a }) => a)
    expect(listed).toEqual([
      { id: 'e1', kind: 'engine', tool: 'scene.createEntity', summary: 'Tree', files: ['scenes/main.scene.json'], objects: ['tree-1'] },
      { id: 'w1', kind: 'file', tool: 'Write', summary: 'scripts/bat.ts', files: ['scripts/bat.ts'], objects: [] },
    ])
    expect(JSON.parse(await readFile(join(dirFor(root), 't1.json'), 'utf8'))).toMatchObject({ id: 't1', undone: ['scripts/bat.ts'] })
    // A new app session: nothing in memory, read back from disk.
    const later = new ReplyLedger()
    later.configure(dirFor)
    expect(later.actions('t1')).toEqual([])
    expect(await later.load(root, 't1')).toBe(true)
    expect(later.actions('t1').map((a) => a.id)).toEqual(['e1', 'w1'])
    expect(later.undone('t1')).toEqual(['scripts/bat.ts'])
    expect(later.scope('t1', ['scenes/main.scene.json', 'scripts/bat.ts'], () => true).claude).toEqual(['scenes/main.scene.json', 'scripts/bat.ts'])
    expect(await later.load(root, 'not-there')).toBe(false)
  })

  it('an engine edit, a file write and a shell write are all attributed; a user edit between them never is; undo restores only those', async () => {
    const project = join(root, 'game')
    const put = async (path: string, text: string) => {
      await mkdir(join(project, path, '..'), { recursive: true })
      await writeFile(join(project, path), text)
    }
    const read = (path: string) => readFile(join(project, path), 'utf8')
    await put('scenes/main.scene.json', '{"v":0}')
    await put('scripts/player.ts', 'speed = 1')
    await put('notes.md', 'mine')
    await put('maps/cave.tilemap.json', '{"v":0}')
    const store = new CheckpointStore({ dir: join(root, 'store'), projectDir: project })
    const ledger = new ReplyLedger()
    const shell = new ShellFileCheck(project)

    ledger.start('t1', editorWriteSeq())
    const before = (await store.create('before-reply')).id
    // 1. Claude's engine edit: the editor autosaves the scene (no origin on autosave; the step is stamped e1).
    await put('scenes/main.scene.json', '{"v":1}')
    noteEditorWrite('scenes/main.scene.json', '{"v":1}')
    // 2. The user edits the tile map by hand in between (the editor saves it, unstamped).
    await put('maps/cave.tilemap.json', '{"v":"mine"}')
    noteEditorWrite('maps/cave.tilemap.json', '{"v":"mine"}')
    // 3. Claude's Write.
    await put('scripts/player.ts', 'speed = 5')
    ledger.noteClaudeWrites('t1', ['scripts/player.ts'], 'w1', 'Write')
    // 4. Claude's shell command writes a new file.
    await shell.start('b1')
    await put('scripts/enemy.ts', 'export {}')
    const command = await shell.finish('b1')
    ledger.action('t1', { id: 'b1', kind: 'command', tool: 'Bash', summary: 'node gen.js', files: command.changed })
    // The editor's report when the reply ends: the scene step stamped e1 is Claude's, the tile map step unstamped is the user's.
    ledger.finish('t1', editorWriteSeq(), { ai: ['scenes/main.scene.json'], user: ['maps/cave.tilemap.json'], actions: { e1: ['scenes/main.scene.json'] } })
    const after = (await store.create('after-reply')).id

    expect(command.changed).toEqual(['scripts/enemy.ts'])
    const scope = (changed: string[], existed: (path: string) => boolean) => ledger.scope('t1', changed, existed)
    const plan = await store.plan({ target: before, from: before, to: after, expected: after }, scope)
    expect(plan.revert.sort()).toEqual(['scenes/main.scene.json', 'scripts/player.ts'])
    expect(plan.remove).toEqual(['scripts/enemy.ts'])
    expect(plan.kept).toEqual(['maps/cave.tilemap.json'])
    expect(plan.conflicts).toEqual([])
    const result = await store.restore({ target: before, from: before, to: after, expected: after, seen: plan.seen }, scope)
    expect(result.stale).toBe(false)
    expect(await read('scenes/main.scene.json')).toBe('{"v":0}')
    expect(await read('scripts/player.ts')).toBe('speed = 1')
    await expect(read('scripts/enemy.ts')).rejects.toThrow()
    // The user's edit and their other files stay.
    expect(await read('maps/cave.tilemap.json')).toBe('{"v":"mine"}')
    expect(await read('notes.md')).toBe('mine')
  })

  // Q4 (2026-11-17 quality review): "Add a moving platform over a gap" dug the gap in the tile map
  // (its chunks, saved later in the background, unstamped) and the undo kept the chunks as the
  // user's: the platform went, the gap stayed.
  it("restores a tile map's chunks and pack with the map Claude changed, even when only the chunks changed", async () => {
    const project = join(root, 'game')
    const put = async (path: string, text: string) => {
      await mkdir(join(project, path, '..'), { recursive: true })
      await writeFile(join(project, path), text)
    }
    const read = (path: string) => readFile(join(project, path), 'utf8')
    await put('scenes/main.scene.json', '{"hand":"edited"}')
    await put('tilemaps/level1.tilemap.json', '{"size":[64,24]}')
    await put('tilemaps/level1.tilemap/0-0.chunk', 'ground')
    await put('tilemaps/level1.tilemap/1-0.chunk', 'ground')
    await put('tilemaps/level1.tilemap/chunks.pack', 'pack:ground')
    await put('terrains/hills.terrain/h-0-0.bin', 'flat')
    const store = new CheckpointStore({ dir: join(root, 'store'), projectDir: project })
    const ledger = new ReplyLedger()

    ledger.start('t1', editorWriteSeq())
    const before = (await store.create('before-reply')).id
    // Claude erases cells (a stamped tile map step): the map's .json does not change, its chunk and pack are saved later, unstamped.
    await put('tilemaps/level1.tilemap/1-0.chunk', 'GAP')
    noteEditorWrite('tilemaps/level1.tilemap/1-0.chunk', 'GAP')
    await put('tilemaps/level1.tilemap/chunks.pack', 'pack:GAP')
    noteEditorWrite('tilemaps/level1.tilemap/chunks.pack', 'pack:GAP')
    // Claude places the moving platform (a new object file written inside its call, the scene autosaved).
    await put('assets/objects/moving-platform.object.json', '{}')
    noteEditorWrite('assets/objects/moving-platform.object.json', '{}', { reply: 't1', action: 'e2' })
    await put('scenes/main.scene.json', '{"hand":"edited","platform":1}')
    noteEditorWrite('scenes/main.scene.json', '{"hand":"edited","platform":1}')
    // The user sculpts a terrain by hand meanwhile: its tiles stay theirs.
    await put('terrains/hills.terrain/h-0-0.bin', 'mine')
    noteEditorWrite('terrains/hills.terrain/h-0-0.bin', 'mine')
    ledger.finish('t1', editorWriteSeq(), {
      ai: ['assets/objects/moving-platform.object.json', 'scenes/main.scene.json', 'tilemaps/level1.tilemap.json'],
      user: ['terrains/hills.terrain.json'],
      actions: { e1: ['tilemaps/level1.tilemap.json'], e2: ['assets/objects/moving-platform.object.json', 'scenes/main.scene.json'] },
    })
    const after = (await store.create('after-reply')).id

    const scope = (changed: string[], existed: (path: string) => boolean) => ledger.scope('t1', changed, existed)
    const plan = await store.plan({ target: before, from: before, to: after, expected: after }, scope)
    expect(plan.revert.sort()).toEqual(['scenes/main.scene.json', 'tilemaps/level1.tilemap/1-0.chunk', 'tilemaps/level1.tilemap/chunks.pack'])
    expect(plan.remove).toEqual(['assets/objects/moving-platform.object.json'])
    expect(plan.conflicts).toEqual([])
    expect(plan.kept).toEqual(['terrains/hills.terrain/h-0-0.bin'])
    await store.restore({ target: before, from: before, to: after, expected: after, seen: plan.seen }, scope)
    expect(await read('tilemaps/level1.tilemap/1-0.chunk')).toBe('ground')
    expect(await read('tilemaps/level1.tilemap/chunks.pack')).toBe('pack:ground')
    expect(await read('scenes/main.scene.json')).toBe('{"hand":"edited"}')
    await expect(read('assets/objects/moving-platform.object.json')).rejects.toThrow()
    expect(await read('terrains/hills.terrain/h-0-0.bin')).toBe('mine')
  })

  it("offers a data folder's files as conflicts when the user changed its document too, and never claims look-alike paths", () => {
    const ledger = new ReplyLedger()
    ledger.start('t1', editorWriteSeq())
    noteEditorWrite('maps/cave.tilemap/0-0.chunk', 'x')
    noteEditorWrite('maps/cave.tilemapx/notes.txt', 'x')
    ledger.finish('t1', editorWriteSeq(), { ai: ['maps/cave.tilemap.json'], user: ['maps/cave.tilemap.json'], actions: {} })
    expect(ledger.scope('t1', ['maps/cave.tilemap/0-0.chunk', 'maps/cave.tilemapx/notes.txt'], () => true)).toEqual({
      claude: [],
      conflicts: [{ path: 'maps/cave.tilemap/0-0.chunk', reason: 'both' }],
      kept: ['maps/cave.tilemapx/notes.txt'],
    })
  })

  it('remembers what an undo put back, for bringing it back', () => {
    const ledger = new ReplyLedger()
    ledger.start('t1', 0)
    ledger.setUndone('t1', ['scripts/bat.ts'])
    expect(ledger.undone('t1')).toEqual(['scripts/bat.ts'])
    ledger.setUndone('t1', null)
    expect(ledger.undone('t1')).toBeNull()
  })
})
