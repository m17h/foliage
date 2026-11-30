import { describe, expect, it } from 'vitest'
import { needsApproval } from './permissions'

// What "Ask first" asks about (B21). The composer's menu wording that must match this is
// checked in the running app by the UI tests (scripts/ui-tests, "Undoes a scripted Claude reply").
describe('"Ask first" asks about files and commands only', () => {
  it('engine tools never ask, files and commands do', () => {
    expect(needsApproval('mcp__engine__create_entity', {}, 'ask', '/p')).toBe(false)
    expect(needsApproval('Write', { file_path: '/p/a.ts' }, 'ask', '/p')).toBe(true)
    expect(needsApproval('Bash', { command: 'ls' }, 'ask', '/p')).toBe(true)
  })
})
