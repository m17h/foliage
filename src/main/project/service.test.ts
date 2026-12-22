import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { writeFileSync, type Stats } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import type { FSWatcher } from 'chokidar'
import { createEmptyScene, serializeScene } from '@shared/scene'
import { PROJECT_MANIFEST_FILE, PROJECT_TEMPLATES } from '@shared/project'
import { ENGINE_GUIDE_FILE } from '@shared/agent-guide'
import { engineGuideFileText } from '../agent/guide-file'
import { LEGACY, legacyFormat } from '@shared/naming'

const mocks = vi.hoisted(() => ({ userData: '', documents: '', emit: vi.fn() }))
vi.mock('electron', () => ({
  app: { getPath: (name: string) => (name === 'documents' ? mocks.documents : mocks.userData) },
  dialog: {},
  shell: { openPath: vi.fn(), showItemInFolder: vi.fn() },
}))
vi.mock('../context', () => ({ emit: mocks.emit, getMainWindow: () => null }))
vi.mock('chokidar', async (original) => {
  const actual = await original<typeof import('chokidar')>()
  return { ...actual, watch: vi.fn(actual.watch) }
})
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  return { ...actual, rename: vi.fn(actual.rename) }
})
import { watch } from 'chokidar'
import { rename } from 'node:fs/promises'
import { setCurrentProject } from './state'
import { closeProject, copyDemo, createProject, findDemoCopy, getDemosDir, listFiles, listRecent, MAX_TREE_ENTRIES, materializeProject, openProject, readScene, removeRecent, resolveExistingInProject, resolveInProject, writeProjectFile } from './service'

let workspace: string
let root: string
const sceneText = serializeScene(createEmptyScene('original'))
async function project(path: string, name = 'Test') {
  await mkdir(path, { recursive: true })
  await writeFile(join(path, PROJECT_MANIFEST_FILE), JSON.stringify({ name }))
  await writeFile(join(path, 'main.scene.json'), sceneText)
}
function useRoot(path = root) {
  setCurrentProject({ path, name: 'Test', manifest: { format: 'foliage.project', version: 1, name: 'Test', mainScene: 'main.scene.json' } })
}
beforeEach(async () => {
  vi.clearAllMocks()
  workspace = await mkdtemp(join(tmpdir(), 'foliage-hardening-'))
  root = join(workspace, 'project')
  mocks.userData = join(workspace, 'userData')
  mocks.documents = join(workspace, 'Documents')
  await project(root)
  useRoot()
})
afterEach(async () => {
  vi.mocked(rename).mockReset()
  vi.mocked(rename).mockImplementation((await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')).rename)
  await closeProject()
  // Only remove the uniquely allocated test workspace, never a computed project path.
  const absolute = resolve(workspace)
  if (!absolute.startsWith(resolve(tmpdir()) + sep) || !absolute.split(sep).at(-1)?.startsWith('foliage-hardening-')) throw new Error('Unsafe test cleanup path')
  await rm(absolute, { recursive: true, force: true })
})

describe('project path confinement', () => {
  it.each(['../outside.scene.json', '../project-other/file', '/absolute', 'C:\\Windows\\file', 'C:file', '\\\\server\\share\\file', '\\\\?\\C:\\file', 'main.scene.json:stream', '\0'])('rejects reads and writes to %s', async (path) => {
    expect(await resolveExistingInProject(path)).toBeNull()
    expect((await readScene(path)).ok).toBe(false)
    expect((await writeProjectFile(path, 'no')).ok).toBe(false)
  })
  it('abandons pending Play reads when the project closes and never resolves missing files', async () => {
    const pending = resolveExistingInProject('main.scene.json')
    setCurrentProject(null)
    expect(await pending).toBeNull()
    useRoot()
    expect(await resolveExistingInProject('missing.png')).toBeNull()
    expect(await resolveExistingInProject('main.scene.json')).toBe(await realpath(join(root, 'main.scene.json')))
  })
  it('allows nested relative paths and Windows case-insensitive project roots', async () => {
    if (process.platform === 'win32') useRoot(root.toUpperCase())
    expect((await readScene('main.scene.json')).ok).toBe(true)
    expect((await writeProjectFile('scenes/new.scene.json', sceneText)).ok).toBe(true)
    expect(await readFile(join(root, 'scenes/new.scene.json'), 'utf8')).toBe(sceneText)
  })
  it('rejects escapes through junctions, including missing write destinations', async () => {
    const outside = join(workspace, 'outside')
    await project(outside)
    await symlink(outside, join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
    expect((await readScene('link/main.scene.json')).ok).toBe(false)
    expect(await resolveExistingInProject('link/main.scene.json')).toBeNull()
    expect((await writeProjectFile('link/new/deeper.scene.json', sceneText)).ok).toBe(false)
    expect(await readdir(outside)).toEqual(expect.not.arrayContaining(['new']))
    expect((await listFiles()).some((node) => node.name === 'link')).toBe(false)
  })
  it('rejects an intermediate junction outside the project even when the last link points back inside', async () => {
    const outside = join(workspace, 'outside')
    const kind = process.platform === 'win32' ? 'junction' : 'dir'
    await mkdir(outside)
    const nested = join(root, 'nested')
    await project(nested)
    await symlink(nested, join(outside, 'back'), kind)
    await symlink(outside, join(root, 'link'), kind)
    expect((await readScene('link/back/main.scene.json')).ok).toBe(false)
    expect(await resolveExistingInProject('link/back/main.scene.json')).toBeNull()
    expect((await writeProjectFile('link/back/new.scene.json', sceneText)).ok).toBe(false)
  })
  it('rechecks a directory replaced by a junction between reads', async () => {
    const scenes = join(root, 'scenes')
    const outside = join(workspace, 'outside')
    await project(scenes)
    expect(await resolveExistingInProject('scenes/main.scene.json')).toBe(await realpath(join(scenes, 'main.scene.json')))
    expect((await readScene('scenes/main.scene.json')).ok).toBe(true)
    await rename(scenes, outside)
    await symlink(outside, scenes, process.platform === 'win32' ? 'junction' : 'dir')
    expect((await readScene('scenes/main.scene.json')).ok).toBe(false)
    expect(await resolveExistingInProject('scenes/main.scene.json')).toBeNull()
    expect((await writeProjectFile('scenes/subdir/test.txt', 'new')).ok).toBe(false)
  })
  it('keeps a broken junction distinct from a new directory', async () => {
    const nested = join(root, 'nested')
    await mkdir(nested)
    await symlink(nested, join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
    await rename(nested, join(root, 'moved'))
    expect(resolveInProject('link/new.txt')).toBeNull()
    expect(await resolveExistingInProject('link/new.txt')).toBeNull()
    expect(resolveInProject('new-folder/new.txt')).toBe(join(root, 'new-folder/new.txt'))
  })
  it.runIf(process.platform === 'win32')('still rejects Windows devices and trailing spaces or dots in missing destinations', async () => {
    for (const file of ['scenes/NUL.txt', 'CON/next.txt', 'dir./next.txt', 'scenes/next.txt ']) {
      expect(resolveInProject(file)).toBeNull()
      expect(await resolveExistingInProject(file)).toBeNull()
    }
  })
  it('permits links whose resolved targets stay inside the project', async () => {
    await mkdir(join(root, 'scenes'))
    await writeFile(join(root, 'scenes/main.scene.json'), sceneText)
    await symlink(join(root, 'scenes'), join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
    expect((await readScene('link/main.scene.json')).ok).toBe(true)
    expect(await resolveExistingInProject('link/main.scene.json')).toBe(await realpath(join(root, 'scenes/main.scene.json')))
  })
  it('rejects malformed runtime inputs instead of reaching filesystem APIs', async () => {
    expect((await readScene(null as unknown as string)).ok).toBe(false)
    expect((await writeProjectFile('file', 1 as unknown as string)).ok).toBe(false)
    expect((await createProject(null as never)).ok).toBe(false)
  })
})

describe('atomic writes', () => {
  const file = 'tests/market.playcheck.json'
  const before = '{"name":"Early"}'
  const other = '{"name":"Later"}'
  const save = (text: string) => writeProjectFile(file, text, null, { projectPath: root, text: before })

  it('compares the exact file after staging and leaves a concurrent same-size hand edit intact', async () => {
    await writeProjectFile(file, before)
    const pending = save('replacement')
    writeFileSync(join(root, file), other)
    expect(await pending).toMatchObject({ ok: false, conflict: true })
    expect(await readFile(join(root, file), 'utf8')).toBe(other)
    expect(await readdir(join(root, 'tests'))).toEqual(['market.playcheck.json'])
  })

  it('allows only one of two competing saves based on the same version', async () => {
    await writeProjectFile(file, before)
    const [first, second] = await Promise.all([save(other), save('replacement')])
    expect(first.ok).toBe(true)
    expect(second).toMatchObject({ ok: false, conflict: true })
    expect(await readFile(join(root, file), 'utf8')).toBe(other)
    expect((await writeProjectFile(file, 'fresh', null, { projectPath: root, text: other })).ok).toBe(true)
  })

  it('also waits for earlier unguarded editor writes to this path', async () => {
    await writeProjectFile(file, before)
    const [first, second] = await Promise.all([writeProjectFile('./' + file, other), save('replacement')])
    expect(first.ok).toBe(true)
    expect(second).toMatchObject({ ok: false, conflict: true })
    expect(await readFile(join(root, file), 'utf8')).toBe(other)
  })

  it('refuses a missing file, a stale project and invalid guards', async () => {
    expect(await save('replacement')).toMatchObject({ ok: false, conflict: true })
    expect(await readdir(root)).not.toContain('tests')
    await writeProjectFile(file, before)
    expect((await writeProjectFile(file, other, null, { projectPath: workspace, text: before })).ok).toBe(false)
    expect((await writeProjectFile(file, other, null, null as never)).ok).toBe(false)
    expect(await readFile(join(root, file), 'utf8')).toBe(before)
  })

  it.runIf(process.platform === 'win32')('rechecks the file before retrying a locked rename', async () => {
    await writeProjectFile(file, before)
    vi.mocked(rename).mockImplementationOnce(async () => {
      await writeFile(join(root, file), other)
      throw Object.assign(new Error('locked'), { code: 'EBUSY' })
    })
    expect(await save('replacement')).toMatchObject({ ok: false, conflict: true })
    expect(await readFile(join(root, file), 'utf8')).toBe(other)
    expect(await readdir(join(root, 'tests'))).toEqual(['market.playcheck.json'])
  })

  it('writes exact text and leaves no temporary files', async () => {
    expect((await writeProjectFile('main.scene.json', '{"name":"new"}')).ok).toBe(true)
    expect(await readFile(join(root, 'main.scene.json'), 'utf8')).toBe('{"name":"new"}')
    expect((await readdir(root)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })
  it('preserves the original when rename fails instead of truncating via fallback', async () => {
    vi.mocked(rename).mockRejectedValue(Object.assign(new Error('locked'), { code: 'EPERM' }))
    const result = await writeProjectFile('main.scene.json', 'replacement')
    expect(result.ok).toBe(false)
    expect(await readFile(join(root, 'main.scene.json'), 'utf8')).toBe(sceneText)
    expect((await readdir(root)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })
  it('does not write into a new project if the project changes while preparing a write', async () => {
    const pending = writeProjectFile('nested/main.scene.json', sceneText)
    setCurrentProject(null)
    expect((await pending).ok).toBe(false)
    expect(await readdir(root)).not.toContain('main.scene.json.123.tmp')
  })
})

describe('create validation and recents', () => {
  it.each(['CON', 'nul.txt', 'COM1', 'LPT9.game', 'COM\u00b9', 'name.', 'name ', '..', '.', 'a/b', 'x'.repeat(256)])('rejects unsafe project name %s', async (name) => {
    expect((await createProject({ name, parentDir: workspace, template: '3d' })).ok).toBe(false)
  })
  it('rejects overly long paths and invalid templates', async () => {
    expect((await createProject({ name: 'x'.repeat(240), parentDir: workspace, template: '3d' })).ok).toBe(false)
    expect((await createProject({ name: 'valid', parentDir: workspace, template: 'other' as never })).ok).toBe(false)
  })
  it('creates a valid project and persists bounded recents', async () => {
    const result = await createProject({ name: 'Created', parentDir: workspace, template: '3d' })
    expect(result.ok).toBe(true)
    expect((await listRecent()).map((r) => r.name)).toEqual(['Created'])
    expect((await readScene('scenes/main.scene.json')).ok).toBe(true)
    await removeRecent(join(workspace, 'Created'))
    expect(await listRecent()).toEqual([])
  })
  it.each(PROJECT_TEMPLATES)('creates a bare project from the %s template', async (template) => {
    const result = await createProject({ name: `From ${template}`, parentDir: workspace, template })
    expect(result.ok).toBe(true)
    expect((await readScene('scenes/main.scene.json')).ok).toBe(true)
    const folder = join(workspace, `From ${template}`)
    // Bare: empty behaviors/ and assets/ folders, no plan board.
    expect(await readdir(join(folder, 'behaviors'))).toEqual(['.gitkeep'])
    expect(await readdir(join(folder, 'assets'))).toEqual(['.gitkeep'])
    expect(await readdir(folder)).not.toContain('boards')
  })
  it('copies the 2D demo, including binary assets', async () => {
    const result = await copyDemo('lantern-hollow', { name: 'Lantern', parentDir: workspace })
    expect(result.ok).toBe(true)
    const assets = join(workspace, 'Lantern', 'assets')
    const images = (await readdir(assets, { recursive: true })).filter((file) => file.endsWith('.png'))
    expect(images.length).toBeGreaterThan(0)
    for (const image of images) {
      // Written as bytes, not text: every image keeps the PNG signature.
      const bytes = await readFile(join(assets, image))
      expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    }
  })
  it('keeps the engine reference current on open without touching AGENTS.md', async () => {
    const guide = join(root, ENGINE_GUIDE_FILE)
    await writeFile(join(root, 'AGENTS.md'), 'my own notes')
    await openProject(root)
    expect(await readFile(guide, 'utf8')).toBe(engineGuideFileText())
    // Stale (an older engine wrote it): rewritten atomically, no temp files left.
    await writeFile(guide, 'old reference')
    await openProject(root)
    expect(await readFile(guide, 'utf8')).toBe(engineGuideFileText())
    expect((await readdir(join(root, '.foliage'))).filter((f) => f.endsWith('.tmp'))).toEqual([])
    // Current: left alone.
    const before = (await stat(guide)).mtimeMs
    vi.mocked(rename).mockClear()
    await openProject(root)
    expect((await stat(guide)).mtimeMs).toBe(before)
    expect(vi.mocked(rename).mock.calls.filter(([, to]) => String(to) === guide)).toEqual([])
    expect(await readFile(join(root, 'AGENTS.md'), 'utf8')).toBe('my own notes')
    // Not shown in the Assets panel.
    expect((await listFiles()).map((n) => n.name)).not.toContain('.foliage')
  })
  it('opens a project made before the rename to Foliage, migrates it, and opens it again afterwards', async () => {
    const old = join(workspace, 'old')
    await mkdir(join(old, LEGACY.projectDataDir), { recursive: true })
    await writeFile(join(old, LEGACY.manifestFile), JSON.stringify({ format: legacyFormat('foliage.project'), version: 1, name: 'Old Game', mainScene: 'main.scene.json', notes: 'kept' }))
    await writeFile(join(old, LEGACY.projectDataDir, 'blender.json'), '{"version":1,"scripts":{}}')
    await writeFile(join(old, 'main.scene.json'), sceneText.replace('"foliage.scene"', `"${legacyFormat('foliage.scene')}"`))
    expect((await listRecent()).length).toBe(0)
    const opened = await openProject(old)
    expect(opened.ok && opened.value).toMatchObject({ name: 'Old Game', manifest: { format: 'foliage.project', mainScene: 'main.scene.json' } })
    expect(JSON.parse(await readFile(join(old, PROJECT_MANIFEST_FILE), 'utf8'))).toMatchObject({ format: 'foliage.project', name: 'Old Game', notes: 'kept' })
    expect((await readdir(old)).sort()).toEqual(['.foliage', 'foliage.project.json', 'main.scene.json'])
    expect((await readdir(join(old, '.foliage'))).sort()).toEqual(['ENGINE_GUIDE.md', 'blender.json'])
    // The scene keeps its old format id until it is next saved, and reads as the new one.
    const scene = await readScene('main.scene.json')
    expect(scene.ok && scene.doc.format).toBe('foliage.scene')
    expect(scene.text).toContain(legacyFormat('foliage.scene'))
    await closeProject()
    const again = await openProject(old)
    expect(again.ok && again.value.name).toBe('Old Game')
    expect((await listRecent()).map((r) => ({ name: r.name, exists: r.exists }))).toEqual([{ name: 'Old Game', exists: true }])
  })
  it('lists recent projects still on the old names as existing', async () => {
    const old = join(workspace, 'old')
    await mkdir(old, { recursive: true })
    await writeFile(join(old, LEGACY.manifestFile), JSON.stringify({ name: 'Old Game' }))
    await mkdir(mocks.userData, { recursive: true })
    await writeFile(join(mocks.userData, 'recent-projects.json'), JSON.stringify([{ path: old, name: 'Old Game', lastOpened: 1 }, { path: join(workspace, 'gone'), name: 'Gone', lastOpened: 0 }]))
    expect((await listRecent()).map((r) => r.exists)).toEqual([true, false])
  })
  it('survives corrupt recents and serializes concurrent open/removal updates', async () => {
    await mkdir(mocks.userData)
    await writeFile(join(mocks.userData, 'recent-projects.json'), '{')
    expect(await listRecent()).toEqual([])
    const other = join(workspace, 'other')
    await project(other, 'Other')
    await Promise.all([openProject(root), openProject(other)])
    const records = await listRecent()
    expect(records.map((r) => r.name).sort()).toEqual(['Other', 'Test'])
    await Promise.all(records.map((r) => removeRecent(r.path)))
    expect(await listRecent()).toEqual([])
    expect(JSON.parse(await readFile(join(mocks.userData, 'recent-projects.json'), 'utf8'))).toEqual([])
  })
})

describe('demo copies', () => {
  it('copies a demo into the Demos folder, never into an existing folder, and remembers the latest copy', async () => {
    expect(await findDemoCopy('ring-runner')).toBeNull()
    const first = await copyDemo('ring-runner')
    expect(first.ok && first.value.path).toBe(join(mocks.documents, 'Foliage Projects', 'Demos', 'Ring Runner'))
    expect(first.ok && first.value.name).toBe('Ring Runner')
    expect(await findDemoCopy('ring-runner')).toEqual({ path: join(getDemosDir(), 'Ring Runner'), name: 'Ring Runner' })
    expect(await findDemoCopy('lantern-hollow')).toBeNull()
    // The user's edits stay: a fresh copy goes next to it.
    await writeFile(join(getDemosDir(), 'Ring Runner', 'notes.txt'), 'mine')
    await mkdir(join(getDemosDir(), 'Ring Runner 2'))
    await writeFile(join(getDemosDir(), 'Ring Runner 2', 'other.txt'), 'not a project')
    const second = await copyDemo('ring-runner')
    expect(second.ok && second.value.name).toBe('Ring Runner 3')
    expect(await readFile(join(getDemosDir(), 'Ring Runner', 'notes.txt'), 'utf8')).toBe('mine')
    expect(await readdir(join(getDemosDir(), 'Ring Runner 2'))).toEqual(['other.txt'])
    expect((await findDemoCopy('ring-runner'))?.name).toBe('Ring Runner 3')
    expect((await listRecent()).map((r) => r.name)).toEqual(['Ring Runner 3', 'Ring Runner'])
    // A copy the user deleted is not offered; the default-place copy is.
    await rm(join(getDemosDir(), 'Ring Runner 3'), { recursive: true })
    expect((await findDemoCopy('ring-runner'))?.name).toBe('Ring Runner')
  })
  it('still finds a demo copy made before the rename to Foliage in the old projects folder', async () => {
    const old = join(mocks.documents, LEGACY.projectsFolder, 'Demos', 'Lantern Hollow')
    await mkdir(old, { recursive: true })
    await writeFile(join(old, LEGACY.manifestFile), JSON.stringify({ name: 'Lantern Hollow' }))
    expect(await findDemoCopy('lantern-hollow')).toEqual({ path: old, name: 'Lantern Hollow' })
    expect(await findDemoCopy('ring-runner')).toBeNull()
  })
  it('a copy of a demo that is gone stays an ordinary project, and its old record is ignored', async () => {
    const farm = join(getDemosDir(), 'Honeybell Farm')
    await project(farm, 'Honeybell Farm')
    await mkdir(mocks.userData, { recursive: true })
    const records = join(mocks.userData, 'demo-copies.json')
    await writeFile(records, JSON.stringify({ 'honeybell-farm': farm, 'ring-runner': root }))
    await writeFile(join(mocks.userData, 'recent-projects.json'), JSON.stringify([{ path: farm, name: 'Honeybell Farm', lastOpened: 1 }]))
    // The other demo's record still counts; the old one offers nothing and makes nothing.
    expect(await findDemoCopy('ring-runner')).toEqual({ path: root, name: 'Test' })
    expect(await findDemoCopy('honeybell-farm' as never)).toBeNull()
    expect(await copyDemo('honeybell-farm' as never)).toEqual({ ok: false, error: 'Unknown demo.' })
    // The copy is still among the recent projects and opens like any other.
    expect(await listRecent()).toMatchObject([{ path: farm, name: 'Honeybell Farm', exists: true }])
    const opened = await openProject(farm)
    expect(opened.ok && opened.value.name).toBe('Honeybell Farm')
    expect((await readScene('main.scene.json')).ok).toBe(true)
    // New copies are remembered as before, and the old one is left where it is.
    expect((await copyDemo('ring-runner')).ok).toBe(true)
    expect(JSON.parse(await readFile(records, 'utf8'))).toEqual({ 'ring-runner': join(getDemosDir(), 'Ring Runner') })
    expect(await readFile(join(farm, 'main.scene.json'), 'utf8')).toBe(sceneText)
  })
  it('rejects unknown demos and unsafe file paths', async () => {
    expect((await copyDemo('other' as never)).ok).toBe(false)
    expect(await findDemoCopy('other' as never)).toBeNull()
    for (const path of ['../escape.txt', '/abs.txt', 'C:/x.txt', 'a/../../b.txt', 'a\b.txt', 'a//b.txt']) {
      const result = await materializeProject({ name: 'Unsafe', parentDir: workspace }, () => new Map([[path, 'x']]))
      expect(result.ok, path).toBe(false)
    }
    expect(await readdir(workspace)).not.toContain('escape.txt')
  })
})

describe('watching and file tree', () => {
  it('ignores dependency directories and only engine-owned temporary files', async () => {
    await openProject(root)
    const options = vi.mocked(watch).mock.calls.at(-1)?.[1]
    const ignored = options?.ignored as (path: string, stats?: Stats) => boolean
    expect(ignored(root)).toBe(false)
    expect(ignored(join(root, 'node_modules'))).toBe(false)
    expect(ignored(join(root, 'file.1234567890abcdef.tmp'))).toBe(true)
    expect(ignored(join(root, 'ordinary.tmp'))).toBe(false)
    expect(options?.followSymlinks).toBe(false)
    expect(options?.atomic).toBe(100)
    await mkdir(join(root, 'node_modules'))
    expect(ignored(join(root, 'node_modules'), await stat(join(root, 'node_modules')))).toBe(true)
    // What is inside such a folder is ignored before the watcher knows what it is; so is all of the engine's own.
    expect(ignored(join(root, 'node_modules', '@types', 'three'))).toBe(true)
    expect(ignored(join(root, '.foliage'))).toBe(true)
    expect(ignored(join(root, '.foliage', 'types', 'three'))).toBe(true)
    expect(ignored(join(root, 'art', 'bat.png'))).toBe(false)
    await writeFile(join(root, 'build'), '')
    expect(ignored(join(root, 'build'), await stat(join(root, 'build')))).toBe(false)
    await writeFile(join(root, 'node_modules', 'hidden.txt'), '')
    await writeFile(join(root, 'file.1234567890abcdef.tmp'), '')
    await writeFile(join(root, 'ordinary.tmp'), '')
    const names = (await listFiles()).map((n) => n.name)
    expect(names).not.toContain('node_modules')
    expect(names).not.toContain('file.1234567890abcdef.tmp')
    expect(names).toContain('ordinary.tmp')
  })
  it('emits normalized changes for atomic writes without temp-file noise', async () => {
    await openProject(root)
    const watcher = vi.mocked(watch).mock.results.at(-1)?.value as FSWatcher
    if (!watcher.readyEmitted) await once(watcher, 'ready')
    mocks.emit.mockClear()
    await writeProjectFile('main.scene.json', serializeScene(createEmptyScene('new')))
    await vi.waitFor(() => expect(mocks.emit).toHaveBeenCalledWith('project:fileChanged', {
      path: 'main.scene.json', kind: 'changed', isDirectory: false,
    }), { timeout: 3000 })
    expect(mocks.emit.mock.calls.every((call) => !String(call[1]?.path).endsWith('.tmp'))).toBe(true)
  })
  it('limits recursion even for deeply nested trees', async () => {
    let current = root
    for (let i = 0; i < 16; i++) { current = join(current, 'd'); await mkdir(current) }
    let tree = await listFiles()
    let depth = 0
    while (true) {
      const dir = tree.find((node) => node.kind === 'directory')
      if (!dir) break
      depth++
      tree = dir.children ?? []
    }
    expect(depth).toBe(13)
  })
})

describe('file tree entry budget', () => {
  it('caps the returned tree at 5000 entries, files and folders together', async () => {
    // The budget is 5000; the cap itself is exercised with a small one so the test
    // does not create 5000 files (slow under full-suite load on Windows).
    expect(MAX_TREE_ENTRIES).toBe(5000)
    await mkdir(join(root, 'folder'))
    await Promise.all(Array.from({ length: 40 }, (_, i) => writeFile(join(root, `asset-${i}.txt`), '')))
    await Promise.all(Array.from({ length: 10 }, (_, i) => writeFile(join(root, 'folder', `inner-${i}.txt`), '')))
    const count = (nodes: Awaited<ReturnType<typeof listFiles>>): number => nodes.reduce((n, node) => n + 1 + count(node.children ?? []), 0)
    const all = count(await listFiles())
    expect(count(await listFiles(30))).toBe(30)
    expect(count(await listFiles(all - 1))).toBe(all - 1)
    expect(count(await listFiles(all))).toBe(all)
  })
})
