import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptyScene, serializeScene } from '../../shared/scene'
import { addEntity, createEntity, updateEntity } from '../../shared/scene-ops'
import type { FileChangeEvent } from '../../shared/project'
import { heldBack } from '../project/file-event-hold'
import { SHELL_START_TOOLS, SHELL_TOOLS, ShellFileCheck, listCheckable, takeSnapshot } from './shell-file-check'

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
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('the file check after a shell command', () => {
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
    const problem = await check.finish('call-1')
    expect(problem).toContain('scenes/level.scene.json')
    expect(problem).toContain('Invalid JSON')
    expect(problem).toContain('sliders.json')
    // A file that was already wrong before the command is not this command's doing.
    expect(problem).not.toContain('old-broken')
  })

  it('stays quiet when a command changed nothing the editor reads', async () => {
    const check = new ShellFileCheck(dir)
    await check.start('call-1')
    await put('notes.md', 'changed')
    await put('assets/ok.material.json', JSON.stringify({ base: 'brick', roughness: 0.5 }))
    expect(await check.finish('call-1')).toBeNull()
  })

  it('checks what a background command changed when its output is read', async () => {
    const check = new ShellFileCheck(dir)
    await check.start('bash-1')
    expect(await check.finish('bash-1')).toBeNull()
    // The background job writes later; BashOutput has no list of its own.
    await put('assets/wall.material.json', JSON.stringify({ base: 'bricks' }))
    expect(await check.finish('output-1')).toContain('assets/wall.material.json is not a valid material')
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
    const message = await check.finish('call-1')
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
    expect(await check.finish('call-1')).toContain('delete "House"')
    expect(await readFile(join(dir, PATH), 'utf8')).toBe(original)
    await check.start('call-2')
    const renamed = serializeScene(updateEntity(locked(), 'tree', { name: 'Oak' }))
    await put(PATH, renamed)
    expect(await check.finish('call-2')).toBeNull()
    expect(await readFile(join(dir, PATH), 'utf8')).toBe(renamed)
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

  it('keeps scene contents only up to the size limit, and says so in the log', async () => {
    await put(PATH, serializeScene(locked()))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect((await takeSnapshot(dir, 10)).locked.size).toBe(0)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('not protected'))
    expect((await takeSnapshot(dir)).locked.has(PATH)).toBe(true)
    warn.mockRestore()
  })
})
