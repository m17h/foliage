/**
 * A game's own id for its saved progress: made once at the first export, kept in the project's
 * manifest (other fields untouched), the same at every later export; and the runtime keys saves by
 * it, still finding a save an export from before game ids kept under the project's name.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureGameId } from './game-id'
import { generateEntrySource } from '../game/entry'
import { ProjectManifestSchema } from '@shared/project'
import { localBackend, saveKey } from '../../runtime/save'

let dir = ''
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = ''
})

const manifest = { format: 'foliage.project', version: 1, name: 'Lantern', mainScene: 'scenes/main.scene.json' }

describe('the game id', () => {
  it('is made once and kept in the manifest, which keeps its other fields; later exports get the same id', async () => {
    dir = await mkdtemp(join(tmpdir(), 'foliage-gameid-'))
    await writeFile(join(dir, 'foliage.project.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    const first = await ensureGameId(dir)
    expect(first.created).toBe(true)
    expect(first.id).toMatch(/^g-[0-9a-f]{32}$/)
    const saved = JSON.parse(await readFile(join(dir, 'foliage.project.json'), 'utf8'))
    expect(saved).toEqual({ ...manifest, gameId: first.id })
    expect(ProjectManifestSchema.parse(saved).gameId).toBe(first.id)
    const again = await ensureGameId(dir)
    expect(again).toEqual({ id: first.id, created: false })
  })

  it('replaces an id that is not one, and says so when the project has no manifest', async () => {
    dir = await mkdtemp(join(tmpdir(), 'foliage-gameid-'))
    expect((await ensureGameId(dir)).note).toMatch(/won’t carry over/)
    await writeFile(join(dir, 'foliage.project.json'), JSON.stringify({ ...manifest, gameId: '../../x' }))
    const made = await ensureGameId(dir)
    expect(made.created).toBe(true)
    expect(made.id).not.toBe('../../x')
    // A manifest with a broken id still opens (the id is dropped).
    expect(ProjectManifestSchema.parse({ ...manifest, gameId: 'Bad Id!' }).gameId).toBeUndefined()
  })

  it('goes into the exported game’s code, and saves are kept under it, finding an older export’s save', () => {
    expect(generateEntrySource({ projectName: 'P', mainScene: 'm.scene.json', behaviorFiles: [], entryFile: null, gameId: 'g-abc123' })).toContain('gameId: "g-abc123"')
    expect(generateEntrySource({ projectName: 'P', mainScene: 'm.scene.json', behaviorFiles: [], entryFile: null })).not.toContain('gameId')
    expect(saveKey('Lantern', 'g-abc123')).toBe('foliage.save:id:g-abc123')
    expect(saveKey('Lantern')).toBe('foliage.save:Lantern')
    const items = new Map<string, string>([['foliage.save:Lantern', 'old save']])
    const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) } as unknown as Storage
    const backend = localBackend(saveKey('Lantern', 'g-abc123'), () => storage, saveKey('Lantern'))
    expect(backend.read()).toBe('old save')
    backend.write('new save')
    expect(backend.read()).toBe('new save')
    expect(items.get('foliage.save:Lantern')).toBe('old save')
  })
})
