import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BLENDER_REFERENCE } from './reference'

describe('ready-made model builders', () => {
  it('are all imported into foliage, offered by kit, and documented for the AI', async () => {
    const builders = await readFile(resolve(__dirname, 'python/builders.py'), 'utf8')
    const foliage = await readFile(resolve(__dirname, 'python/foliage.py'), 'utf8')
    const run = await readFile(resolve(__dirname, 'run.ts'), 'utf8')
    const publicBuilders = [...builders.matchAll(/^def ([a-z]\w*)\(name=/gm)].map((m) => m[1]!)
    expect(publicBuilders.length).toBeGreaterThan(14)
    const imported = /from builders import \(([^)]*)\)/.exec(foliage)![1]!
    const table = /BUILDERS = \{([^}]*)\}/.exec(builders)![1]!
    for (const name of publicBuilders) {
      expect(imported, name).toMatch(new RegExp(`\\b${name}\\b`))
      expect(table, name).toContain(`"${name}": ${name}`)
      expect(BLENDER_REFERENCE, name).toContain(`foliage.${name}`)
    }
    expect(BLENDER_REFERENCE).toContain('foliage.kit(')
    // The runner ships the file next to foliage.py.
    expect(run).toContain("writeFile(join(lib, 'builders.py')")
  })
})
