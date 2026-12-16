import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { relatedChoices } from '../../shared/experiments/merge'
import { CheckpointManager } from '../agent/checkpoints'
import { ExperimentRegistry } from './registry'
import { bringIn, experimentChanges } from './merge-files'
import { OUTPUT_LIMIT } from '../project/folders'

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
    expect((await registry.list(game)).find(e => e.id === copy.id)?.fromHistory).toBe(true)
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

    const { parts, revision } = await experimentChanges(e, store)
    const titles = parts.map((p) => `${p.title}:${p.change}${p.both ? ':both' : ''}`).sort()
    expect(titles).toEqual(['Lamp:changed:both', 'Moon:added', 'enemy.ts:changed', 'moon.png:added'])

    const choose = (title: string) => parts.find((p) => p.title === title)!.id
    const result = await bringIn(e, store, { [choose('Moon')]: 'experiment', [choose('moon.png')]: 'experiment', [choose('Lamp')]: 'mine' }, revision, async () => (await store.create('experiment')).id)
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

  it.each(['home', 'dir'] as const)('rejects a stale comparison after a same-size change to %s', async side => {
    const store = manager.for(game)
    const e = await registry.create(game, 'Earlier', [])
    const path = 'behaviors/enemy.ts'
    await put(e.dir, path, 'export const speed = 7\n')
    const { parts, revision } = await experimentChanges(e, store)
    await put(e[side], path, 'export const speed = 9\n')
    await expect(bringIn(e, store, { [parts[0]!.id]: 'experiment' }, revision, async () => (await store.create('experiment')).id)).rejects.toThrow(/changed after the preview/)
    expect(await readFile(join(game, path), 'utf8')).toContain(side === 'home' ? 'speed = 9' : 'speed = 2')
  })

  it.each(['started before output folders were saved', 'with an output folder that became too big'])('brings parts in from an experiment %s', async (kind) => {
    await put(game, 'build/notes.txt', 'mine')
    const store = manager.for(game)
    const e = await registry.create(game, 'Try', [])
    await put(e.dir, 'behaviors/enemy.ts', 'export const speed = 5\n')
    let used = store
    if (kind.startsWith('started')) {
      const file = join(store.dir, 'checkpoints', `${e.base}.json`)
      const { skipped: _, ...old } = JSON.parse(await readFile(file, 'utf8'))
      delete old.files['build/notes.txt']
      await writeFile(file, JSON.stringify(old))
      used = new CheckpointManager(join(root, 'user-data', 'checkpoints')).for(game)
    } else for (let i = 0; i <= OUTPUT_LIMIT.files; i++) writeFileSync(join(e.dir, 'build', `${i}.txt`), '')
    const { parts, revision } = await experimentChanges(e, used)
    expect(parts.map((p) => p.file)).toEqual(['behaviors/enemy.ts'])
    const result = await bringIn(e, used, { [parts[0]!.id]: 'experiment' }, revision, async () => (await used.create('experiment')).id)
    expect(result.written).toEqual(['behaviors/enemy.ts'])
    expect(await readFile(join(game, 'build/notes.txt'), 'utf8')).toBe('mine')
  }, 60_000)

  it('marks a new hand-drawn chunk as a conflict when recovering an old map', async () => {
    const store = manager.for(game)
    const doc = 'maps/island.tilemap.json'
    await put(game, doc, '{"name":"Before"}')
    const e = await registry.create(game, 'Map', [])
    await put(e.dir, doc, '{"name":"After"}')
    await put(game, 'maps/island.tilemap/new.chunk', 'tiles')
    const { parts } = await experimentChanges(e, store)
    expect(parts).toMatchObject([{ file: doc, both: true, extra: ['maps/island.tilemap/new.chunk'] }])
  })

  it.each([false, true])('rolls back an interrupted recovery without losing a concurrent edit (%s)', async edited => {
    const store = manager.for(game)
    const e = await registry.create(game, 'Earlier', [])
    await put(e.dir, 'assets/sun.png', 'sun')
    await put(e.dir, 'behaviors/enemy.ts', 'changed')
    const { parts, revision } = await experimentChanges(e, store)
    const selected = Object.fromEntries(parts.map(p => [p.id, 'experiment' as const]))
    let writes = 0
    await expect(bringIn(e, store, selected, revision, async () => {
      if (!writes++) return (await store.create('experiment')).id
      expect(await readFile(join(game, 'assets/sun.png'), 'utf8')).toBe('sun')
      if (edited) await put(game, 'behaviors/enemy.ts', 'later hand edit')
      throw new Error('disk full')
    })).rejects.toThrow(edited ? /Project history/ : /disk full/)
    expect(existsSync(join(game, 'assets/sun.png'))).toBe(false)
    expect(await readFile(join(game, 'behaviors/enemy.ts'), 'utf8')).toBe(edited ? 'later hand edit' : 'export const speed = 2\n')
  })

  it('follows a recovered object through its parent and sheet to an image without choosing a conflict', async () => {
    const store = manager.for(game)
    const e = await registry.create(game, 'Recovery', [])
    const doc = JSON.parse(scene([{ id: 'hero', name: 'Hero' }, { id: 'lamp', name: 'Lamp' }, { id: 'tray', name: 'Tray' }, { id: 'sun', name: 'Sun' }]))
    doc.entities[3].parent = 'tray'
    doc.entities[3].components.sprite = { image: 'assets/sun.sprite.json' }
    await put(e.dir, 'scenes/main.scene.json', JSON.stringify(doc))
    await put(e.dir, 'assets/sun.sprite.json', '{"image":"sun.png"}')
    await put(e.dir, 'assets/sun.png', 'orange')
    const { parts } = await experimentChanges(e, store)
    const sun = parts.find(p => p.title === 'Sun')!
    const choices = { [sun.id]: 'experiment' as const }
    const links = relatedChoices(parts, choices)
    expect(links.include.map(p => p.title).sort()).toEqual(['Tray', 'sun.png', 'sun.sprite.json'])
    await put(game, 'assets/sun.png', 'blue')
    const conflict = relatedChoices((await experimentChanges(e, store)).parts, choices)
    expect(conflict.conflicts.map(p => p.title)).toEqual(['sun.png'])
    expect(conflict.include.map(p => p.title).sort()).toEqual(['Tray', 'sun.sprite.json'])
  })

  it('reverses only owned files in a disposable copy and refuses mixed or stale files', async () => {
    const store = manager.for(game)
    const from = (await store.create('before-reply')).id
    await put(game, 'behaviors/enemy.ts', 'reply')
    await put(game, 'assets/star.png', 'star')
    await put(game, 'assets/note.txt', 'by hand')
    const to = (await store.create('after-reply')).id
    await put(game, 'assets/recent.txt', 'recent')
    const reply = { from, to, scope: (paths: string[]) => ({ claude: paths.filter(p => !p.endsWith('.txt')), kept: ['assets/note.txt'], conflicts: [] }) }
    const copy = await registry.create(game, 'Preview', [], undefined, reply)
    expect(copy.reversedReply).toBe(true)
    expect(await readFile(join(copy.dir, 'behaviors/enemy.ts'), 'utf8')).toContain('speed = 2')
    expect(existsSync(join(copy.dir, 'assets/star.png'))).toBe(false)
    expect(await readFile(join(copy.dir, 'assets/note.txt'), 'utf8')).toBe('by hand')
    expect(await readFile(join(copy.dir, 'assets/recent.txt'), 'utf8')).toBe('recent')
    expect(await readFile(join(game, 'behaviors/enemy.ts'), 'utf8')).toBe('reply')
    await expect(registry.create(game, 'Mixed', [], undefined, { ...reply, scope: () => ({ claude: [], conflicts: [], kept: [] }) })).rejects.toThrow(/ownership/)
    await put(game, 'behaviors/enemy.ts', 'newer')
    await expect(registry.create(game, 'Stale', [], undefined, reply)).rejects.toThrow(/changed again/)
    expect(await registry.list(game)).toHaveLength(1)
  })

  it('keeps a linked image unless its retained sheet is removed in the same operation', async () => {
    const store = manager.for(game)
    const sheet = 'assets/hero.sprite.json'
    await put(game, sheet, '{"image":"hero.png"}')
    const e = await registry.create(game, 'Earlier', [])
    await rm(join(e.dir, sheet))
    await rm(join(e.dir, 'assets/hero.png'))
    const { parts, revision } = await experimentChanges(e, store)
    const png = parts.find(p => p.title === 'hero.png')!
    const save = async () => (await store.create('experiment')).id
    await expect(bringIn(e, store, { [png.id]: 'experiment' }, revision, save)).rejects.toThrow(/still refers to/)
    expect(existsSync(join(game, 'assets/hero.png'))).toBe(true)
    const all = Object.fromEntries(parts.map(p => [p.id, 'experiment' as const]))
    expect((await bringIn(e, store, all, revision, save)).written).toHaveLength(2)
  })

  it('includes a declared behavior, its helper and literal art, and flags computed paths', async () => {
    const store = manager.for(game)
    const e = await registry.create(game, 'Shop', [])
    const doc = JSON.parse(scene([{ id: 'hero', name: 'Hero' }, { id: 'lamp', name: 'Lamp' }]))
    doc.entities[0].components.behaviors = { Collect: {} }
    await put(e.dir, 'scenes/main.scene.json', JSON.stringify(doc))
    await put(e.dir, 'behaviors/items/pickup.ts', `
      import { choose } from '../../lib/choose'
      export default defineBehavior({name: 'Collect', setup({ game }) { game.url(choose()) }})`)
    await put(e.dir, 'lib/choose.ts', "export const choose = () => game.url('assets/coin.png')")
    await put(e.dir, 'assets/coin.png', 'gold')
    const { parts } = await experimentChanges(e, store)
    const hero = parts.find(p => p.title === 'Hero')!
    const links = relatedChoices(parts, { [hero.id]: 'experiment' })
    expect(links.include.map(p => p.title).sort()).toEqual(['choose.ts', 'coin.png', 'pickup.ts'])
    expect(links.include.filter(p => p.checkReferences).map(p => p.title)).toEqual(['pickup.ts'])
  })

  it('blocks partial script removal when a retained object or module needs it, and permits a rename', async () => {
    const store = manager.for(game)
    const script = 'behaviors/lights.ts', helper = 'lib/brightness.ts'
    const doc = JSON.parse(scene([{ id: 'hero', name: 'Hero' }, { id: 'lamp', name: 'Lamp' }]))
    doc.entities[1].components.behaviors = { Shine: {} }
    const code = "import { power } from '../lib/brightness'; export default defineBehavior({ name: 'Shine', power })"
    await put(game, 'scenes/main.scene.json', JSON.stringify(doc))
    await put(game, script, code)
    await put(game, helper, 'export const power = 50')
    const e = await registry.create(game, 'Earlier', [])
    await rm(join(e.dir, script))
    await rm(join(e.dir, helper))
    const { parts, revision } = await experimentChanges(e, store)
    const save = async () => (await store.create('experiment')).id
    for (const path of [script, helper]) {
      const part = parts.find(p => p.file === path)!
      await expect(bringIn(e, store, { [part.id]: 'experiment' }, revision, save)).rejects.toThrow('still refers to ' + path)
      expect(existsSync(join(game, path))).toBe(true)
    }
    await put(e.dir, helper, 'export const power = 50')
    await put(e.dir, 'behaviors/shine.ts', code)
    const changed = await experimentChanges(e, store)
    const all = Object.fromEntries(changed.parts.map(p => [p.id, 'experiment' as const]))
    expect((await bringIn(e, store, all, changed.revision, save)).written).toHaveLength(2)
  })

  it('throws an experiment away: the copy to the trash, its start no longer kept', async () => {
    const e = await registry.create(game, 'Night version', [])
    await registry.discard(e.id)
    expect(existsSync(e.dir)).toBe(false)
    expect(trashed.length).toBe(1)
    expect(await registry.list(game)).toEqual([])
  })
})
