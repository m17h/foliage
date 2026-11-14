import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseScene } from '../../shared/scene'
import { LinkContext } from '../../shared/objects/link'

describe('scenes written before reusable objects', () => {
  it('open and save exactly as before (templates and demos)', () => {
    const root = join(__dirname, '..', '..', '..')
    const scenes: string[] = []
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(dir, e.name))
        else if (e.name.endsWith('.scene.json')) scenes.push(join(dir, e.name))
      }
    }
    walk(join(root, 'src', 'templates'))
    walk(join(root, 'src', 'demos'))
    expect(scenes.length).toBeGreaterThanOrEqual(4)
    const ctx = new LinkContext({ resolve: () => null })
    for (const file of scenes) {
      const parsed = parseScene(readFileSync(file, 'utf8'))
      expect(parsed.ok, file).toBe(true)
      if (!parsed.ok) continue
      const expanded = ctx.expand(parsed.doc.entities)
      expect(expanded.entities).toEqual(parsed.doc.entities)
      expect(ctx.compact(expanded.entities)).toEqual(parsed.doc.entities)
    }
  })
})
