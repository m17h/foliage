import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { engineExports, explainMissingEngineImport } from './engine-exports'

const runtime = resolve(__dirname, '../../runtime')

describe('what engine exports', () => {
  it('reads the runtime index and what it re-exports', () => {
    const { names, behaviors } = engineExports(runtime)
    expect(names).toContain('defineBehavior')
    expect(names).toContain('PlatformerMotor')
    expect(behaviors).toContain('TopDownCharacter')
  })
  it('answers a missing engine import with the closest exports, and a behavior name with how to attach it', () => {
    const motor = explainMissingEngineImport('Import "TopDownMotor" will always be undefined because there is no matching export in "engine"', runtime)!
    expect(motor).toMatch(/Closest exports: .*Motor/)
    const behavior = explainMissingEngineImport('Import "TopDownCharacter" will always be undefined because there is no matching export in "engine"', runtime)!
    expect(behavior).toContain('is an engine behavior, not an export')
    expect(explainMissingEngineImport('Import "x" will always be undefined because there is no matching export in "./util.ts"', runtime)).toBeNull()
    expect(explainMissingEngineImport('Expected ";"', runtime)).toBeNull()
  })
})
