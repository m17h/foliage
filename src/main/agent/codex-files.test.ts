import { writeFileSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent, AgentPermissionMode } from '../../shared/agent'
import { createEmptyScene, serializeScene } from '../../shared/scene'
import { addEntity, createEntity, updateEntity } from '../../shared/scene-ops'
import type { AgentConnections } from '../connections/agent-types'
import { heldBack } from '../project/file-event-hold'
import { writeTurn } from '../project/write-turn'
import { CodexFiles, matching, type FileReader } from './codex-files'
import { codexTools, type ToolAnswer } from './codex-tools'
import { CodexTurn } from './codex-turn'
import { FileWrites } from './file-writes'
import { AgentHost } from './host'
import { replyLedger } from './reply-ledger'
import { ScriptedCodex } from './scripted-codex'
import type { EngineInvoker } from './types'

const rename = vi.hoisted(() => vi.fn())
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  rename.mockImplementation(fs.rename)
  return { ...fs, rename }
})

let top = ''
let dir = ''
beforeEach(async () => {
  top = await mkdtemp(join(tmpdir(), 'foliage-codex-files-'))
  dir = join(top, 'game')
  await put('src/game.ts', 'const speed = 4\nexport const jump = 2\n')
})
afterEach(() => rm(top, { recursive: true, force: true, maxRetries: 3 }))
const put = async (path: string, text: string | Buffer) => {
  await mkdir(dirname(join(dir, path)), { recursive: true })
  await writeFile(join(dir, path), text)
}
const text = (path: string) => readFile(join(dir, path), 'utf8')
const village = (locked: boolean) => {
  let doc = addEntity(createEmptyScene('Village'), createEntity('box', { id: 'house', name: 'House' }))
  doc = addEntity(doc, createEntity('box', { id: 'tree', name: 'Tree' }))
  return locked ? updateEntity(doc, 'house', { components: { locked: true } as never }) : doc
}

function setup() {
  const stop = new AbortController()
  const deps = { ai: 'Codex' as const, notice: vi.fn(), clash: vi.fn<(path: string) => string | null>(() => null), wrote: vi.fn() }
  const trash = vi.fn((full: string) => rm(full))
  const files = new CodexFiles(dir, new FileWrites(dir, deps), stop.signal, trash)
  const user = (reader: FileReader = files.reader()) => {
    const { call } = codexTools(vi.fn() as unknown as EngineInvoker, reader.tools)
    return async (name: string, args: Record<string, unknown>) => {
      const answer = await call(name, args, new AbortController().signal, (p) => reader.check(name, p), 'call-1')
      return { ok: answer.success, text: answer.contentItems.map((x) => x.type === 'inputText' ? x.text : x.imageUrl).join('\n') }
    }
  }
  return { ...deps, trash, files, user, use: user(), stop }
}

describe('the game’s files for Codex', () => {
  it('finds, searches and reads', async () => {
    const { use } = setup()
    await put('src/behaviors/door.ts', 'export const open = true\n')
    await put('node_modules/three/index.ts', 'export const open = 1')
    await put('.git/config', 'token = secret-open')
    expect((await use('find_files', { pattern: '*.ts' })).text).toBe('src/behaviors/door.ts\nsrc/game.ts')
    expect((await use('find_files', { pattern: 'src/*.ts' })).text).toBe('src/game.ts')
    expect((await use('search_files', { pattern: 'OPEN\\s*=', ignore_case: true })).text).toBe('src/behaviors/door.ts:1: export const open = true')
    expect((await use('search_files', { pattern: 'a(', literal: true })).text).toBe('Nothing matches.')
    expect(await use('search_files', { pattern: 'a(' })).toMatchObject({ ok: false, text: expect.stringContaining('literal') })
    expect((await use('read_file', { file_path: 'src/game.ts', limit: 1 })).text).toBe('src/game.ts, lines 1-1 of 2. Go on with offset 2.\nconst speed = 4')
    expect(await use('read_file', { file_path: '.git/config' })).toMatchObject({ ok: false })
    await put('art/hero.png', Buffer.from([0x89, 0x50, 0]))
    expect((await use('read_file', { file_path: 'art/hero.png' })).text).toContain('data:image/png;base64,iVAA')
  })

  it('matches globs', () => {
    const hits = (glob: string) => matching(glob, ['a.ts', 'src/b.ts', 'src/deep/c.scene.json', 'src/d.tsx'])
    expect(hits('**/*')).toHaveLength(4)
    expect(hits('src/**/*.{ts,json}')).toEqual(['src/b.ts', 'src/deep/c.scene.json'])
    expect(hits('./src/**')).toHaveLength(3)
    expect(hits('?.ts')).toEqual(['a.ts', 'src/b.ts'])
    expect(hits('{a')).toEqual([])
  })

  it('ends a search that would never finish', async () => {
    await put('src/data.txt', 'a'.repeat(40) + '!')
    const started = Date.now()
    expect(await setup().use('search_files', { pattern: '^(a+)+$' })).toMatchObject({ ok: false, text: expect.stringContaining('too long') })
    await put(`src/${'a'.repeat(37)}`, '')
    expect(await setup().use('find_files', { pattern: '*?*?*?*?*?*?*?*?*?*?*?*?z' })).toMatchObject({ ok: false, text: expect.stringContaining('too long') })
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it('creates, edits and deletes, records each, and leaves no temporary files', async () => {
    const { use, wrote, trash } = setup()
    expect(await use('write_file', { file_path: 'src/behaviors/door.ts', content: 'let open = false\n' })).toMatchObject({ ok: true, text: 'Created src/behaviors/door.ts (1 line).' })
    expect(await use('edit_file', { file_path: './src/behaviors/../game.ts', edits: [{ old_string: '= 4', new_string: '= 9' }, { old_string: 'jump = 2', new_string: 'jump = 3' }] })).toMatchObject({ ok: true })
    expect(await text('src/game.ts')).toBe('const speed = 9\nexport const jump = 3\n')
    expect(await use('delete_file', { file_path: 'src/behaviors/door.ts' })).toMatchObject({ ok: true })
    expect(trash).toHaveBeenCalledOnce()
    expect(wrote.mock.calls.map(([path, call]) => [path, call.name, call.id])).toEqual([['src/behaviors/door.ts', 'Write', 'call-1'], ['src/game.ts', 'MultiEdit', 'call-1'], ['src/behaviors/door.ts', 'Delete', 'call-1']])
    expect(await readdir(join(dir, 'src', 'behaviors'))).toEqual([])
  })

  it('changes nothing when one edit doesn’t fit', async () => {
    const { use, wrote } = setup()
    const before = await text('src/game.ts')
    expect((await use('edit_file', { file_path: 'src/game.ts', edits: [{ old_string: '= 4', new_string: '= 9' }, { old_string: 'gone', new_string: '' }] })).text).toContain('Edit 2: old_string is not in src/game.ts')
    expect((await use('edit_file', { file_path: 'src/game.ts', edits: [{ old_string: 'const', new_string: 'let' }] })).text).toContain('more than once')
    expect((await use('edit_file', { file_path: 'src/none.ts', edits: [{ old_string: 'a', new_string: 'b' }] })).ok).toBe(false)
    expect(await text('src/game.ts')).toBe(before)
    expect(wrote).not.toHaveBeenCalled()
  })

  it('never replaces a version it has not read whole', async () => {
    const { use, user } = setup()
    const write = (who = use) => who('write_file', { file_path: 'src/game.ts', content: 'new\n' })
    expect(await write()).toMatchObject({ ok: false, text: expect.stringContaining('Read all of it first') })
    await use('read_file', { file_path: 'src/game.ts', limit: 1 })
    expect((await write()).text).toContain('only the first 1 line ')
    await use('read_file', { file_path: 'src/game.ts', offset: 2 })
    // What one AI read, another has not.
    expect((await write(user())).ok).toBe(false)
    await put('src/game.ts', 'const speed = 7 // mine\n')
    expect((await write()).text).toContain('changed since you read it')
    expect(await text('src/game.ts')).toBe('const speed = 7 // mine\n')
    await use('read_file', { file_path: 'src/game.ts' })
    expect((await write()).ok).toBe(true)
    // Its own last version is known.
    expect((await use('write_file', { file_path: 'src/game.ts', content: 'newer\n' })).ok).toBe(true)
  })

  it('works the change out again when the user saves at the last moment', async () => {
    const { use, clash } = setup()
    let saved = false
    // `clash` is asked once for the check and once right before the write.
    clash.mockImplementation(() => {
      if (clash.mock.calls.length === 2 && !saved) { saved = true; writeFileSync(join(dir, 'src/game.ts'), 'const speed = 4\nexport const jump = 99\n') }
      return null
    })
    expect((await use('edit_file', { file_path: 'src/game.ts', edits: [{ old_string: 'speed = 4', new_string: 'speed = 5' }] })).ok).toBe(true)
    expect(await text('src/game.ts')).toBe('const speed = 5\nexport const jump = 99\n')
  })

  it('loses no change when two conversations, or the editor, write the same file at once', async () => {
    await put('src/both.ts', 'a0 b0 c0\n')
    const [one, two] = [setup(), setup()]
    for (let round = 0; round < 20; round++) {
      const edit = (who: typeof one, letter: string) => who.use('edit_file', { file_path: 'src/both.ts', edits: [{ old_string: `${letter}${round}`, new_string: `${letter}${round + 1}` }] })
      // The editor saves in its turn too (project/service.ts).
      const editor = async () => {
        const release = await writeTurn(join(dir, 'src/both.ts'))
        try { writeFileSync(join(dir, 'src/both.ts'), (await text('src/both.ts')).replace(`c${round}`, `c${round + 1}`)) } finally { release() }
      }
      const [a, b] = await Promise.all([edit(one, 'a'), edit(two, 'b'), editor()])
      expect([a!.ok, b!.ok]).toEqual([true, true])
    }
    expect(await text('src/both.ts')).toBe('a20 b20 c20\n')
  })

  it('looks again before every try when the file is in use', async () => {
    const { use } = setup()
    rename.mockImplementationOnce(async () => {
      writeFileSync(join(dir, 'src/game.ts'), 'const speed = 4 // the user saved\n')
      throw Object.assign(Error('busy'), { code: 'EBUSY' })
    })
    const answer = await use('edit_file', { file_path: 'src/game.ts', edits: [{ old_string: '= 4', new_string: '= 5' }] })
    // Windows tries again (with the user's text in it); elsewhere the error is said.
    expect(await text('src/game.ts')).toBe(answer.ok ? 'const speed = 5 // the user saved\n' : 'const speed = 4 // the user saved\n')
    expect(answer.ok).toBe(process.platform === 'win32')
  })

  it('changes files in folders named like build output, but not what Undo can\'t bring back', async () => {
    const { use, wrote } = setup()
    await put('src/target/enemy.ts', 'mine')
    expect(await use('edit_file', { file_path: 'src/target/enemy.ts', edits: [{ old_string: 'mine', new_string: 'x' }] })).toMatchObject({ ok: true })
    expect((await use('write_file', { file_path: 'dist/new.ts', content: 'x' })).ok).toBe(true)
    expect((await use('delete_file', { file_path: 'src/target/enemy.ts' })).ok).toBe(true)
    expect(wrote).toHaveBeenCalledTimes(3)
    expect(await use('write_file', { file_path: 'tools/.cache/a.txt', content: 'x' })).toMatchObject({ ok: false, text: expect.stringContaining('Undo could not bring it back') })
    expect(wrote).toHaveBeenCalledTimes(3)
  })

  it('refuses edits that would grow a file without end, and read-only files', async () => {
    const { use } = setup()
    await put('src/a.txt', 'a')
    expect(await use('edit_file', { file_path: 'src/a.txt', edits: Array.from({ length: 50 }, () => ({ old_string: 'a', new_string: 'aa', replace_all: true })) })).toMatchObject({ ok: false, text: expect.stringContaining('too big') })
    await chmod(join(dir, 'src/a.txt'), 0o444)
    expect(await use('edit_file', { file_path: 'src/a.txt', edits: [{ old_string: 'a', new_string: 'b' }] })).toMatchObject({ ok: false, text: expect.stringContaining('read-only') })
    expect(await text('src/a.txt')).toBe('a')
    await chmod(join(dir, 'src/a.txt'), 0o666)
  })

  it('deletes a big file without reading it', async () => {
    const { use, trash } = setup()
    await put('big.bin', Buffer.alloc(11 * 1024 * 1024))
    expect((await use('read_file', { file_path: 'big.bin' })).text).toContain('too big')
    expect((await use('delete_file', { file_path: 'big.bin' })).ok).toBe(true)
    expect(trash).toHaveBeenCalledOnce()
  })

  it.skipIf(process.platform === 'win32')('keeps a script runnable', async () => {
    await put('run.sh', 'a')
    await chmod(join(dir, 'run.sh'), 0o755)
    await setup().use('edit_file', { file_path: 'run.sh', edits: [{ old_string: 'a', new_string: 'b' }] })
    expect((await stat(join(dir, 'run.sh'))).mode & 0o777).toBe(0o755)
  })

  it('keeps Windows line endings', async () => {
    const { use } = setup()
    await put('src/win.ts', 'a\r\nb\r\nc\r\n')
    expect((await use('read_file', { file_path: 'src/win.ts' })).text).not.toContain('\r')
    expect((await use('edit_file', { file_path: 'src/win.ts', edits: [{ old_string: 'a\nb', new_string: 'x\ny\nz' }] })).ok).toBe(true)
    expect(await text('src/win.ts')).toBe('x\r\ny\r\nz\r\nc\r\n')
  })

  it('stays inside the game, also through links and other spellings', async () => {
    const { use, wrote } = setup()
    await writeFile(join(top, 'private.txt'), 'SECRET')
    await mkdir(join(top, 'elsewhere'))
    await writeFile(join(top, 'elsewhere', 'a.ts'), 'SECRET')
    await symlink(join(top, 'elsewhere'), join(dir, 'linked'), 'junction')
    await put('.git/config', 'x')
    for (const file_path of ['../private.txt', join(top, 'private.txt'), 'linked/a.ts', 'src/../../private.txt', '.git/config', '.GIT/config', 'src/game.ts:hidden', 'src\0']) {
      const read = await use('read_file', { file_path })
      expect([file_path, read.ok]).toEqual([file_path, false])
      expect(read.text).not.toContain('SECRET')
      expect([file_path, (await use('write_file', { file_path, content: 'x' })).ok]).toEqual([file_path, false])
      expect((await use('delete_file', { file_path })).ok).toBe(false)
    }
    for (const file_path of ['linked/new.ts', '.git/hooks/pre-commit', 'node_modules/a.js', '.claude/settings.json', '.vscode/tasks.json', '.foliage/x.json', 'src/new.ts.', 'src/con.ts', 'src/a:b.ts', 'src']) {
      expect([file_path, (await use('write_file', { file_path, content: 'x' })).ok]).toEqual([file_path, false])
    }
    expect((await use('search_files', { pattern: 'SECRET' })).text).toBe('Nothing matches.')
    expect(await readFile(join(top, 'private.txt'), 'utf8')).toBe('SECRET')
    expect(wrote).not.toHaveBeenCalled()
  })

  it('keeps what the user locked, however the scene is named or removed', async () => {
    const { use, clash } = setup()
    const scene = 'scenes/village.scene.json'
    const before = serializeScene(village(true))
    await put(scene, before)
    await symlink(join(dir, 'scenes'), join(dir, 'other'), 'junction')
    for (const file_path of [scene, 'other/village.scene.json', ...(process.platform === 'win32' ? ['SCENES/Village.Scene.json'] : [])]) {
      await use('read_file', { file_path })
      expect([file_path, (await use('edit_file', { file_path, edits: [{ old_string: '"name": "House"', new_string: '"name": "Barn"' }] })).text]).toEqual([file_path, expect.stringContaining('change "House" (locked by the user)')])
      expect((await use('write_file', { file_path, content: serializeScene(village(false)) })).text).toContain('locked by the user')
      expect((await use('delete_file', { file_path })).text).toContain('locked by the user')
    }
    expect((await use('write_file', { file_path: `${scene}.`, content: '{}' })).ok).toBe(false)
    expect(await text(scene)).toBe(before)
    expect(clash).not.toHaveBeenCalled()
    expect((await use('edit_file', { file_path: scene, edits: [{ old_string: '"name": "Tree"', new_string: '"name": "Oak"' }] })).ok).toBe(true)
    expect(await text(scene)).toContain('"House"')
    // The editor hears of the scene again.
    expect(heldBack({ type: 'change', path: scene } as never, vi.fn())).toBe(false)
  })

  it('says what the editor cannot read in a file right after it is written', async () => {
    const answer = await setup().use('write_file', { file_path: 'scenes/new.scene.json', content: '{ "entities": [' })
    expect(answer.ok).toBe(true)
    expect(answer.text).toMatch(/Created scenes\/new\.scene\.json[^]+scene/i)
  })

  it('holds a file another conversation is working on, and changes nothing once stopped', async () => {
    const { use, clash, stop } = setup()
    const edit = () => use('edit_file', { file_path: 'src/game.ts', edits: [{ old_string: '= 4', new_string: '= 5' }] })
    clash.mockReturnValueOnce('Not done yet: busy')
    expect(await edit()).toEqual({ ok: false, text: 'Not done yet: busy' })
    stop.abort()
    expect((await edit()).text).toBe('Reply stopped.')
    expect(await text('src/game.ts')).toContain('= 4')
  })

  it('makes changes from several sub-agents one after the other, losing none', async () => {
    const { user } = setup()
    await put('src/list.ts', Array.from({ length: 12 }, (_, i) => `const v${i}x = 0\n`).join(''))
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => user()('edit_file', { file_path: 'src/list.ts', edits: [{ old_string: `v${i}x = 0`, new_string: `v${i}x = 1` }] })))
    expect(all.every((a) => a.ok)).toBe(true)
    expect(await text('src/list.ts')).not.toContain('= 0')
  })
})

describe('files in a Codex reply', () => {
  const hosts: AgentHost[] = []
  afterEach(() => Promise.all(hosts.splice(0).map((h) => h.shutdown())))
  async function reply(mode: AgentPermissionMode, calls: [string, unknown][], options: { helper?: ConstructorParameters<typeof ScriptedCodex>[1]; connections?: AgentConnections; answer?: 'allow' | 'deny' } = {}) {
    const events: AgentEvent[] = []
    const peer = new ScriptedCodex(calls, options.helper)
    const host: AgentHost = new AgentHost({
      connections: options.connections, invokeEngine: vi.fn().mockResolvedValue({}) as EngineInvoker, getProjectDir: () => dir, checkpoints: { create: async () => 'cp' },
      emit: (e) => {
        events.push(e)
        if (e.type === 'permission-request' && options.answer) queueMicrotask(() => host.respondPermission({ requestId: e.requestId, decision: options.answer! }))
      },
    })
    hosts.push(host)
    host.scriptCodexTurn(() => peer)
    await host.send({ provider: 'codex', threadId: 'chat', text: 'Add a door', permissionMode: mode, model: null, context: null })
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('turn-finished'), 10_000)
    const started = events.find((e) => e.type === 'turn-started')!
    return { host, events, peer, asked: events.filter((e) => e.type === 'permission-request'), actions: replyLedger.actions((started as { turnId: string }).turnId) }
  }
  const door: [string, unknown] = ['write_file', { file_path: 'src/behaviors/door.ts', content: 'export const open = true\n' }]
  const said = (answer: ToolAnswer | undefined) => answer?.contentItems.map((x) => x.type === 'inputText' ? x.text : '').join('\n')

  it('asks before a change in Ask first, shown as Claude’s are, and records it for Undo', async () => {
    const { asked, events, actions } = await reply('ask', [['read_file', { file_path: 'src/game.ts' }], door], { answer: 'allow' })
    expect(asked).toMatchObject([{ name: 'Write', kind: 'edit', title: 'Write src/behaviors/door.ts', input: door[1] }])
    expect(events.filter((e) => e.type === 'tool-started').map((e) => e.title)).toEqual(['Read src/game.ts', 'Write src/behaviors/door.ts'])
    expect(await text('src/behaviors/door.ts')).toContain('open')
    expect(actions).toMatchObject([{ kind: 'file', tool: 'Write', files: ['src/behaviors/door.ts'], id: asked[0]!.type === 'permission-request' ? asked[0]!.toolCallId : '' }])
  })

  it('writes nothing when the user says no, and doesn’t ask about a change that can’t be made', async () => {
    await reply('ask', [door], { answer: 'deny' })
    expect(await readdir(join(dir, 'src'))).toEqual(['game.ts'])
    const { asked, peer } = await reply('ask', [['write_file', { file_path: 'src/game.ts', content: 'gone' }]], { answer: 'allow' })
    expect(asked).toEqual([])
    expect(said(peer.answers[0])).toContain('Read all of it first')
  })

  it('edits without asking in Edit automatically, but still asks to delete', async () => {
    expect((await reply('accept-edits', [door])).asked).toEqual([])
    expect((await reply('accept-edits', [['delete_file', { file_path: 'src/behaviors/door.ts' }]], { answer: 'deny' })).asked).toMatchObject([{ name: 'Delete', kind: 'edit', title: 'Delete src/behaviors/door.ts' }])
    expect(await text('src/behaviors/door.ts')).toContain('open')
  })

  it('gives sub-agents the same file tools and asks for them too', async () => {
    const helper = { calls: [door] }
    const parts: [string, unknown] = ['run_sub_agents', { agents: [{ title: 'Door', task: 'Write the door' }] }]
    const { asked, actions } = await reply('ask', [parts], { helper, answer: 'allow' })
    expect(asked.map((e) => e.type === 'permission-request' && e.name)).toEqual(['Agent', 'Write'])
    expect(actions).toMatchObject([{ kind: 'file', files: ['src/behaviors/door.ts'] }])
  })

  it('makes 3D models with the same question and records what they changed', async () => {
    const connections: AgentConnections = { redact: (v) => v, forTurn: async () => ({
      servers: {}, guide: 'HOW_TO_MODEL',
      tools: [{ name: 'run_blender', description: 'x', inputSchema: {}, handler: async () => { await put('assets/models/tree.glb', 'glb'); return { content: [{ type: 'text', text: 'Made it' }] } } }] as never,
      verdict: (name) => name === 'mcp__engine__run_blender' ? { action: 'ask', grantKey: 'blender:run', notice: { connection: 'blender', service: 'Blender', action: 'Tree', subject: null, spends: false, changesLibrary: false, estimate: null } } : null,
    }) }
    const { asked, actions, peer } = await reply('ask', [['run_blender', {}]], { connections, answer: 'allow' })
    expect(asked).toHaveLength(1)
    expect(said(peer.answers[0])).toBe('Made it')
    expect(JSON.stringify(peer.requests)).toContain('HOW_TO_MODEL')
    expect(actions).toContainEqual(expect.objectContaining({ kind: 'tool', files: ['assets/models/tree.glb'] }))
  })

  it('starts an older conversation again when it lacks tools, told what was said', async () => {
    const turn = async (sessionTools?: string, peer = new ScriptedCodex([])) => {
      const events: AgentEvent[] = []
      await new CodexTurn(peer, {
        cwd: dir, session: peer.threadId, sessionTools, recap: 'WHAT_WAS_SAID', prompt: 'Go on', instructions: '', helperInstructions: '', signal: new AbortController().signal,
        invoke: vi.fn() as unknown as EngineInvoker, emit: (e) => events.push(e),
        request: { provider: 'codex', threadId: 'chat', text: 'Go on', permissionMode: 'ask', model: null, context: null },
      }).run()
      const session = events.find((e) => e.type === 'session')
      return { methods: peer.requests.map((r) => r.method), prompt: JSON.stringify(peer.requests.find((r) => r.method === 'turn/start')?.params.input), tools: session?.type === 'session' ? session.tools : undefined }
    }
    const old = await turn()
    expect(old.methods).toContain('thread/start')
    expect(old.prompt).toContain('WHAT_WAS_SAID\\n\\nGo on')
    // The fresh thread counts only once it was told: a first message that fails leaves the old one to be recapped again.
    const failing = new ScriptedCodex([])
    const ask = failing.request.bind(failing)
    failing.request = async (method, params) => { if (method === 'turn/start') throw Error('limit'); return ask(method, params) }
    expect((await turn(undefined, failing)).tools).toBeUndefined()
    const same = await turn(old.tools)
    expect(same.methods).toContain('thread/resume')
    expect(same.prompt).not.toContain('WHAT_WAS_SAID')
  })
})
