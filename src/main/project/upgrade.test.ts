/**
 * Project upgrades (shared/project-upgrades.ts, main/project/upgrade.ts): a
 * game made before a behavior default changed opens with the old value written
 * into its behaviors, so it plays as it did; a project made now is left alone.
 * Checked on both demos as copies made before the change, on fresh projects,
 * (The table against the engine's behaviors: runtime/project-upgrades.test.ts.)
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { DEMO_IDS } from '@shared/demos'
import { PROJECT_MANIFEST_FILE } from '@shared/project'
import { defaultsToKeep, keepOldDefaults, PROJECT_UPGRADE_LEVEL, upgradeLevelOf } from '@shared/project-upgrades'
import { parseScene } from '@shared/scene'
import { buildDemoFiles, buildTemplateFiles, type ProjectFiles } from './templates'
import { upgradeProject } from './upgrade'

const root = mkdtempSync(join(tmpdir(), 'foliage-upgrade-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
let n = 0

/** Writes a project's files into a new folder; `old`: as a copy made before the upgrades (no `upgrades` in its manifest). */
function materialize(files: ProjectFiles, old: boolean): string {
  const dir = join(root, `p${n++}`)
  for (const [path, content] of files) {
    let data = content
    if (old && path === PROJECT_MANIFEST_FILE) {
      const { upgrades: _u, ...rest } = JSON.parse(String(content)) as Record<string, unknown>
      void _u
      data = `${JSON.stringify(rest, null, 2)}\n`
    }
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), data)
  }
  return dir
}

const sceneFilesOf = (files: ProjectFiles) => [...files.keys()].filter((p) => /\.(scene|object)\.json$/.test(p))
const read = (dir: string, path: string) => readFileSync(join(dir, path), 'utf8')

/** Every behavior instance of the behaviors an upgrade covers: [file, entity id, behavior, params]. */
function instances(json: unknown, file: string): [string, string, string, Record<string, unknown>][] {
  const out: [string, string, string, Record<string, unknown>][] = []
  const keep = defaultsToKeep(0)
  for (const e of (json as { entities?: { id: string; components: { behaviors?: Record<string, Record<string, unknown>> } }[] }).entities ?? []) {
    for (const [name, params] of Object.entries(e.components.behaviors ?? {})) if (keep.has(name)) out.push([file, e.id, name, params])
  }
  return out
}

describe('project upgrades', () => {
  it('a manifest without upgrades is from before them; a project made now has them all', () => {
    expect(upgradeLevelOf({ name: 'x' })).toBe(0)
    expect(upgradeLevelOf({ upgrades: 'x' })).toBe(0)
    expect(JSON.parse(String(buildTemplateFiles('New', '2d').get(PROJECT_MANIFEST_FILE))).upgrades).toBe(PROJECT_UPGRADE_LEVEL)
  })

  for (const demo of DEMO_IDS) {
    it(`an old copy of the ${demo} demo keeps playing as it did: the old defaults are written where nothing was chosen`, async () => {
      const files = buildDemoFiles('Old copy', demo)
      const dir = materialize(files, true)
      const before = new Map(sceneFilesOf(files).map((p) => [p, JSON.parse(read(dir, p))]))
      const outcome = await upgradeProject(dir)
      expect(outcome.failed).toEqual([])
      expect(outcome.level).toBe(PROJECT_UPGRADE_LEVEL)
      expect(JSON.parse(read(dir, PROJECT_MANIFEST_FILE)).upgrades).toBe(PROJECT_UPGRADE_LEVEL)
      const keep = defaultsToKeep(0)
      let checked = 0
      for (const [path, json] of before) {
        const text = read(dir, path)
        if (path.endsWith('.scene.json')) expect(parseScene(text).ok, path).toBe(true)
        const after = new Map(instances(JSON.parse(text), path).map(([, id, name, params]) => [`${id}/${name}`, params]))
        for (const [, id, name, params] of instances(json, path)) {
          const now = after.get(`${id}/${name}`)!
          // What it played before (its own choice, else the old default) is what it plays now.
          for (const [key, old] of Object.entries(keep.get(name)!)) {
            expect(now[key], `${path} ${id} ${name}.${key}`).toEqual(Object.hasOwn(params, key) ? params[key] : old)
            checked++
          }
          // Nothing else changed.
          for (const [key, value] of Object.entries(params)) expect(now[key]).toEqual(value)
        }
      }
      // A demo with none of those behaviors (Ring Runner's are its own) has nothing to keep.
      if (checked) expect(outcome.notice).toMatch(/earlier Foliage/)
      else expect([outcome.written, outcome.notice]).toEqual([[], null])
      if (demo === 'lantern-hollow') expect(checked).toBeGreaterThan(0)
      // A second open changes nothing.
      const again = await upgradeProject(dir)
      expect(again.written).toEqual([])
      expect(again.notice).toBeNull()
    })

    it(`a copy of the ${demo} demo made now is left as it is`, async () => {
      const files = buildDemoFiles('New copy', demo)
      const dir = materialize(files, false)
      const outcome = await upgradeProject(dir)
      expect(outcome.written).toEqual([])
      for (const p of sceneFilesOf(files)) expect(read(dir, p)).toBe(String(files.get(p)))
    })
  }

  it('a fresh project is left as it is, and an old empty one only gets its stamp', async () => {
    for (const template of ['2d', '3d'] as const) {
      const files = buildTemplateFiles('Fresh', template)
      const dir = materialize(files, false)
      expect((await upgradeProject(dir)).written).toEqual([])
      const old = materialize(files, true)
      const outcome = await upgradeProject(old)
      expect(outcome.written).toEqual([])
      expect(outcome.notice).toBeNull()
      expect(JSON.parse(read(old, PROJECT_MANIFEST_FILE)).upgrades).toBe(PROJECT_UPGRADE_LEVEL)
      for (const p of sceneFilesOf(files)) expect(read(old, p)).toBe(String(files.get(p)))
    }
  })

  it('writes into reusable objects and the behaviors a copy adds; keeps line endings; leaves a broken file alone', async () => {
    const dir = materialize(buildTemplateFiles('Objects', '2d'), true)
    const object = { format: 'foliage.object', version: 1, name: 'Slime', entities: [{ id: 'slime', name: 'Slime', parent: null, components: { behaviors: { Health: { max: 2, defeatEffect: 'effects/goo.effect.json' } } } }] }
    mkdirSync(join(dir, 'assets/objects'), { recursive: true })
    writeFileSync(join(dir, 'assets/objects/slime.object.json'), JSON.stringify(object, null, 2).replace(/\n/g, '\r\n') + '\r\n')
    const scene = JSON.parse(read(dir, 'scenes/main.scene.json'))
    scene.entities.push({ id: 'coin', name: 'Coin', parent: null, components: { copyOf: { file: 'assets/objects/coin.object.json', changes: { 'behaviors.Pickup': { amount: 5 }, 'behaviors.Pickup.sound': '' } } } })
    writeFileSync(join(dir, 'scenes/main.scene.json'), JSON.stringify(scene, null, 2))
    writeFileSync(join(dir, 'scenes/broken.scene.json'), '{ "entities": [ ')
    const outcome = await upgradeProject(dir)
    expect(outcome.written.sort()).toEqual(['assets/objects/slime.object.json', 'scenes/main.scene.json'])
    expect(outcome.failed).toEqual(['scenes/broken.scene.json'])
    const slimeText = read(dir, 'assets/objects/slime.object.json')
    expect(slimeText.endsWith('\r\n')).toBe(true)
    expect(slimeText.includes('\n') && !/[^\r]\n/.test(slimeText)).toBe(true)
    expect(JSON.parse(slimeText).entities[0].components.behaviors.Health).toEqual({ max: 2, defeatEffect: 'effects/goo.effect.json', hurtEffect: '' })
    const coin = JSON.parse(read(dir, 'scenes/main.scene.json')).entities.find((e: { id: string }) => e.id === 'coin')
    expect(coin.components.copyOf.changes).toEqual({ 'behaviors.Pickup': { amount: 5, effect: 'magic-sparkle' }, 'behaviors.Pickup.sound': '' })
    expect(read(dir, 'scenes/broken.scene.json')).toBe('{ "entities": [ ')
  })

  it('fills only what is missing, oldest value first', () => {
    const json = { entities: [{ components: { behaviors: { Health: { hurtEffect: 'effects/ow.effect.json' }, Other: {} } } }] }
    expect(keepOldDefaults(json, defaultsToKeep(0))).toBe(1)
    expect(json.entities[0]!.components.behaviors.Health).toEqual({ hurtEffect: 'effects/ow.effect.json', defeatEffect: 'dust-puff' })
    expect(keepOldDefaults(json, defaultsToKeep(PROJECT_UPGRADE_LEVEL))).toBe(0)
  })
})
