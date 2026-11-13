import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { mkdtemp, mkdir, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { needsApproval, physicallyInsideProject, ThreadPermissions } from './permissions'
import type { AgentEvent } from '../../shared/agent'

const cwd = resolve('project')
describe('permission policy', () => {
  it('asks for every edit/command in ask, never for engine or read tools', () => {
    for (const name of ['Read', 'Grep', 'Glob', 'mcp__engine__create_entity']) expect(needsApproval(name, {}, 'ask', cwd)).toBe(false)
    // Play mode only touches the in-editor game session (never files), like the other engine tools.
    for (const tool of ['check_game_code', 'list_behaviors', 'play_game', 'stop_game', 'get_game_state', 'send_game_input', 'capture_game']) {
      expect(needsApproval(`mcp__engine__${tool}`, {}, 'ask', cwd)).toBe(false)
    }
    for (const name of ['Write', 'Edit', 'Bash', 'PowerShell', 'mcp__external__unknown']) expect(needsApproval(name, {}, 'ask', cwd)).toBe(true)
    expect(needsApproval('Write', { file_path: 'file.txt' }, 'accept-edits', cwd)).toBe(false)
    expect(needsApproval('Write', { file_path: '../other/file.txt' }, 'accept-edits', cwd)).toBe(true)
    expect(needsApproval('Bash', { command: 'pwd' }, 'accept-edits', cwd)).toBe(true)
    expect(needsApproval('Bash', {}, 'auto', cwd)).toBe(false)
  })
  it('round-trips denial messages, remembers exact allow-always only in this thread', async () => {
    const events: AgentEvent[] = []
    const p = new ThreadPermissions('t', cwd, (e) => events.push(e))
    const controller = new AbortController()
    const options = { signal: controller.signal, toolUseID: 'call', requestId: 'r' }
    const pending = p.callback('ask', controller.signal)('Write', { file_path: 'a' }, options)
    await Promise.resolve()
    const e = events[0]
    if (e?.type !== 'permission-request') throw new Error('No permission event')
    p.respond({ requestId: e.requestId, decision: 'deny', message: 'Do not change that' })
    expect(await pending).toEqual({ behavior: 'deny', message: 'Do not change that' })
    const next = p.callback('ask', controller.signal)('Write', { file_path: 'a' }, options)
    await Promise.resolve()
    const request = events.at(-1)
    if (request?.type !== 'permission-request') throw new Error('No permission event')
    p.respond({ requestId: request.requestId, decision: 'allow-always' })
    expect(await next).toMatchObject({ behavior: 'allow' })
    expect(p.needsApproval('Write', { file_path: 'a' }, 'ask')).toBe(false)
    expect(p.needsApproval('Write', { file_path: 'b' }, 'ask')).toBe(true)
    expect(new ThreadPermissions('other', cwd, () => {}).needsApproval('Write', { file_path: 'a' }, 'ask')).toBe(true)
    expect(events.at(-1)).toMatchObject({ type: 'permission-resolved', decision: 'allow-always' })
  })
  it('denies pending approvals on abort/disposal and ignores stale responses', async () => {
    const events: AgentEvent[] = []
    const p = new ThreadPermissions('t', cwd, (e) => events.push(e))
    const c = new AbortController()
    const pending = p.callback('ask', c.signal)('Bash', {}, { signal: c.signal, toolUseID: 'a', requestId: 'r' })
    await Promise.resolve()
    c.abort()
    expect(await pending).toMatchObject({ behavior: 'deny' })
    expect(events.at(-1)).toMatchObject({ type: 'permission-resolved', decision: 'deny' })
    p.respond({ requestId: 'stale', decision: 'allow' })
    const d = new AbortController()
    const second = p.callback('ask', d.signal)('Bash', {}, { signal: d.signal, toolUseID: 'b', requestId: 'r' })
    await Promise.resolve()
    p.denyPending()
    expect(await second).toMatchObject({ behavior: 'deny' })
  })
  it('does not auto-approve accept-edits through an external junction/symlink', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'agent-permission-test-'))
    try {
      const project = join(temp, 'project')
      const outside = join(temp, 'outside')
      await mkdir(project)
      await mkdir(outside)
      await symlink(outside, join(project, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
      expect(await physicallyInsideProject('new/subdir/file.txt', project)).toBe(true)
      expect(await physicallyInsideProject('linked/file.txt', project)).toBe(false)
      const p = new ThreadPermissions('t', project, () => {})
      expect(await p.shouldAsk('Write', { file_path: 'linked/file.txt' }, 'accept-edits')).toBe(true)
      expect(await p.shouldAsk('Write', { file_path: 'new/file.txt' }, 'accept-edits')).toBe(false)
    } finally { await rm(temp, { recursive: true, force: true }) }
  })
})

