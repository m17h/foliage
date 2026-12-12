import { describe, expect, it } from 'vitest'
import { EntitySchema } from '@shared/scene'
import { sceneRevisions } from './scene-revisions'

const hero = EntitySchema.parse({ id: 'hero' })
const tree = EntitySchema.parse({ id: 'tree' })
const path = 'main.scene.json'
const home = {}

describe('incremental scene listing', () => {
  it('returns changed or added objects and removed ids, including through undo', () => {
    const list = sceneRevisions()
    const a = list(home, path, [hero, tree], 150)
    const b = list(home, path, [hero, { ...tree, name: 'Oak' }], 150, a.info.revision)
    expect(b.rows.map(e => e.name)).toEqual(['Oak'])
    const c = list(home, path, [hero], 150, b.info.revision)
    expect(c.info.removed).toEqual(['tree'])
    expect(c.rows).toEqual([])
    expect(list(home, path, [hero, tree], 150, c.info.revision).rows).toEqual([tree])
    expect(list(home, path, [hero, tree], 150, a.info.revision).rows).toEqual([])
  })

  it('refreshes on expiry, project or path changes, and truncation', () => {
    const list = sceneRevisions()
    const first = list(home, path, [hero], 1).info.revision
    expect(list(home, path, [hero, tree], 1, first)).toEqual({ rows: [hero], info: { refreshed: true } })
    const other = list({}, path, [hero], 1, first)
    expect(other.info.refreshed).toBe(true)
    const old = list(home, path, [hero], 1).info.revision
    expect(list(home, 'other', [hero], 1, old).info.refreshed).toBe(true)
    const id = list(home, path, [hero], 1).info.revision
    for (let i = 0; i < 12; i++) list(home, path, [hero], 1)
    expect(list(home, path, [hero], 1, id).info.refreshed).toBe(true)
  })
})
