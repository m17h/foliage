import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { needsApproval } from './permissions'

// The composer's mode menu (renderer) says what "Ask first" asks about; it must match needsApproval (B21).
const composer = readFileSync(resolve(__dirname, '../../renderer/src/panels/agent/Composer.tsx'), 'utf8')
const askLine = composer.split('\n').find((l) => l.includes("value: 'ask'"))!

describe('"Ask first" says what actually asks', () => {
  it('engine tools never ask, files and commands do, and the label says so', () => {
    expect(needsApproval('mcp__engine__create_entity', {}, 'ask', '/p')).toBe(false)
    expect(needsApproval('Write', { file_path: '/p/a.ts' }, 'ask', '/p')).toBe(true)
    expect(needsApproval('Bash', { command: 'ls' }, 'ask', '/p')).toBe(true)
    expect(askLine).toContain("Foliage's own tools")
    expect(askLine).toContain("don't ask")
    expect(askLine).not.toMatch(/every file edit and command/)
  })
})
