import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { blankCommentsAndStrings, findKeptStart, keptStartNote } from './kept-start'

const behavior = (body: string) => `import { defineBehavior } from 'engine'
import * as THREE from 'three'
export default defineBehavior({
  name: 'Thing',
  params: { speed: { type: 'number', default: 1 } },
${body}
})
`

describe('behaviors that keep where their object is without edited', () => {
  it('finds a start kept in setup: a cloned position, a base height, a copy, a field', () => {
    const cases = [
      `  setup({ entity, game }) {\n    const center = entity.position.clone()\n    return { update() { entity.position.x = center.x + Math.sin(game.time.elapsed) } }\n  },`,
      `  setup({ entity, game }) {\n    const baseY = entity.position.y\n    return { update() { entity.position.y = baseY + Math.sin(game.time.elapsed) * 0.2 } }\n  },`,
      `  setup({ entity }) {\n    const home = new THREE.Vector3().copy(entity.position)\n    return { update(dt) { entity.position.lerp(home, dt) } }\n  },`,
      `  setup({ entity }) {\n    const state = { home: entity.object3D.position.clone() }\n    return { update(dt) { entity.position.lerp(state.home, dt) } }\n  },`,
      `  setup(ctx) {\n    const start = ctx.entity.getWorldPosition(new THREE.Vector3())\n    return { update() {} }\n  },`,
    ]
    for (const body of cases) {
      const found = findKeptStart('behaviors/Thing.ts', behavior(body))
      expect(found, body).not.toBeNull()
      expect(found!.line).toBe(7)
    }
  })

  it('finds a start taken lazily in update (once), also into this', () => {
    const lazy = [
      `  setup({ entity }) {\n    let home: THREE.Vector3 | null = null\n    return { update() {\n      home ??= entity.position.clone()\n      entity.position.y = home.y\n    } }\n  },`,
      `  setup({ entity }) {\n    let home\n    return { update() {\n      if (!home) home = entity.position.clone()\n    } }\n  },`,
      `  setup({ entity }) {\n    const home = new THREE.Vector3()\n    let started = false\n    return { update() {\n      if (!started) { home.copy(entity.position); started = true }\n    } }\n  },`,
    ]
    for (const body of lazy) expect(findKeptStart('behaviors/Thing.ts', behavior(body)), body).not.toBeNull()
  })

  it('stays quiet with edited, for per-frame math, live references, other objects, and comments or strings', () => {
    const quiet = [
      // Hears hand moves.
      `  setup({ entity }) {\n    const center = entity.position.clone()\n    return { edited() { center.copy(entity.position) }, update() { entity.position.x = center.x } }\n  },`,
      // Per frame math into a local or a scratch vector.
      `  setup({ entity, game }) {\n    const dir = new THREE.Vector3()\n    return { update() {\n      const here = entity.position.clone()\n      dir.x = entity.position.x - 3\n      if (entity.position.y < -10) game.loadScene('x')\n    } }\n  },`,
      // A live reference is not a copy.
      `  setup({ entity }) {\n    const pos = entity.position\n    return { update(dt) { pos.x += dt } }\n  },`,
      // Another object's place.
      `  setup({ game }) {\n    const player = game.findByName('Player')\n    const target = player.position.clone()\n    return {}\n  },`,
      // Words only.
      `  // const home = entity.position.clone()\n  description: 'keeps entity.position.clone() in mind',\n  setup() { return {} },`,
    ]
    for (const body of quiet) expect(findKeptStart('behaviors/Thing.ts', behavior(body)), body).toBeNull()
    expect(findKeptStart('lib/math.ts', 'export const home = (entity) => entity.position.clone()\n')).toBeNull()
  })

  it('blanks comments and strings but keeps lines and template code', () => {
    const text = "a // b\n/* c\nd */ 'e' `f ${g} h`"
    const out = blankCommentsAndStrings(text)
    expect(out).toHaveLength(text.length)
    expect(out.split('\n')).toHaveLength(3)
    expect(out).toContain('${g}')
    expect(out).not.toMatch(/[bcdefh]/)
  })

  it('writes a note that names the file, the line, what it reads and what to add', () => {
    const note = keptStartNote({ file: 'behaviors/Drifter.ts', line: 4, read: 'entity.position.clone()' })
    expect(note).toMatch(/^behaviors\/Drifter\.ts:4: /)
    expect(note).toContain('entity.position.clone()')
    expect(note).toContain('edited(')
  })

  it('every engine and demo behavior that keeps a start has edited (they all follow a hand move)', () => {
    const root = resolve(import.meta.dirname, '../../..')
    const dirs = [join(root, 'src/runtime/builtin'), ...readdirSync(join(root, 'src/demos')).map((d) => join(root, 'src/demos', d, 'behaviors'))]
    const found: string[] = []
    for (const dir of dirs) {
      let names: string[] = []
      try {
        names = readdirSync(dir).filter((n) => /^[A-Z]\w*\.ts$/.test(n))
      } catch {
        continue
      }
      for (const name of names) {
        const hit = findKeptStart(name, readFileSync(join(dir, name), 'utf8'))
        if (hit) found.push(`${dir.slice(root.length)}/${name}:${hit.line} ${hit.read}`)
      }
    }
    expect(found).toEqual([])
  })
})
