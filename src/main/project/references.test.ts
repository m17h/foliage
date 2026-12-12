import { describe, expect, it } from 'vitest'
import { ProjectReferences } from './references'

describe('references in a project comparison', () => {
  it('avoids treating comments, arbitrary strings and ambiguous imports as real links', () => {
    const files = new Set(['lib/ui.ts', 'lib/ui.js', 'lib/init.ts', 'ui/shop.ui.json', 'assets/day.png'])
    const graph = new ProjectReferences(files, files)
    graph.scan('game.ts', `
      import './lib/ui'
      import('./lib/init')
      // game.url('assets/day.png')
      const help = 'assets/day.png'
      other.url('assets/day.png')
      game.screens.open('ui/shop.ui.json')
    `)
    expect([...graph.paths('game.ts')].sort()).toEqual(['lib/init.ts', 'ui/shop.ui.json'])
    expect(graph.uncertain.has('game.ts')).toBe(true)
  })

  it('does not guess a behavior from a filename, computed name or duplicate declaration', () => {
    const files = new Set(['behaviors/Run.ts', 'behaviors/A.js', 'behaviors/B.js'])
    const graph = new ProjectReferences(files, files)
    graph.scan('behaviors/Run.ts', "export default defineBehavior({ name:'Run', ...config })")
    for (const f of ['A', 'B']) graph.scan('behaviors/' + f + '.js', "export default defineBehavior({ name: 'Jump' })")
    graph.document('main.scene.json', { entities: [{ components: { behaviors: { Run: {}, Jump: {} } } }] })
    expect([...graph.paths('main.scene.json')]).toEqual([])
    expect(graph.uncertain.has('behaviors/Run.ts')).toBe(true)
  })

  it('reports unreadable sources and does not run any project code', () => {
    const files = new Set(['a.ts', 'b.ts', 'c.ts', 'assets/day.png'])
    const graph = new ProjectReferences(files, files)
    graph.scan('a.ts', 'const x = {')
    graph.scan('b.ts', ' '.repeat(400001))
    graph.scan('c.ts', "throw new Error('stop'); game.url('assets/day.png')")
    expect([...graph.uncertain]).toEqual(['a.ts', 'b.ts'])
    expect([...graph.paths('c.ts')]).toEqual(['assets/day.png'])
  })
})
