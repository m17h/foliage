import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene } from '../../shared/scene'
import { addEntity, createEntity, updateEntity } from '../../shared/scene-ops'
import type { FileChangeEvent } from '../../shared/project'
import { heldBack } from '../project/file-event-hold'
import { noteEditorWrite, resetEditorWrites } from '../project/editor-writes'
import { SHELL_START_TOOLS, SHELL_TOOLS, ShellFileCheck, listCheckable, takeSnapshot } from './shell-file-check'
import { CheckpointStore } from './checkpoints'
import { OUTPUT_LIMIT } from '../project/folders'
import { ReplyLedger } from './reply-ledger'

let dir = ''
const put = async (path: string, text: string) => {
  await mkdir(join(dir, path, '..'), { recursive: true })
  await writeFile(join(dir, path), text)
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'foliage-shell-check-'))
  await put('assets/ok.material.json', JSON.stringify({ base: 'brick' }))
  await put('assets/old-broken.material.json', JSON.stringify({ base: 'bricks' }))
  await put('notes.md', 'anything')
})
afterEach(async () => {
  resetEditorWrites()
  await rm(dir, { recursive: true, force: true })
})

describe('the file check after a shell command', () => {
  it('undoes Blender output ownership with the model and leaves regenerated data alone', async () => {
    const manifest = '.foliage/blender.json'
    const original = '{"version":1,"scripts":{}}'
    await put(manifest, original)
    const store = new CheckpointStore({ dir: join(dir, '.cache/checkpoints'), projectDir: dir })
    const before = (await store.create('before-reply')).id
    const check = new ShellFileCheck(dir)
    const ledger = new ReplyLedger()
    ledger.start('reply', 0)
    await check.start('model')
    await put('assets/villager.glb', 'new model')
    await put(manifest, '{"version":1,"scripts":{"villager.blender.py":{"outputs":{}}}}')
    await put('.foliage/types/index.d.ts', 'generated')
    const { changed } = await check.finish('model', true)
    expect(changed.sort()).toEqual([manifest, 'assets/villager.glb'])
    ledger.action('reply', { id: 'model', kind: 'tool', tool: 'mcp__engine__run_blender', summary: 'Villager', files: changed })
    ledger.finish('reply', 0, { ai: [], user: [] })
    const after = (await store.create('after-reply')).id
    const undo = await store.restore({ target: before, from: before, to: after, expected: after },
      (paths, existed) => ledger.scope('reply', paths, existed))
    expect(undo.stale === false && undo.restored.sort()).toEqual([manifest, 'assets/villager.glb'])
    expect(await readFile(join(dir, manifest), 'utf8')).toBe(original)
    expect(await readFile(join(dir, '.foliage/types/index.d.ts'), 'utf8')).toBe('generated')
  })

  it('says when a command makes a folder too big for Undo, and still finds the files it changed there', async () => {
    await put('dist/page.html', 'mine')
    await put('dist/gone.html', 'mine')
    const check = new ShellFileCheck(dir)
    await check.start('export')
    await put('dist/page.html', 'changed')
    await rm(join(dir, 'dist/gone.html'))
    for (let i = 0; i <= OUTPUT_LIMIT.files; i++) writeFileSync(join(dir, 'dist', `${i}.txt`), '')
    const result = await check.finish('export')
    expect(result.changed).toEqual(['dist/gone.html', 'dist/page.html'])
    expect(result.notice).toContain('dist is now too big for Undo')
    await check.start('next')
    expect((await check.finish('next')).notice).toBeNull()
  }, 60_000)

  it('does not attribute a concurrent Blender record to an ordinary command or a different conversation', async () => {
    const check = new ShellFileCheck(dir, undefined, undefined, () => false)
    await check.start('command')
    await put('.foliage/blender.json', 'another run')
    expect((await check.finish('command')).changed).toEqual([])
    const other = new ShellFileCheck(dir, undefined, undefined, () => true)
    await other.start('other')
    await put('.foliage/blender.json', 'newer record')
    expect((await other.finish('other', true)).changed).toEqual([])
  })

  it('matches the shell tools', () => {
    expect(['Bash', 'PowerShell', 'BashOutput'].every((t) => SHELL_TOOLS.test(t))).toBe(true)
    expect(SHELL_TOOLS.test('Write')).toBe(false)
    expect(SHELL_START_TOOLS.test('BashOutput')).toBe(false)
  })

  it('lists only files the editor reads, outside dependency and engine folders', async () => {
    await put('node_modules/x/broken.scene.json', '{')
    await put('.foliage/a.scene.json', '{')
    expect([...(await listCheckable(dir)).keys()].sort()).toEqual(['assets/ok.material.json', 'assets/old-broken.material.json'])
  })

  it('checks the files a command made or changed, and only those', async () => {
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    // The command: a script writes a broken scene and a broken sliders file, and rewrites a good material.
    await put('scenes/level.scene.json', '{ "entities": [ }')
    await put('sliders.json', '{ "sliders": [ }')
    await put('assets/ok.material.json', JSON.stringify({ base: 'brick', tint: '#ff0000' }))
    const result = await check.finish('call-1')
    const problem = result.message
    expect(result.changed).toEqual(['assets/ok.material.json', 'scenes/level.scene.json', 'sliders.json'])
    expect(problem).toContain('scenes/level.scene.json')
    expect(problem).toContain('Invalid JSON')
    expect(problem).toContain('sliders.json')
    // A file that was already wrong before the command is not this command's doing.
    expect(problem).not.toContain('old-broken')
  })

  it('tells what the user set by hand that a command dropped from an effect or a UI document', async () => {
    const effect = (rate: number, hand: boolean) => JSON.stringify({ format: 'foliage.effect', version: 1, name: 'Fire', emitters: [{ name: 'flames', rate }, { name: 'smoke', rate: 2 }], ...(hand ? { hand: { flames: ['rate'] } } : {}) })
    await put('effects/fire.effect.json', effect(40, true))
    await put('effects/plain.effect.json', effect(40, false))
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    // A script (sed, a Node script) rewrites both: the hand-set rate and the record are gone from one.
    await put('effects/fire.effect.json', effect(70, false))
    await put('effects/plain.effect.json', effect(70, false))
    const result = await check.finish('call-1')
    expect(result.message).toContain('effects/fire.effect.json: The user set these by hand')
    expect(result.message).toContain('flames rate')
    expect(result.message).not.toContain('plain.effect.json')
    // Snapshots keep the text of effects and UI documents before a command.
    expect((await takeSnapshot(dir)).hand.get('effects/fire.effect.json')).toBe(effect(70, false))
  })

  it('type-checks game code a command made, changed or removed, and says nothing when no code changed', async () => {
    await put('behaviors/Old.ts', 'export {}')
    const calls: (readonly string[])[] = []
    const report = async (_root: string, files: readonly string[]) => {
      calls.push(files)
      return 'Type check: 2 type errors in game code.'
    }
    const check = new ShellFileCheck(dir, undefined, report)
    await check.start('call-1')
    await put('behaviors/Hero.ts', 'export const a = 1')
    await put('lib/util.js', 'export const b = 2')
    await rm(join(dir, 'behaviors', 'Old.ts'))
    await put('notes.md', 'changed')
    const result = await check.finish('call-1')
    expect(calls).toEqual([['behaviors/Hero.ts', 'behaviors/Old.ts', 'lib/util.js']])
    expect(result.message).toBe('Type check: 2 type errors in game code.')
    await check.start('call-2')
    await put('notes.md', 'again')
    expect((await check.finish('call-2')).message).toBeNull()
    expect(calls).toHaveLength(1)
  })

  it('stays quiet when a command changed nothing the editor reads', async () => {
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    await put('notes.md', 'changed')
    await put('assets/ok.material.json', JSON.stringify({ base: 'brick', roughness: 0.5 }))
    const result = await check.finish('call-1')
    expect(result.message).toBeNull()
    expect(result.notice).toBeNull()
    // Every file it changed is the command's (for "Undo Claude's changes"), not only the ones the editor reads.
    expect(result.changed).toEqual(['assets/ok.material.json', 'notes.md'])
  })

  it("does not count a file holding exactly what the editor saved meanwhile as the command's", async () => {
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    await put('notes.md', 'by the command')
    // The user's edit, saved by the editor while the command ran.
    const mine = JSON.stringify({ base: 'brick', tint: '#00ff00' })
    await put('assets/ok.material.json', mine)
    noteEditorWrite('assets/ok.material.json', mine)
    expect((await check.finish('call-1')).changed).toEqual(['notes.md'])
  })

  it('checks what a background command changed when its output is read', async () => {
    const check = new ShellFileCheck(dir)
    await check.start('bash-1')
    expect((await check.finish('bash-1')).message).toBeNull()
    // The background job writes later; BashOutput has no list of its own.
    await put('assets/wall.material.json', JSON.stringify({ base: 'bricks' }))
    const later = await check.finish('output-1')
    expect(later.message).toContain('assets/wall.material.json is not a valid material')
    expect(later.changed).toEqual(['assets/wall.material.json'])
  })
})

describe('locks against shell commands', () => {
  const locked = () => {
    let doc = createEmptyScene('Village')
    doc = addEntity(doc, createEntity('box', { id: 'house', name: 'House' }))
    doc = addEntity(doc, createEntity('box', { id: 'tree', name: 'Tree' }))
    return updateEntity(doc, 'house', { components: { locked: true } as never })
  }
  const PATH = 'scenes/village.scene.json'
  const changed = (send: (event: FileChangeEvent) => void) => heldBack({ path: PATH, kind: 'changed', isDirectory: false }, send)

  it('puts back a scene a command changed against the locks, exactly, and the editor only hears of it after', async () => {
    const original = serializeScene(locked()) + '\n'
    await put(PATH, original)
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    // The command moves the locked house; the watcher reports it meanwhile.
    await put(PATH, serializeScene(updateEntity(locked(), 'house', { transform: { position: [9, 0, 0] } })))
    const send = vi.fn()
    expect(changed(send)).toBe(true)
    const { message } = await check.finish('call-1')
    expect(message).toContain(`${PATH} was put back exactly as it was: Not done: this would change "House" (locked by the user)`)
    expect(message).toContain('nothing was changed. Ask the user to unlock them, or leave them alone')
    expect(await readFile(join(dir, PATH), 'utf8')).toBe(original)
    expect(send).toHaveBeenCalledTimes(1)
    expect(changed(send)).toBe(false)
  })

  it('puts back a deleted scene that held locks, and keeps changes that leave locked things alone', async () => {
    const original = serializeScene(locked())
    await put(PATH, original)
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    await rm(join(dir, PATH))
    expect((await check.finish('call-1')).message).toContain('delete "House"')
    expect(await readFile(join(dir, PATH), 'utf8')).toBe(original)
    await check.start('call-2')
    const renamed = serializeScene(updateEntity(locked(), 'tree', { name: 'Oak' }))
    await put(PATH, renamed)
    expect((await check.finish('call-2')).message).toBeNull()
    expect(await readFile(join(dir, PATH), 'utf8')).toBe(renamed)
  })

  it("puts back only the locked things and keeps the command's other changes", async () => {
    await put(PATH, serializeScene(locked()))
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    // The command moves the locked house, renames the tree and adds a rock.
    let doc = updateEntity(locked(), 'house', { transform: { position: [9, 0, 0] } })
    doc = addEntity(updateEntity(doc, 'tree', { name: 'Oak' }), createEntity('box', { id: 'rock', name: 'Rock' }))
    await put(PATH, serializeScene(doc))
    const { message } = await check.finish('call-1')
    expect(message).toContain('change "House" (locked by the user)')
    expect(message).toContain('your other changes to this file were kept')
    const now = JSON.parse(await readFile(join(dir, PATH), 'utf8')) as { entities: { id: string; name: string }[] }
    expect(now.entities.find((e) => e.id === 'house')).toEqual(JSON.parse(JSON.stringify(locked().entities.find((e) => e.id === 'house'))))
    expect(now.entities.find((e) => e.id === 'tree')?.name).toBe('Oak')
    expect(now.entities.some((e) => e.id === 'rock')).toBe(true)
  })

  it('never puts back over what the editor saved during the command', async () => {
    await put(PATH, serializeScene(locked()))
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    // The command moves the locked house; then the user's edit is saved by the editor on top.
    await put(PATH, serializeScene(updateEntity(locked(), 'house', { transform: { position: [9, 0, 0] } })))
    const mine = serializeScene(updateEntity(locked(), 'tree', { name: 'Oak' }))
    await put(PATH, mine)
    noteEditorWrite(PATH, mine)
    expect((await check.finish('call-1')).message).toBeNull()
    expect(await readFile(join(dir, PATH), 'utf8')).toBe(mine)
  })

  it("keeps the user's save made before the command wrote, and puts back only the locked things over it", async () => {
    await put(PATH, serializeScene(locked()))
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    // The user renames the tree (saved by the editor) ...
    const mine = serializeScene(updateEntity(locked(), 'tree', { name: 'Oak' }))
    await put(PATH, mine)
    noteEditorWrite(PATH, mine)
    // ... then the command, which read the file after that save, moves the locked house.
    await put(PATH, serializeScene(updateEntity(updateEntity(locked(), 'tree', { name: 'Oak' }), 'house', { transform: { position: [9, 0, 0] } })))
    expect((await check.finish('call-1')).message).toContain('was put back exactly as it was')
    expect(await readFile(join(dir, PATH), 'utf8')).toBe(mine)
  })

  it("keeps Claude's version aside when the locked things can't be put back alone", async () => {
    const original = serializeScene(locked())
    await put(PATH, original)
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    await put(PATH, '{ "entities": [ ')
    const { message, keptAside } = await check.finish('call-1')
    expect(message).toContain('was put back exactly as it was')
    const kept = /kept in (\.foliage\/refused\/\S+\.scene\.json)/.exec(message ?? '')?.[1]
    expect(kept).toBeTruthy()
    // Said to the user too (host.ts shows it in the chat).
    expect(keptAside).toEqual([kept])
    expect(await readFile(join(dir, kept!), 'utf8')).toBe('{ "entities": [ ')
    expect(await readFile(join(dir, PATH), 'utf8')).toBe(original)
  })

  it('removes the copy a move left behind once the locked scene is back', async () => {
    const original = serializeScene(locked())
    await put(PATH, original)
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    // mv scenes/village.scene.json scenes/town.scene.json
    await rm(join(dir, PATH))
    await put('scenes/town.scene.json', original)
    const { message } = await check.finish('call-1')
    expect(message).toContain('delete "House"')
    expect(message).toContain('scenes/town.scene.json was removed')
    expect(await readFile(join(dir, PATH), 'utf8')).toBe(original)
    await expect(readFile(join(dir, 'scenes/town.scene.json'))).rejects.toThrow()
  })

  it("tells Claude and the user when a changed scene's locks could not be checked", async () => {
    await put(PATH, serializeScene(locked()))
    const check = new ShellFileCheck(dir, 10)
    await check.start('call-1')
    await put(PATH, serializeScene(updateEntity(locked(), 'house', { transform: { position: [9, 0, 0] } })))
    const result = await check.finish('call-1')
    expect(result.message).toContain('whose locks could not be checked')
    expect(result.notice).toContain("Couldn't check your locks in " + PATH)
  })

  it('holds nothing when no scene holds locks, and lets go when the turn ends', async () => {
    await put(PATH, serializeScene(createEmptyScene('Plain')))
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    expect(changed(vi.fn())).toBe(false)
    await put(PATH, serializeScene(locked()))
    await check.start('call-2')
    const send = vi.fn()
    expect(changed(send)).toBe(true)
    check.dispose()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('keeps scene contents only up to the size limit, and lists the rest as not checked', async () => {
    await put(PATH, serializeScene(locked()))
    const small = await takeSnapshot(dir, 10)
    expect(small.locked.size).toBe(0)
    expect(small.unchecked).toEqual([PATH])
    expect((await takeSnapshot(dir)).locked.has(PATH)).toBe(true)
  })
})
