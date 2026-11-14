import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { LEGACY, legacyFormat } from '@shared/naming'
import { PROJECT_DATA_DIR, PROJECT_MANIFEST_FILE } from '@shared/project'

/** Steps that fail on purpose: which fs call, on which file name. */
const failing = vi.hoisted(() => ({ calls: new Map<string, string>() }))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>()
  const guard = <A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R>) => (...args: A): Promise<R> => {
    const target = failing.calls.get(name)
    const path = String(name === 'rename' ? args[0] : name === 'link' || name === 'copyFile' ? args[1] : args[0])
    if (target && basename(path) === target) return Promise.reject(Object.assign(new Error(`${name} refused (test)`), { code: 'EPERM' }))
    return fn(...args)
  }
  return {
    ...actual,
    rename: guard('rename', actual.rename),
    link: guard('link', actual.link),
    copyFile: guard('copyFile', actual.copyFile),
    unlink: guard('unlink', actual.unlink),
  }
})
import { manifestPathOf, migrateProject } from './migrate'

let root: string
const oldManifest = { format: legacyFormat('foliage.project'), version: 1, name: 'Old Game', mainScene: 'scenes/main.scene.json', extra: { kept: true } }

async function legacyProject(options: { dataDir?: boolean } = {}) {
  await writeFile(join(root, LEGACY.manifestFile), JSON.stringify(oldManifest))
  if (options.dataDir !== false) {
    await mkdir(join(root, LEGACY.projectDataDir))
    await writeFile(join(root, LEGACY.projectDataDir, 'ENGINE_GUIDE.md'), 'old reference')
    await writeFile(join(root, LEGACY.projectDataDir, 'blender.json'), '{"version":1,"scripts":{"a.blender.py":{"outputs":{},"at":1}}}')
  }
  await mkdir(join(root, 'scenes'))
  await writeFile(join(root, 'scenes', 'main.scene.json'), '{}')
}
const list = async (dir = root) => (await readdir(dir)).sort()

beforeEach(async () => {
  failing.calls.clear()
  root = await mkdtemp(join(tmpdir(), 'foliage-migrate-'))
})
afterEach(async () => {
  failing.calls.clear()
  await rm(root, { recursive: true, force: true })
})

describe('migrating a project made before the rename to Foliage', () => {
  it('renames the manifest and the engine folder, keeping every field and file', async () => {
    await legacyProject()
    expect(manifestPathOf(root)).toBe(join(root, LEGACY.manifestFile))
    expect(await migrateProject(root)).toEqual({ state: 'migrated' })
    expect(await list()).toEqual(['.foliage', 'foliage.project.json', 'scenes'])
    expect(JSON.parse(await readFile(join(root, PROJECT_MANIFEST_FILE), 'utf8'))).toEqual({ ...oldManifest, format: 'foliage.project' })
    expect(await list(join(root, PROJECT_DATA_DIR))).toEqual(['ENGINE_GUIDE.md', 'blender.json'])
    expect(await readFile(join(root, PROJECT_DATA_DIR, 'blender.json'), 'utf8')).toContain('a.blender.py')
    expect(manifestPathOf(root)).toBe(join(root, PROJECT_MANIFEST_FILE))
    // Again: nothing to do.
    expect(await migrateProject(root)).toEqual({ state: 'current' })
    expect(await list()).toEqual(['.foliage', 'foliage.project.json', 'scenes'])
  })

  it('works without an engine folder, and ignores folders that are not projects', async () => {
    await legacyProject({ dataDir: false })
    expect(await migrateProject(root)).toEqual({ state: 'migrated' })
    expect(await list()).toEqual(['foliage.project.json', 'scenes'])
    const empty = join(root, 'scenes')
    expect(await migrateProject(empty)).toEqual({ state: 'none' })
    expect(manifestPathOf(empty)).toBeNull()
  })

  it('merges the old engine folder into a new one that already exists (an earlier failed attempt wrote the reference there)', async () => {
    await legacyProject()
    await mkdir(join(root, PROJECT_DATA_DIR))
    await writeFile(join(root, PROJECT_DATA_DIR, 'ENGINE_GUIDE.md'), 'current reference')
    expect(await migrateProject(root)).toEqual({ state: 'migrated' })
    expect(await list()).toEqual(['.foliage', 'foliage.project.json', 'scenes'])
    expect(await readFile(join(root, PROJECT_DATA_DIR, 'ENGINE_GUIDE.md'), 'utf8')).toBe('current reference')
    expect(await readFile(join(root, PROJECT_DATA_DIR, 'blender.json'), 'utf8')).toContain('a.blender.py')
  })

  it('keeps a file of the old folder that the new folder also has (never overwrites), and the old folder with it', async () => {
    await legacyProject()
    await mkdir(join(root, PROJECT_DATA_DIR))
    await writeFile(join(root, PROJECT_DATA_DIR, 'blender.json'), 'newer record')
    expect(await migrateProject(root)).toEqual({ state: 'migrated' })
    expect(await readFile(join(root, PROJECT_DATA_DIR, 'blender.json'), 'utf8')).toBe('newer record')
    expect(await list(join(root, LEGACY.projectDataDir))).toEqual(['blender.json'])
  })

  it.each([
    ['the engine folder cannot be renamed', 'rename', LEGACY.projectDataDir],
    ['the new manifest cannot be created', 'link', PROJECT_MANIFEST_FILE],
    ['the old manifest cannot be removed', 'unlink', LEGACY.manifestFile],
  ])('undoes everything when %s: the project stays on its old names', async (_, call, file) => {
    await legacyProject()
    failing.calls.set(call, file)
    if (call === 'link') failing.calls.set('copyFile', file)
    const result = await migrateProject(root)
    expect(result.state).toBe('kept-legacy')
    expect(await list()).toEqual(['.agentic', 'agentic.project.json', 'scenes'])
    expect(JSON.parse(await readFile(join(root, LEGACY.manifestFile), 'utf8'))).toEqual(oldManifest)
    expect(await list(join(root, LEGACY.projectDataDir))).toEqual(['ENGINE_GUIDE.md', 'blender.json'])
    expect(manifestPathOf(root)).toBe(join(root, LEGACY.manifestFile))
    // The next open tries again and succeeds.
    failing.calls.clear()
    expect(await migrateProject(root)).toEqual({ state: 'migrated' })
    expect(await list()).toEqual(['.foliage', 'foliage.project.json', 'scenes'])
  })

  it('leaves an unreadable manifest alone (opening reports it)', async () => {
    await writeFile(join(root, LEGACY.manifestFile), '{ broken')
    expect(await migrateProject(root)).toMatchObject({ state: 'kept-legacy' })
    expect(await list()).toEqual(['agentic.project.json'])
    expect(await readFile(join(root, LEGACY.manifestFile), 'utf8')).toBe('{ broken')
  })

  it('finishes an interrupted migration: drops an old manifest that says the same, keeps one that differs', async () => {
    await legacyProject()
    await writeFile(join(root, PROJECT_MANIFEST_FILE), JSON.stringify({ ...oldManifest, format: 'foliage.project' }))
    expect(await migrateProject(root)).toEqual({ state: 'current' })
    expect(await list()).toEqual(['.foliage', 'foliage.project.json', 'scenes'])

    await writeFile(join(root, LEGACY.manifestFile), JSON.stringify({ ...oldManifest, name: 'Renamed since' }))
    expect(await migrateProject(root)).toEqual({ state: 'current' })
    expect(await list()).toEqual(['.foliage', 'agentic.project.json', 'foliage.project.json', 'scenes'])
  })
})
