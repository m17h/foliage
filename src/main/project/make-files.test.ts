import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { PROJECT_MANIFEST_FILE } from '@shared/project'

const trashed = vi.hoisted(() => [] as string[])
vi.mock('electron', async () => {
  const fs = await import('node:fs/promises')
  return { app: { getPath: () => tmpdir() }, dialog: {}, shell: { trashItem: async (path: string) => { trashed.push(path); await fs.rm(path) } } }
})
vi.mock('../context', () => ({ emit: vi.fn(), getMainWindow: () => null }))
import { editorWriteSeq, editorWritesSince } from './editor-writes'
import { makeFiles, removeFiles } from './make-files'
import { setCurrentProject } from './state'

let root: string
const at = (path: string) => join(root, ...path.split('/'))
const read = (path: string) => readFile(at(path), 'utf8')
const all = async () => (await readdir(root, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name).sort()

beforeEach(async () => {
  trashed.length = 0
  root = await mkdtemp(join(tmpdir(), 'foliage-make-'))
  await mkdir(at('art'))
  await writeFile(at(PROJECT_MANIFEST_FILE), '{}')
  await writeFile(at('art/bat.png'), 'PIXELS')
  await writeFile(at('art/taken.png'), 'MINE')
  setCurrentProject({ path: root, name: 'Test', manifest: { format: 'foliage.project', version: 1, name: 'Test', mainScene: 'main.scene.json' } })
})
afterEach(async () => {
  setCurrentProject(null)
  const absolute = resolve(root)
  if (!absolute.startsWith(resolve(tmpdir()) + sep) || !absolute.split(sep).at(-1)?.startsWith('foliage-make-')) throw new Error('Unsafe test cleanup path')
  await rm(absolute, { recursive: true, force: true })
})

describe('making several files at once', () => {
  it('copies files, writes texts and bytes, and says which folders are new', async () => {
    const since = editorWriteSeq()
    const result = await makeFiles([{ path: 'art/bat-2/parts/a.png', from: 'art/bat.png' }, { path: 'art/bat-2.json', text: '{}' }, { path: 'art/b.bin', base64: 'AAEC' }], null, { reply: 'r', action: 'a' })
    expect(result).toEqual({ ok: true, value: { files: ['art/bat-2/parts/a.png', 'art/bat-2.json', 'art/b.bin'], folders: ['art/bat-2', 'art/bat-2/parts'] } })
    expect(await read('art/bat-2/parts/a.png')).toBe('PIXELS')
    expect([...(await readFile(at('art/b.bin')))]).toEqual([0, 1, 2])
    // Claude's copies are Claude's writes ("Undo Claude's changes").
    expect(editorWritesSince(since).map((w) => [w.path, w.origin?.reply])).toEqual([['art/bat-2/parts/a.png', 'r'], ['art/bat-2.json', 'r'], ['art/b.bin', 'r']])
  })

  it('never writes over a file, and makes all of them or none', async () => {
    const before = await all()
    const result = await makeFiles([{ path: 'new/one.png', from: 'art/bat.png' }, { path: 'art/taken.png', text: 'lost' }])
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('already there') as string })
    expect(await read('art/taken.png')).toBe('MINE')
    expect(await all()).toEqual(before)
    expect(await readdir(root)).not.toContain('new')
    // A source that is gone takes the others back too.
    expect((await makeFiles([{ path: 'x.txt', text: 'x' }, { path: 'y.png', from: 'art/nope.png' }])).ok).toBe(false)
    expect(await all()).toEqual(before)
  })

  it('stays inside the project', async () => {
    for (const path of ['../out.txt', '/abs.txt', 'C:/x.txt']) expect((await makeFiles([{ path, text: 'x' }])).ok, path).toBe(false)
    expect((await makeFiles([{ path: 'a.txt', from: '../secret' }])).ok).toBe(false)
    expect((await makeFiles([{ path: 'a.txt' }])).ok).toBe(false)
  })

  it('gives a fresh copy another name, also one that reuses a name of the copy', async () => {
    await makeFiles([{ path: 'art/bat-2/wing.png', from: 'art/bat.png' }, { path: 'art/tex-2.png', from: 'art/bat.png' }, { path: 'art/bat-2.json', text: '2' }])
    const renamed = await makeFiles([{ path: 'art/Ice bat/wing.png', from: 'art/bat.png' }, { path: 'art/tex-2.png', from: 'art/bat.png' }, { path: 'art/Ice bat.json', text: '3' }], ['art/bat-2/wing.png', 'art/tex-2.png', 'art/bat-2.json'])
    expect(renamed.ok).toBe(true)
    expect((await readdir(at('art'))).sort()).toEqual(['Ice bat', 'Ice bat.json', 'bat.png', 'taken.png', 'tex-2.png'])
    expect(trashed).toEqual([])
  })

  it('puts the copy back when its new name does not work, and replaces nothing else', async () => {
    await makeFiles([{ path: 'art/bat-2.json', text: '2' }])
    expect((await makeFiles([{ path: 'art/taken.png', text: 'x' }], ['art/bat-2.json'])).ok).toBe(false)
    expect(await read('art/bat-2.json')).toBe('2')
    expect((await makeFiles([{ path: 'art/z.png', text: 'x' }], ['art/bat.png'])).ok).toBe(false)
    expect(await read('art/bat.png')).toBe('PIXELS')
  })
})

describe('taking files back', () => {
  it('moves them to the trash with the folders made for them', async () => {
    const made = await makeFiles([{ path: 'art/bat-2/a.png', from: 'art/bat.png' }, { path: 'art/bat-2/b.png', from: 'art/bat.png' }])
    if (!made.ok) throw new Error(made.error)
    expect(await removeFiles([...made.value.files, 'art/already-gone.png'], made.value.folders)).toEqual({ ok: true, value: null })
    expect(trashed).toHaveLength(2)
    expect((await readdir(at('art'))).sort()).toEqual(['bat.png', 'taken.png'])
  })

  it('keeps a folder something else was put in', async () => {
    const made = await makeFiles([{ path: 'art/bat-2/a.png', from: 'art/bat.png' }])
    if (!made.ok) throw new Error(made.error)
    await writeFile(at('art/bat-2/mine.png'), 'M')
    await removeFiles(made.value.files, made.value.folders)
    expect(await readdir(at('art/bat-2'))).toEqual(['mine.png'])
  })
})
