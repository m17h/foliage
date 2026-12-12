import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CheckpointManager } from '../agent/checkpoints'
import { ExperimentRegistry } from './registry'
import { bringIn, experimentChanges } from './merge-files'

const scene = (entities: { id: string; name: string; color?: string }[]) => JSON.stringify({
  format: 'foliage.scene', version: 1, name: 'Main', mode: '2d', environment: { background: '#000000' },
  entities: entities.map((e) => ({ id: e.id, name: e.name, parent: null, enabled: true, transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, components: e.color ? { mesh: { shape: 'box', color: e.color } } : {} })),
}, null, 2)

let root: string
let game: string
let manager: CheckpointManager
let registry: ExperimentRegistry
const trashed: string[] = []

async function put(dir: string, path: string, text: string | Buffer): Promise<void> {
  await mkdir(join(dir, ...path.split('/').slice(0, -1)), { recursive: true })
  await writeFile(join(dir, ...path.split('/')), text)
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'foliage-exp-'))
  game = join(root, 'My Game')
  await put(game, 'foliage.project.json', '{"name":"My Game"}')
  await put(game, 'scenes/main.scene.json', scene([{ id: 'hero', name: 'Hero' }, { id: 'lamp', name: 'Lamp', color: '#ffffff' }]))
  await put(game, 'behaviors/enemy.ts', 'export const speed = 2\n')
  await put(game, 'assets/hero.png', Buffer.from([137, 80, 78, 71, 1, 2, 3]))
  await put(game, 'node_modules/dep/index.js', 'module.exports = 1')
  await put(game, '.foliage/ENGINE_GUIDE.md', '# guide')
  manager = new CheckpointManager(join(root, 'user-data', 'checkpoints'))
  registry = new ExperimentRegistry(join(root, 'user-data', 'experiments'), (dir) => manager.for(dir), async (path) => { trashed.push(path); await rm(path, { recursive: true, force: true }) })
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('experiments', () => {
  it('opens a verified older version using today as the merge base and keeps the original intact', async () => {
    const store = manager.for(game)
    const old = await store.create('manual')
    const scenePath = 'scenes/main.scene.json'
    const bytes = await readFile(join(game, scenePath))
    const picture = { scene: scenePath, image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }
    expect(await store.picture(old.id, 'wrong', picture)).toBe(false)
    expect(await store.picture(old.id, (await store.files(old.id))[scenePath]!.hash!, picture)).toBe(true)
    await put(game, scenePath, scene([{ id: 'hero', name: 'Now' }]))
    await put(game, 'assets/recent.txt', 'recent')
    await rm(join(game, 'assets', 'hero.png'))
    const copy = await registry.create(game, 'Earlier', [], old.id)
    expect(await readFile(join(copy.dir, scenePath))).toEqual(bytes)
    expect(existsSync(join(copy.dir, 'assets', 'hero.png'))).toBe(true)
    expect(existsSync(join(copy.dir, 'assets', 'recent.txt'))).toBe(false)
    expect(await readFile(join(game, scenePath), 'utf8')).toContain('Now')
    const reopened = new CheckpointManager(join(root, 'user-data', 'checkpoints')).for(game)
    const history = await reopened.history()
    expect(history.points[0]).toMatchObject({ id: copy.base, changed: 3, unavailable: 0 })
    expect(history.points[1]).toMatchObject({ id: old.id, picture, changed: null })
    expect(history.bytes).toBeGreaterThan(0)
    const { parts } = await experimentChanges(copy, store)
    expect(parts.some(p => p.title === 'Lamp')).toBe(true)
  })

  it('discards incomplete attempts instead of quietly mixing today and a missing version', async () => {
    await expect(registry.create(game, 'Missing', [], 'missing')).rejects.toThrow(/no longer kept/)
    expect(await registry.list(game)).toEqual([])
    expect(await readFile(join(game, 'behaviors/enemy.ts'), 'utf8')).toContain('speed = 2')
  })

  it('makes a copy of the game outside it, without dependencies or engine files, and lists it', async () => {
    const e = await registry.create(game, 'Night version', ['thread-1'])
    expect(e.dir.startsWith(join(root, 'user-data', 'experiments'))).toBe(true)
    expect(await readFile(join(e.dir, 'scenes', 'main.scene.json'), 'utf8')).toContain('Lamp')
    expect(existsSync(join(e.dir, 'assets', 'hero.png'))).toBe(true)
    expect(existsSync(join(e.dir, 'node_modules'))).toBe(false)
    expect(existsSync(join(e.dir, '.foliage', 'ENGINE_GUIDE.md'))).toBe(false)
    const again = new ExperimentRegistry(join(root, 'user-data', 'experiments'), (dir) => manager.for(dir), async () => undefined)
    const listed = await again.list(game)
    expect(listed.map((x) => [x.name, x.threads])).toEqual([['Night version', ['thread-1']]])
    expect(again.homeOf(join(e.dir, 'scenes'))).toBe(game)
    // A second one of the same idea gets its own name.
    expect((await registry.create(game, 'Night version', [])).name).toBe('Night version 2')
  })

  it('keeps its start while restore points come and go', async () => {
    const store = manager.for(game)
    const e = await registry.create(game, 'Night version', [])
    for (let i = 0; i < 45; i++) {
      await put(game, 'behaviors/enemy.ts', `export const speed = ${i + 10}\n`)
      await store.create('before-reply')
    }
    expect(await store.has(e.base)).toBe(true)
    expect((await store.read(e.base, 'behaviors/enemy.ts'))?.toString()).toBe('export const speed = 2\n')
  })

  it('lists what changed with what the user did meanwhile marked, and brings in only the chosen parts in one undo step', async () => {
    const store = manager.for(game)
    const e = await registry.create(game, 'Night version', [])
    // In the experiment: a moon, a darker lamp, faster enemies, new art.
    await put(e.dir, 'scenes/main.scene.json', scene([{ id: 'hero', name: 'Hero' }, { id: 'lamp', name: 'Lamp', color: '#334455' }, { id: 'moon', name: 'Moon' }]))
    await put(e.dir, 'behaviors/enemy.ts', 'export const speed = 4\n')
    await put(e.dir, 'assets/moon.png', Buffer.from([137, 80, 78, 71, 9]))
    // In the game meanwhile: the user recolored the lamp and added a tree.
    await put(game, 'scenes/main.scene.json', scene([{ id: 'hero', name: 'Hero' }, { id: 'lamp', name: 'Lamp', color: '#ff0000' }, { id: 'tree', name: 'Tree' }]))

    const { parts } = await experimentChanges(e, store)
    const titles = parts.map((p) => `${p.title}:${p.change}${p.both ? ':both' : ''}`).sort()
    expect(titles).toEqual(['Lamp:changed:both', 'Moon:added', 'enemy.ts:changed', 'moon.png:added'])

    const choose = (title: string) => parts.find((p) => p.title === title)!.id
    const result = await bringIn(e, store, { [choose('Moon')]: 'experiment', [choose('moon.png')]: 'experiment', [choose('Lamp')]: 'mine' }, async () => (await store.create('experiment')).id)
    expect(result.parts).toBe(2)
    const now = JSON.parse(await readFile(join(game, 'scenes', 'main.scene.json'), 'utf8'))
    expect(now.entities.map((x: { name: string }) => x.name)).toEqual(['Hero', 'Lamp', 'Moon', 'Tree'])
    expect(now.entities[1].components.mesh.color).toBe('#ff0000')
    expect(await readFile(join(game, 'behaviors', 'enemy.ts'), 'utf8')).toBe('export const speed = 2\n')
    expect(existsSync(join(game, 'assets', 'moon.png'))).toBe(true)

    // One undo puts the game back as it was just before.
    const outcome = await store.restore({ target: result.before, from: result.before, to: result.after, expected: result.after })
    expect(outcome.stale).toBe(false)
    expect(existsSync(join(game, 'assets', 'moon.png'))).toBe(false)
    expect(await readFile(join(game, 'scenes', 'main.scene.json'), 'utf8')).toContain('Tree')
    expect(await readFile(join(game, 'scenes', 'main.scene.json'), 'utf8')).not.toContain('Moon')
  })

  it('throws an experiment away: the copy to the trash, its start no longer kept', async () => {
    const e = await registry.create(game, 'Night version', [])
    await registry.discard(e.id)
    expect(existsSync(e.dir)).toBe(false)
    expect(trashed.length).toBe(1)
    expect(await registry.list(game)).toEqual([])
  })
})
