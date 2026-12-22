import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { AgentEvent } from '../../shared/agent'
import { blenderToolTitle } from '../../shared/blender'
import type { ProgramStatus } from '../../shared/connections'
import { ThreadPermissions } from '../agent/permissions'
import { toolLabel } from '../agent/mapping'
import { blenderGuide } from './guide'
import { BLENDER_REFERENCE } from './reference'
import type { BlenderRunResult } from './run'
import { blenderSchema, blenderTurn, blenderVerdict, describeRun, MAX_PURPOSE, toRequest } from './tool'

const found: ProgramStatus = {
  id: 'blender', state: 'found', install: { path: 'C:\\B\\blender.exe', version: '4.5.3 LTS', parts: [4, 5, 3], source: 'registry' },
  problem: null, choice: null, candidates: [], enabled: true, askBeforeRunning: false, checkedAt: 1,
}
const missing: ProgramStatus = { ...found, state: 'not-found', install: null, problem: 'Blender isn’t installed (or not where the engine looks). Install Blender 4.2 or newer from blender.org; the engine finds it by itself.' }
const runner = { run: async () => { throw new Error('not in this test') } }
const input = { purpose: 'Make sword.glb', script_path: 'assets/models/sword.blender.py', script: 'foliage.box()\nfoliage.export_glb()' }

describe('a long purpose', () => {
  it('is shortened at a word, never refused', () => {
    const purpose = 'Make the ruined watchtower with a collapsed roof, ivy on its north wall, loose stones around the base and a banner pole that still stands'
    const parsed = z.object(blenderSchema).parse({ ...input, purpose })
    const shown = toRequest(parsed).purpose
    expect(shown.length).toBeLessThanOrEqual(MAX_PURPOSE)
    expect(shown.endsWith('…')).toBe(true)
    expect(purpose.startsWith(shown.slice(0, -1) + ' ') || purpose.startsWith(shown.slice(0, -1) + ',')).toBe(true)
    expect(toRequest(z.object(blenderSchema).parse(input)).purpose).toBe('Make sword.glb')
  })
})

describe('consent', () => {
  it('never asks in Edit automatically or Full auto by default; Ask first always asks; the setting turns asking back on in Edit automatically', () => {
    expect(blenderVerdict('mcp__engine__run_blender', input, 'auto', found)).toEqual({ action: 'allow' })
    expect(blenderVerdict('mcp__engine__run_blender', input, 'accept-edits', found)).toEqual({ action: 'allow' })
    expect(blenderVerdict('mcp__engine__run_blender', input, 'ask', found)).toMatchObject({ action: 'ask', grantKey: 'blender:run' })
    const asking = { ...found, askBeforeRunning: true }
    expect(blenderVerdict('mcp__engine__run_blender', input, 'accept-edits', asking)).toMatchObject({ action: 'ask', grantKey: 'blender:run' })
    expect(blenderVerdict('mcp__engine__run_blender', input, 'ask', asking)).toMatchObject({ action: 'ask' })
    expect(blenderVerdict('mcp__engine__run_blender', input, 'auto', asking)).toEqual({ action: 'allow' })
    expect(blenderVerdict('mcp__engine__blender_reference', {}, 'ask', found)).toBeNull()
    expect(blenderVerdict('mcp__engine__run_blender', input, 'auto', missing)).toMatchObject({ action: 'deny' })
  })
  it('shows what runs and the script on the consent card', () => {
    const verdict = blenderVerdict('mcp__engine__run_blender', { ...input, imports: ['assets/models/base.glb'] }, 'ask', found)
    if (verdict?.action !== 'ask') throw new Error('expected ask')
    expect(verdict.notice).toMatchObject({ connection: 'blender', service: 'Blender', action: 'Make sword.glb', spends: false,
      program: { runs: 'Blender 4.5.3 LTS', scriptPath: 'assets/models/sword.blender.py', script: input.script, inputs: ['assets/models/base.glb'] } })
  })
  it('“Allow for this conversation” covers every later Blender run in the thread', async () => {
    const events: AgentEvent[] = []
    const permissions = new ThreadPermissions('t', resolve('project'), (e) => events.push(e))
    const controller = new AbortController()
    const verdict = (name: string, i: unknown) => blenderVerdict(name, i, 'accept-edits', { ...found, askBeforeRunning: true })
    const callback = permissions.callback('accept-edits', controller.signal, verdict)
    const first = callback('mcp__engine__run_blender', input, { signal: controller.signal, toolUseID: 'a', requestId: 'r' } as never)
    await new Promise((r) => setImmediate(r))
    const request = events.find((e) => e.type === 'permission-request')
    if (request?.type !== 'permission-request') throw new Error('no request')
    expect(request.connection?.program?.scriptPath).toBe('assets/models/sword.blender.py')
    expect(request.title).toBe('3D model · Make sword.glb')
    permissions.respond({ requestId: request.requestId, decision: 'allow-always' })
    expect(await first).toMatchObject({ behavior: 'allow' })
    expect(permissions.granted('blender:run')).toBe(true)
    const second = await callback('mcp__engine__run_blender', { ...input, purpose: 'Longer blade', script: 'other' }, { signal: controller.signal, toolUseID: 'b', requestId: 'r2' } as never)
    expect(second).toMatchObject({ behavior: 'allow' })
    expect(events.filter((e) => e.type === 'permission-request')).toHaveLength(1)
  })
})

describe('what the agent is told', () => {
  it('found: a few lines with the version, the tool, the conventions; tools offered', () => {
    const guide = blenderGuide(found)
    expect(guide).toMatch(/Foliage's 3D tools \(Blender 4\.5\.3 LTS\) are set up for you/)
    expect(guide).toMatch(/mcp__engine__run_blender/)
    expect(guide).toMatch(/assets\/models\/<name>\.blender\.py/)
    expect(guide).toMatch(/Never look for Blender/)
    expect(guide.length).toBeLessThan(1200)
    expect(blenderTurn(found, 'ask', runner, undefined).tools.map((t) => t.name)).toEqual(['run_blender', 'blender_reference'])
  })
  it('not found: don’t try, what to tell the user, no tools', () => {
    const guide = blenderGuide(missing)
    expect(guide).toMatch(/don't try, and don't look for it/)
    expect(guide).toMatch(/blender\.org and Foliage will find it by itself/)
    expect(guide).not.toMatch(/run_blender/)
    expect(blenderTurn(missing, 'auto', runner, undefined).tools).toEqual([])
  })
  it('turned off by the user', () => {
    expect(blenderGuide({ ...found, enabled: false })).toMatch(/turned off 3D models for you/)
    expect(blenderTurn({ ...found, enabled: false }, 'auto', runner, undefined).tools).toEqual([])
  })
  it('the reference documents every public helper function', async () => {
    const { readFile } = await import('node:fs/promises')
    const source = await readFile(resolve(__dirname, 'python/foliage.py'), 'utf8')
    const publicFunctions = [...source.matchAll(/^def ([a-z]\w*)\(/gm)].map((m) => m[1]!).filter((n) => !['rgb', 'path'].includes(n))
    for (const name of publicFunctions) expect(BLENDER_REFERENCE, name).toContain(`foliage.${name}`)
  })
})

describe('chat rows and results', () => {
  it('titles the tool row plainly', () => {
    expect(blenderToolTitle(input)).toBe('3D model · Make sword.glb')
    expect(blenderToolTitle({ script_path: 'assets/models/tree.blender.py' })).toBe('3D model · Make tree.glb')
    expect(toolLabel('mcp__engine__run_blender', { purpose: 'longer blade' }, resolve('p'))).toEqual({ kind: 'engine', title: '3D model · Longer blade' })
  })
  it('describes a run with facts the agent can check', () => {
    const result: BlenderRunResult = {
      ok: true, summary: 'Made assets/models/sword.glb.', error: null, log: 'built', warnings: ['The model is 120.0 m across.'], blocked: [],
      files: { created: ['assets/models/sword.glb'], replaced: [], removed: [], unexpected: [] }, exports: ['assets/models/sword.glb'], saved: [],
      models: [{ facts: { path: 'assets/models/sword.glb', size: [0.1, 1.05, 0.04], base: 0, center: [0, 0], triangles: 320, vertices: 200, meshes: 1,
        materials: [{ name: 'Steel', color: '#c0c4c8', metallic: 1 }], textures: 0, bones: 0, clips: [], fileBytes: 20480 },
      previews: [{ kind: 'views', label: 'top row: front, side (its left); bottom row: back, three-quarter', file: 'x.png' }] }],
      stopped: null, launchFailed: false, timing: { totalMs: 2100, startupMs: 300, scriptMs: 400, previewMs: 1200 }, blender: '4.5.3 LTS', scriptPath: 'assets/models/sword.blender.py', runDir: null,
    }
    const text = describeRun(result)
    expect(text).toMatch(/^Made assets\/models\/sword\.glb\.\nBlender 4\.5\.3 LTS · 2\.1 s in all \(start 0\.3 s, script 0\.4 s, previews 1\.2 s\)\./)
    expect(text).toMatch(/0\.1 × 1\.05 × 0\.04 m \(width × height × depth\), base at 0 m, 320 triangles, 1 mesh, materials: Steel #c0c4c8 metal 1, 0 bones, clips: none, 20 KB/)
    expect(text).toMatch(/Warnings:\n- The model is 120\.0 m across\./)
    expect(text).toMatch(/Images below, in order: 1\) assets\/models\/sword\.glb \(top row/)
  })
})

describe('what the agent is told when Blender is broken', () => {
  it('says what is wrong, not to install it again', () => {
    const broken: ProgramStatus = { ...found, state: 'broken', install: null, problem: 'Blender was found but doesn’t start: it stopped with error code 3221225781. Reinstall Blender, or choose a working installation.' }
    const guide = blenderGuide(broken)
    expect(guide).toMatch(/installed, but not usable/)
    expect(guide).toMatch(/don't try to run it or fix it yourself/)
    expect(guide).not.toMatch(/install Blender 4\.2/)
  })
})

describe('Foliage’s own 3D tools, not downloaded yet', () => {
  const builtIn = { state: 'absent' as const, version: '5.2.5 LTS', downloadBytes: 405_726_688, receivedBytes: 0, diskBytes: 688_000_000, error: null }
  const notYet: ProgramStatus = { ...missing, problem: 'Foliage’s 3D tools aren’t downloaded yet (about 390 MB, once).', builtIn }

  it('tells Claude they are built in, that the first call asks, and offers the tools', () => {
    const guide = blenderGuide(notYet)
    expect(guide).toMatch(/built in, not downloaded yet/)
    expect(guide).toMatch(/first call asks the user to download them \(about 390 MB, once\)/)
    expect(guide).toMatch(/Never ask the user to install anything/)
    expect(guide).not.toMatch(/blender\.org/)
    expect(guide.length).toBeLessThan(1800)
    expect(blenderTurn(notYet, 'auto', runner, undefined).tools.map((t) => t.name)).toEqual(['run_blender', 'blender_reference'])
    expect(blenderGuide({ ...notYet, builtIn: { ...builtIn, state: 'downloading' } })).toMatch(/downloading now[\s\S]*the call waits for them/)
  })

  it('asks once before downloading, in every mode; a download already on its way just waits', () => {
    for (const mode of ['auto', 'accept-edits', 'ask'] as const) {
      const verdict = blenderVerdict('mcp__engine__run_blender', input, mode, notYet)
      expect(verdict).toMatchObject({ action: 'ask', grantKey: 'blender:download', decline: { key: 'blender:download' } })
      if (verdict?.action !== 'ask') throw new Error('expected ask')
      expect(verdict.notice.download).toEqual({ purpose: 'model', subject: 'sword.glb', bytes: 405_726_688, diskBytes: 688_000_000, receivedBytes: 0, problem: null })
    }
    expect(blenderVerdict('mcp__engine__run_blender', input, 'ask', { ...notYet, builtIn: { ...builtIn, state: 'downloading' } })).toEqual({ action: 'allow' })
    const failed = blenderVerdict('mcp__engine__run_blender', input, 'auto', { ...notYet, builtIn: { ...builtIn, state: 'failed', error: 'No internet.' } })
    expect(failed?.action === 'ask' && failed.notice.download?.problem).toBe('No internet.')
    expect(blenderVerdict('mcp__engine__run_blender', input, 'auto', { ...notYet, enabled: false })).toMatchObject({ action: 'deny' })
  })

  it('opening an FBX asks too, only when it still needs converting; the switch doesn’t stop conversions', () => {
    const fbx = { path: 'assets/hero.fbx' }
    expect(blenderVerdict('mcp__engine__describe_model', fbx, 'auto', notYet)).toMatchObject({ action: 'ask', notice: { download: { purpose: 'convert', subject: 'hero.fbx' } } })
    expect(blenderVerdict('mcp__engine__describe_model', fbx, 'auto', notYet, { needsConversion: () => false })).toBeNull()
    expect(blenderVerdict('mcp__engine__describe_model', { path: 'assets/hero.glb' }, 'auto', notYet)).toBeNull()
    expect(blenderVerdict('mcp__engine__describe_model', fbx, 'auto', found)).toBeNull()
    expect(blenderVerdict('mcp__engine__describe_model', fbx, 'auto', { ...notYet, enabled: false })).toBeNull()
  })

  it('“Get them” starts the download and lets the call wait; “Not now” holds for the rest of the conversation', async () => {
    const events: AgentEvent[] = []
    const permissions = new ThreadPermissions('t', resolve('project'), (e) => events.push(e))
    const controller = new AbortController()
    let downloads = 0
    const verdict = (name: string, i: unknown) => blenderVerdict(name, i, 'auto', notYet, { download: () => { downloads++ } })
    const callback = permissions.callback('auto', controller.signal, verdict)
    const options = (id: string) => ({ signal: controller.signal, toolUseID: id, requestId: id } as never)
    const answer = async (decision: 'allow' | 'deny', to = permissions) => {
      await new Promise((r) => setImmediate(r))
      const request = events.filter((e) => e.type === 'permission-request').at(-1)
      if (request?.type !== 'permission-request') throw new Error('no request')
      to.respond({ requestId: request.requestId, decision })
      return request
    }
    const yes = callback('mcp__engine__run_blender', input, options('a'))
    const request = await answer('allow')
    expect(request.connection?.download?.purpose).toBe('model')
    expect(await yes).toMatchObject({ behavior: 'allow' })
    expect(downloads).toBe(1)

    // Another conversation says no: it is told plainly and never asked again.
    const other = new ThreadPermissions('u', resolve('project'), (e) => events.push(e))
    const otherCallback = other.callback('auto', controller.signal, verdict)
    const no = otherCallback('mcp__engine__run_blender', input, options('b'))
    await answer('deny', other)
    expect(await no).toMatchObject({ behavior: 'deny', message: expect.stringMatching(/chose not to download Foliage's 3D tools now[\s\S]*use the engine's own shapes/) })
    const asked = events.filter((e) => e.type === 'permission-request').length
    expect(await otherCallback('mcp__engine__describe_model', { path: 'assets/hero.fbx' }, options('c'))).toMatchObject({ behavior: 'deny', message: expect.stringMatching(/hero\.fbx can't be converted/) })
    expect(other.declined(verdict('mcp__engine__run_blender', input))).toMatch(/chose not to download/)
    expect(events.filter((e) => e.type === 'permission-request').length).toBe(asked)
    expect(downloads).toBe(1)
  })
})
