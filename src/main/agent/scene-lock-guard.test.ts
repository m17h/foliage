import { mkdtemp, mkdir, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene, type SceneDoc } from '../../shared/scene'
import { addEntity, createEntity, updateEntity } from '../../shared/scene-ops'
import type { FileChangeEvent } from '../../shared/project'
import { heldBack } from '../project/file-event-hold'
import { noteEditorWrite, resetEditorWrites } from '../project/editor-writes'
import { checkSceneWrite, editedText, keepLocked, LockCheckError, pruneRefused, REFUSED_DIR, SceneWriteGuard, sceneTextProblems } from './scene-lock-guard'
import { scanProject } from './checkpoints'
import { collectProjectFiles } from '../export/collect'

function scene(lockHouse = true): SceneDoc {
  let doc = createEmptyScene('Village')
  doc = addEntity(doc, createEntity('box', { id: 'house', name: 'House' }))
  doc = addEntity(doc, createEntity('box', { id: 'tree', name: 'Tree' }))
  return lockHouse ? updateEntity(doc, 'house', { components: { locked: true } as never }) : doc
}

let dir = ''
let text = ''
const file = () => join(dir, 'scenes', 'village.scene.json')
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'foliage-scene-locks-'))
  await mkdir(join(dir, 'scenes'), { recursive: true })
  text = serializeScene(scene())
  await writeFile(file(), text)
})
afterEach(async () => {
  resetEditorWrites()
  await rm(dir, { recursive: true, force: true })
})

describe('scene files Claude writes directly respect locks', () => {
  it('denies a Write that would change or delete a locked object, in the editor tools\' words, before anything is written', async () => {
    const moved = serializeScene(updateEntity(scene(), 'house', { transform: { position: [5, 0, 0] } }))
    const checked = await checkSceneWrite('Write', { file_path: file(), content: moved }, dir)
    expect(checked.refusal).toBe('scenes/village.scene.json: Not done: this would change "House" (locked by the user). The user locked these, so nothing was changed. Ask the user to unlock them, or leave them alone and work around them.')
    const gone = { ...scene(), entities: scene().entities.filter((e) => e.id !== 'house') }
    expect((await checkSceneWrite('Write', { file_path: 'scenes/village.scene.json', content: serializeScene(gone) }, dir)).refusal).toContain('delete "House"')
    expect(await readFile(file(), 'utf8')).toBe(text)
  })

  it('works out Edit and MultiEdit results and refuses only changes to locked things', async () => {
    expect((await checkSceneWrite('Edit', { file_path: file(), old_string: '"name": "House"', new_string: '"name": "Barn"' }, dir)).refusal).toContain('change "House"')
    expect((await checkSceneWrite('Edit', { file_path: file(), old_string: '"name": "Tree"', new_string: '"name": "Oak"' }, dir)).refusal).toBeNull()
    expect((await checkSceneWrite('MultiEdit', { file_path: file(), edits: [
      { old_string: '"name": "Tree"', new_string: '"name": "Oak"' },
      { old_string: '"locked": true', new_string: '"locked": false' },
    ] }, dir)).refusal).toContain('change "House"')
    // Breaking the file would lose the locked things too.
    expect((await checkSceneWrite('Write', { file_path: file(), content: '{ "entities": [' }, dir)).refusal).toContain('unreadable')
  })

  it('leaves scenes without locks, other files and other tools alone', async () => {
    await writeFile(file(), serializeScene(scene(false)))
    expect((await checkSceneWrite('Write', { file_path: file(), content: '{}' }, dir)).refusal).toBeNull()
    await writeFile(join(dir, 'notes.md'), 'x')
    expect((await checkSceneWrite('Write', { file_path: join(dir, 'notes.md'), content: 'y' }, dir)).refusal).toBeNull()
    expect((await checkSceneWrite('Read', { file_path: file() }, dir)).refusal).toBeNull()
    expect((await checkSceneWrite('Write', { file_path: join(dir, 'new.scene.json'), content: '{}' }, dir)).refusal).toBeNull()
  })

  it('puts back a change it could not work out beforehand, exactly, and the editor never hears of it', async () => {
    const delivered: FileChangeEvent[] = []
    const send = (event: FileChangeEvent) => delivered.push(event)
    const guard = new SceneWriteGuard(dir)
    // An edit whose text is not in the file as given (the tool may still match it its own way).
    expect(await guard.before('t1', 'Edit', { file_path: file(), old_string: 'not there', new_string: 'x' })).toBeNull()
    await writeFile(file(), serializeScene(updateEntity(scene(), 'house', { name: 'Barn' })))
    expect(heldBack({ path: 'scenes/village.scene.json', kind: 'changed', isDirectory: false }, send)).toBe(true)
    const message = await guard.after('t1')
    expect(message).toMatch(/^scenes\/village\.scene\.json was put back exactly as it was: Not done: this would change "House"/)
    expect(await readFile(file(), 'utf8')).toBe(text)
    // Released once checked: the editor reads the file, which is as it was.
    expect(delivered).toHaveLength(1)
    expect(heldBack({ path: 'scenes/village.scene.json', kind: 'changed', isDirectory: false }, send)).toBe(false)
  })

  it('keeps an allowed change and lets go of held events when the turn ends', async () => {
    const guard = new SceneWriteGuard(dir)
    await guard.before('t1', 'Edit', { file_path: file(), old_string: 'not there', new_string: 'x' })
    const allowed = serializeScene(updateEntity(scene(), 'tree', { name: 'Oak' }))
    await writeFile(file(), allowed)
    expect(await guard.after('t1')).toBeNull()
    expect(await readFile(file(), 'utf8')).toBe(allowed)
    await guard.before('t2', 'Edit', { file_path: file(), old_string: 'not there', new_string: 'x' })
    const send = vi.fn()
    expect(heldBack({ path: 'scenes/village.scene.json', kind: 'changed', isDirectory: false }, send)).toBe(true)
    guard.dispose()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('puts back only the locked things when an unchecked write also changed others', async () => {
    const guard = new SceneWriteGuard(dir)
    expect(await guard.before('t1', 'Edit', { file_path: file(), old_string: 'not there', new_string: 'x' })).toBeNull()
    await writeFile(file(), serializeScene(updateEntity(updateEntity(scene(), 'house', { name: 'Barn' }), 'tree', { name: 'Oak' })))
    expect(await guard.after('t1')).toContain('your other changes to this file were kept')
    const now = JSON.parse(await readFile(file(), 'utf8')) as SceneDoc
    expect(now.entities.find((e) => e.id === 'house')?.name).toBe('House')
    expect(now.entities.find((e) => e.id === 'tree')?.name).toBe('Oak')
  })

  it('never puts back over a save the editor made after the write', async () => {
    const guard = new SceneWriteGuard(dir)
    await guard.before('t1', 'Edit', { file_path: file(), old_string: 'not there', new_string: 'x' })
    await writeFile(file(), serializeScene(updateEntity(scene(), 'house', { name: 'Barn' })))
    // The user's edit, saved by the editor right after (it knows nothing of Claude's write).
    const mine = serializeScene(updateEntity(scene(), 'tree', { name: 'Oak' }))
    await writeFile(file(), mine)
    noteEditorWrite('scenes/village.scene.json', mine)
    expect(await guard.after('t1')).toBeNull()
    expect(await readFile(file(), 'utf8')).toBe(mine)
  })

  it('refuses a scene write whose locks cannot be checked instead of letting it through', async () => {
    const guard = new SceneWriteGuard(dir)
    // A folder where the scene should be: reading it fails (not "missing").
    await mkdir(join(dir, 'scenes', 'odd.scene.json'))
    await expect(guard.before('t1', 'Write', { file_path: join(dir, 'scenes', 'odd.scene.json'), content: '{}' })).rejects.toBeInstanceOf(LockCheckError)
    // Other files are not scenes: never refused for this.
    expect(await guard.before('t2', 'Write', { file_path: join(dir, 'notes.md'), content: 'x' })).toBeNull()
  })

  it('keeps locked objects and layers, and moves objects out of locked ones', () => {
    const base = scene()
    let changed = updateEntity(base, 'house', { name: 'Barn' })
    changed = addEntity(changed, createEntity('box', { id: 'shed', name: 'Shed', parent: 'house' }))
    changed = { ...changed, entities: changed.entities.filter((e) => e.id !== 'tree') }
    const merged = keepLocked(base, changed)!
    expect(merged.entities.find((e) => e.id === 'house')).toEqual(base.entities.find((e) => e.id === 'house'))
    expect(merged.entities.find((e) => e.id === 'shed')?.parent).toBeNull()
    // Unlocked things keep the change (the tree stays deleted).
    expect(merged.entities.some((e) => e.id === 'tree')).toBe(false)
    expect(sceneTextProblems(serializeScene(base), serializeScene(merged))).toEqual([])
    // A deleted locked object comes back in its place.
    const deleted = keepLocked(base, { ...base, entities: base.entities.filter((e) => e.id !== 'house') })!
    expect(deleted.entities.map((e) => e.id)).toEqual(base.entities.map((e) => e.id))
  })

  it('applies edits as the Edit tool does', () => {
    expect(editedText('a b a', [{ old_string: 'a', new_string: 'c' }])).toBeNull()
    expect(editedText('a b a', [{ old_string: 'a', new_string: 'c', replace_all: true }])).toBe('c b c')
    expect(editedText('a b', [{ old_string: 'b', new_string: 'd' }, { old_string: 'a', new_string: 'e' }])).toBe('e d')
    expect(sceneTextProblems(text, null).join()).toContain('delete "House"')
  })
})

describe('refused versions of scenes (.foliage/refused)', () => {
  const DAY = 24 * 60 * 60 * 1000
  const refused = () => join(dir, ...REFUSED_DIR.split('/'))
  it('keeps the newest 10 and anything under a week old, and deletes the rest', async () => {
    await mkdir(refused(), { recursive: true })
    const now = Date.now()
    // 14 old copies (8 to 21 days) and 3 recent ones.
    for (let i = 0; i < 14; i++) {
      const file = join(refused(), `old-${String(i).padStart(2, '0')}.scene.json`)
      await writeFile(file, '{}')
      const at = new Date(now - (8 + i) * DAY)
      await utimes(file, at, at)
    }
    for (let i = 0; i < 3; i++) await writeFile(join(refused(), `new-${i}.scene.json`), '{}')
    const removed = await pruneRefused(dir, undefined, now)
    const left = (await readdir(refused())).sort()
    // The 3 recent, plus the 7 newest old ones make the newest 10; the 7 oldest go.
    expect(left).toEqual([...['00', '01', '02', '03', '04', '05', '06'].map((n) => `old-${n}.scene.json`), 'new-0.scene.json', 'new-1.scene.json', 'new-2.scene.json'].sort())
    expect(removed).toHaveLength(7)
    // Many recent ones are all kept.
    for (let i = 0; i < 12; i++) await writeFile(join(refused(), `recent-${i}.scene.json`), '{}')
    await pruneRefused(dir, undefined, now)
    expect((await readdir(refused())).filter((n) => n.startsWith('recent-'))).toHaveLength(12)
  })

  it('tells the user where a refused version was kept, and keeps it out of exports and restore points', async () => {
    const kept: string[] = []
    const guard = new SceneWriteGuard(dir, (path) => kept.push(path))
    await guard.before('t1', 'Edit', { file_path: file(), old_string: 'not there', new_string: 'x' })
    await writeFile(file(), '{ broken')
    expect(await guard.after('t1')).toContain('Your version is kept in')
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatch(/^\.foliage\/refused\/.+village\.scene\.json$/)
    expect(await readFile(join(dir, kept[0]!), 'utf8')).toBe('{ broken')
    expect([...(await scanProject(dir)).files.keys()].some((p) => p.startsWith('.foliage/'))).toBe(false)
    expect((await collectProjectFiles(dir)).files.some((f) => f.path.startsWith('.foliage/'))).toBe(false)
  })
})
