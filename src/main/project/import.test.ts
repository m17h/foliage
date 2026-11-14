import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { IMPORT_LIMITS, PROJECT_MANIFEST_FILE } from '@shared/project'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() }, dialog: {}, shell: {} }))
/** Files that report a fake size (no need to write gigabytes to test the limits). */
const fakeSizes = vi.hoisted(() => new Map<string, number>())
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return {
    ...actual,
    stat: (async (path: string) => {
      const info = await actual.stat(path)
      const size = fakeSizes.get(String(path))
      return size === undefined ? info : Object.assign(info, { size })
    }) as typeof actual.stat,
  }
})
vi.mock('../context', () => ({ emit: vi.fn(), getMainWindow: () => null }))
import { setCurrentProject } from './state'
import { importFiles, numberedName, safeFileName } from './import'

let workspace: string
let root: string
let outside: string
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'foliage-import-'))
  root = join(workspace, 'project')
  outside = join(workspace, 'Downloads')
  await mkdir(root)
  await mkdir(outside)
  await writeFile(join(root, PROJECT_MANIFEST_FILE), JSON.stringify({ name: 'Test' }))
  setCurrentProject({ path: root, name: 'Test', manifest: { format: 'foliage.project', version: 1, name: 'Test', mainScene: 'main.scene.json' } })
})
afterEach(async () => {
  fakeSizes.clear()
  setCurrentProject(null)
  const absolute = resolve(workspace)
  if (!absolute.startsWith(resolve(tmpdir()) + sep) || !absolute.split(sep).at(-1)?.startsWith('foliage-import-')) throw new Error('Unsafe test cleanup path')
  await rm(absolute, { recursive: true, force: true })
})

const ok = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error)
  return result.value
}

describe('file names', () => {
  it('numbers taken names before the extension', () => {
    expect(numberedName('hero.png', 2)).toBe('hero 2.png')
    expect(numberedName('hero.sprite.json', 3)).toBe('hero.sprite 3.json')
    expect(numberedName('README', 2)).toBe('README 2')
  })
  it('makes names safe on every platform', () => {
    expect(safeFileName('a:b?.png')).toBe('a_b_.png')
    expect(safeFileName('notes. ')).toBe('notes')
    expect(safeFileName('CON.png')).toBe('CON_.png')
    expect(safeFileName('')).toBe('file')
  })
})

describe('importFiles', () => {
  it('copies files byte for byte into the folder, creating it, and leaves no temporary files', async () => {
    await writeFile(join(outside, 'hero.png'), PNG)
    await writeFile(join(outside, 'notes.txt'), 'hello')
    const result = ok(await importFiles([join(outside, 'hero.png'), join(outside, 'notes.txt')], 'assets/art'))
    expect(result.folder).toBe('assets/art')
    expect(result.files.map((f) => f.ok && f.path)).toEqual(['assets/art/hero.png', 'assets/art/notes.txt'])
    expect(await readFile(join(root, 'assets/art/hero.png'))).toEqual(PNG)
    expect((await readdir(join(root, 'assets/art'))).sort()).toEqual(['hero.png', 'notes.txt'])
    // The originals stay where they were.
    expect(await readFile(join(outside, 'hero.png'))).toEqual(PNG)
  })

  it('never overwrites: a taken name becomes "name 2", then "name 3"', async () => {
    await mkdir(join(root, 'assets'))
    await writeFile(join(root, 'assets/hero.png'), 'mine')
    await writeFile(join(outside, 'hero.png'), PNG)
    const first = ok(await importFiles([join(outside, 'hero.png')], 'assets'))
    const second = ok(await importFiles([join(outside, 'hero.png')], 'assets'))
    expect(first.files[0]).toMatchObject({ ok: true, path: 'assets/hero 2.png' })
    expect(second.files[0]).toMatchObject({ ok: true, path: 'assets/hero 3.png' })
    expect(await readFile(join(root, 'assets/hero.png'), 'utf8')).toBe('mine')
  })

  it('does not copy files that are already in the project', async () => {
    await mkdir(join(root, 'assets'))
    await writeFile(join(root, 'assets/tile.png'), PNG)
    const result = ok(await importFiles([join(root, 'assets/tile.png')], 'assets'))
    expect(result.files[0]).toEqual({ source: join(root, 'assets/tile.png'), name: 'tile.png', ok: true, path: 'assets/tile.png', alreadyInProject: true })
    expect(await readdir(join(root, 'assets'))).toEqual(['tile.png'])
  })

  it('keeps imports inside the project', async () => {
    await writeFile(join(outside, 'a.png'), PNG)
    for (const folder of ['../escape', '/abs', 'C:\\Windows', 'assets/../../escape', 'a:b']) {
      expect((await importFiles([join(outside, 'a.png')], folder)).ok, folder).toBe(false)
    }
    // Through a junction that points out of the project.
    await symlink(outside, join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
    expect((await importFiles([join(outside, 'a.png')], 'link')).ok).toBe(false)
    expect(await readdir(outside)).toEqual(['a.png'])
    expect(await readdir(workspace)).toEqual(['Downloads', 'project'])
  })

  it('reports folders, missing files and relative paths per file, and still imports the rest', async () => {
    await writeFile(join(outside, 'good.png'), PNG)
    await mkdir(join(outside, 'Sprites'))
    const result = ok(await importFiles([join(outside, 'good.png'), join(outside, 'Sprites'), join(outside, 'gone.png'), 'relative.png'], 'assets'))
    expect(result.files.map((f) => f.ok)).toEqual([true, false, false, false])
    const errors = result.files.flatMap((f) => (f.ok ? [] : [f.error]))
    expect(errors[0]).toMatch(/Folders can’t be imported/)
    expect(errors[1]).toMatch(/no longer exists/)
    expect(await readdir(join(root, 'assets'))).toEqual(['good.png'])
  })

  it('refuses too many or too large files with a plain message', async () => {
    await writeFile(join(outside, 'a.png'), PNG)
    const many = Array.from({ length: IMPORT_LIMITS.maxFiles + 1 }, (_, i) => join(outside, `f${i}.png`))
    const tooMany = await importFiles(many, 'assets')
    expect(tooMany.ok).toBe(false)
    expect(!tooMany.ok && tooMany.error).toMatch(/up to 200 can be imported at once/)
    // One file too large: reported, the others still import.
    await writeFile(join(outside, 'huge.png'), PNG)
    fakeSizes.set(join(outside, 'huge.png'), IMPORT_LIMITS.maxFileBytes + 1)
    const huge = ok(await importFiles([join(outside, 'huge.png'), join(outside, 'a.png')], 'assets'))
    expect(huge.files.map((f) => f.ok)).toEqual([false, true])
    expect(!huge.files[0]!.ok && huge.files[0]!.error).toBe('Too large (201 MB). Files up to 200 MB can be imported.')
    // Together too large: nothing is copied.
    for (const name of ['b.png', 'c.png', 'd.png', 'e.png', 'f.png', 'g.png']) {
      await writeFile(join(outside, name), PNG)
      fakeSizes.set(join(outside, name), IMPORT_LIMITS.maxFileBytes)
    }
    const total = await importFiles(['b.png', 'c.png', 'd.png', 'e.png', 'f.png', 'g.png'].map((n) => join(outside, n)), 'more')
    expect(!total.ok && total.error).toMatch(/Together these files are 1200 MB/)
    expect(await readdir(root)).not.toContain('more')
    // Duplicates in one request count once.
    expect(ok(await importFiles([join(outside, 'a.png'), join(outside, 'a.png')], 'assets')).files).toHaveLength(1)
  })

  it('refuses requests without a project or with malformed arguments', async () => {
    expect((await importFiles('x' as never, 'assets')).ok).toBe(false)
    expect((await importFiles([], 'assets')).ok).toBe(false)
    setCurrentProject(null)
    expect((await importFiles([join(outside, 'a.png')], 'assets')).ok).toBe(false)
  })
})
