import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene, type SceneDoc } from '../../shared/scene'
import { addEntity, createEntity, updateEntity } from '../../shared/scene-ops'
import type { FileChangeEvent } from '../../shared/project'
import { heldBack } from '../project/file-event-hold'
import { checkSceneWrite, editedText, SceneWriteGuard, sceneTextProblems } from './scene-lock-guard'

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
afterEach(() => rm(dir, { recursive: true, force: true }))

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

  it('applies edits as the Edit tool does', () => {
    expect(editedText('a b a', [{ old_string: 'a', new_string: 'c' }])).toBeNull()
    expect(editedText('a b a', [{ old_string: 'a', new_string: 'c', replace_all: true }])).toBe('c b c')
    expect(editedText('a b', [{ old_string: 'b', new_string: 'd' }, { old_string: 'a', new_string: 'e' }])).toBe('e d')
    expect(sceneTextProblems(text, null).join()).toContain('delete "House"')
  })
})
