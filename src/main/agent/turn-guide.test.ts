import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildAgentSystemGuide } from '../../shared/agent-guide'
import { FILE_TOOLS } from './codex-files'
import { codexTools } from './codex-tools'
import { commandTool } from './commands'
import { packageTool } from './package-tool'
import { serviceTools } from './service-tools'
import { CODEX_TOOLS_GUIDE, projectNotes, SERVICE_TOOLS_GUIDE, turnGuides } from './turn-guide'

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'foliage-notes-')) })
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('what each AI is told', () => {
  const engine = buildAgentSystemGuide()
  it('gives both providers and their sub-agents the same engine guide and notes', () => {
    for (const provider of ['claude', 'codex'] as const) {
      const { main, helper } = turnGuides(provider, engine, ['EXPERIMENT', null])
      for (const text of [main, helper]) {
        expect(text).toContain(engine)
        expect(text).toContain('EXPERIMENT')
        expect(text.includes(CODEX_TOOLS_GUIDE)).toBe(provider === 'codex')
      }
      expect(main).toContain('## Sub-agents')
      expect(helper).toMatch(/^You are a sub-agent/)
      expect(helper).not.toContain('## Sub-agents')
    }
  })
  it('only points Codex to tools it has', () => {
    const names = new Set(codexTools(async () => ({}) as never).definitions.map((t) => t.name))
    const { signal } = new AbortController()
    const services = serviceTools({ servers: { pixellab: { type: 'http', url: 'http://127.0.0.1:9/' } }, verdict: () => null }, signal, (value) => value)
    for (const { name } of [commandTool(dir, signal), packageTool(dir, signal), ...services.programs.map((p) => p.tool)]) names.add(name)
    for (const name of Object.keys(FILE_TOOLS)) names.add(name)
    const named = [...`${CODEX_TOOLS_GUIDE}${SERVICE_TOOLS_GUIDE}`.matchAll(/`([a-z]+_[a-z_]+)`/g)].map((m) => m[1]!).filter((name) => !name.startsWith('mcp__'))
    expect(named).toEqual(expect.arrayContaining(Object.keys(FILE_TOOLS)))
    for (const name of named) expect(names).toContain(name)
  })
})

describe('the game’s own notes', () => {
  it('reads AGENTS.md once, with what CLAUDE.md adds', async () => {
    expect(await projectNotes(dir)).toBeNull()
    await writeFile(join(dir, 'AGENTS.md'), 'The hero is a fox.')
    await writeFile(join(dir, 'CLAUDE.md'), '@AGENTS.md\n')
    expect(await projectNotes(dir)).toContain('The hero is a fox.')
    expect(await projectNotes(dir)).not.toContain('CLAUDE.md')
    await writeFile(join(dir, 'CLAUDE.md'), '@AGENTS.md\n\nNever use red.')
    expect(await projectNotes(dir)).toContain('Never use red.')
  })
  it('leaves out a file too big to be notes', async () => {
    await writeFile(join(dir, 'AGENTS.md'), 'x'.repeat(40_000))
    expect(await projectNotes(dir)).toBeNull()
  })
})
