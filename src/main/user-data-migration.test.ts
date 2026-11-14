import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { MIGRATION_MARKER, migrateUserData } from './user-data-migration'

let appData: string
let from: string
let to: string

/** A user-data folder as the app under its old name left it. */
function oldFolder() {
  const files: Record<string, string> = {
    'recent-projects.json': '[{"path":"C:\\\\Users\\\\me\\\\Documents\\\\Agentic Projects\\\\My Game","name":"My Game","lastOpened":1}]',
    'demo-copies.json': '{"lantern-hollow":"C:\\\\x"}',
    'blender.json': '{"version":1,"choice":null,"enabled":true,"allowWithoutAsking":false,"cache":null}',
    'connections.json': '{"version":1,"connections":{}}',
    'Local State': '{"os_crypt":{"encrypted_key":"abc"}}',
    'Local Storage/leveldb/000003.log': 'layout',
    'Local Storage/leveldb/LOCK': '',
    'motion-packs/my-pack/motion-pack.json': '{"id":"my-pack"}',
    'motion-packs/my-pack/Moves.glb': 'glb',
    'Cache/Cache_Data/data_0': 'cache',
    'GPUCache/index': 'cache',
    'SingletonLock': '',
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(from, path, '..'), { recursive: true })
    writeFileSync(join(from, path), text)
  }
}
const tree = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(dir.length + 1).replaceAll('\\', '/')).sort()

beforeEach(() => {
  appData = mkdtempSync(join(tmpdir(), 'foliage-userdata-'))
  from = join(appData, 'Agentic Game Engine')
  to = join(appData, 'Foliage')
})
afterEach(() => rmSync(appData, { recursive: true, force: true }))

describe('user data under the new name', () => {
  it('copies settings, layout, tokens and packs on the first start, skipping caches, and leaves the old folder alone', () => {
    oldFolder()
    const before = tree(from)
    const result = migrateUserData(from, to)
    expect(result).toEqual({ state: 'copied', files: 9 })
    expect(tree(to)).toEqual([
      'Local State', 'Local Storage/leveldb/000003.log', 'Local Storage/leveldb/LOCK', 'blender.json', 'connections.json',
      'demo-copies.json', MIGRATION_MARKER, 'motion-packs/my-pack/Moves.glb', 'motion-packs/my-pack/motion-pack.json', 'recent-projects.json',
    ].sort())
    expect(readFileSync(join(to, 'recent-projects.json'), 'utf8')).toBe(readFileSync(join(from, 'recent-projects.json'), 'utf8'))
    expect(JSON.parse(readFileSync(join(to, MIGRATION_MARKER), 'utf8'))).toMatchObject({ from })
    expect(tree(from)).toEqual(before)
    // No temp folder left next to it.
    expect(readdirSync(appData).sort()).toEqual(['Agentic Game Engine', 'Foliage'])
  })

  it('runs once: later starts (and changes made since) are left alone', () => {
    oldFolder()
    migrateUserData(from, to)
    writeFileSync(join(to, 'recent-projects.json'), '[]')
    writeFileSync(join(from, 'demo-copies.json'), '{"changed":"later"}')
    expect(migrateUserData(from, to)).toEqual({ state: 'done' })
    expect(readFileSync(join(to, 'recent-projects.json'), 'utf8')).toBe('[]')
    expect(readFileSync(join(to, 'demo-copies.json'), 'utf8')).toBe('{"lantern-hollow":"C:\\\\x"}')
  })

  it('fills in what a new folder made without the migration lacks, never replacing its files', () => {
    oldFolder()
    mkdirSync(join(to, 'Local Storage', 'leveldb'), { recursive: true })
    writeFileSync(join(to, 'Local Storage', 'leveldb', '000005.log'), 'new layout')
    writeFileSync(join(to, 'recent-projects.json'), '[{"path":"new"}]')
    const result = migrateUserData(from, to)
    expect(result.state).toBe('merged')
    expect(readFileSync(join(to, 'recent-projects.json'), 'utf8')).toBe('[{"path":"new"}]')
    expect(readdirSync(join(to, 'Local Storage', 'leveldb'))).toEqual(['000005.log'])
    expect(existsSync(join(to, 'blender.json'))).toBe(true)
    expect(existsSync(join(to, 'motion-packs', 'my-pack', 'Moves.glb'))).toBe(true)
    expect(existsSync(join(to, 'GPUCache'))).toBe(false)
    expect(migrateUserData(from, to)).toEqual({ state: 'done' })
  })

  it('does nothing without an old folder', () => {
    expect(migrateUserData(from, to)).toEqual({ state: 'none' })
    expect(existsSync(to)).toBe(false)
  })
})
