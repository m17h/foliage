import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { EditorHosts } from './hosts'

vi.mock('../engine-rpc', () => ({ ROUTED_TO_WINDOW: Symbol('window') }))

// Exercise real delayed startup and queueing with a tiny stand-in for Electron.
// Each child reports which folder would receive the next engine operation.
const script = String.raw`
  const socket = require('node:net').connect(process.env.FOLIAGE_EDITOR_HOST)
  let dir = null
  const send = data => socket.write(JSON.stringify(data) + '\n')
  socket.on('connect', () => send({ ready: true }))
  require('node:readline').createInterface({ input: socket }).on('line', line => {
    const { id, type, path } = JSON.parse(line)
    if (type === 'quit') return socket.end()
    if (type === 'close') dir = null
    if (type === 'open') {
      if (dir) return send({ id, ok: false, error: 'Already open' })
      dir = path
    }
    send({ id, ok: true, value: { dir, pid: process.pid } })
  })
`

it('reserves separate editors during startup and shares one for concurrent calls to the same folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'foliage-host-test-'))
  const hosts = new EditorHosts({
    shownDir: () => root, working: () => false, dataDir: () => root,
    command: () => ({ file: process.execPath, args: ['-e', script], env: process.env }),
    changed: () => undefined,
  })
  const read = (dir: string) => hosts.route(dir, host => host.request({ type: 'read' }, 5000))
  const a = join(root, 'a'), b = join(root, 'b'), c = join(root, 'c')
  try {
    hosts.prepare(a)
    hosts.prepare(b)
    const [one, two, again] = await Promise.all([read(a), read(b), read(a)])
    expect(one).toEqual(again)
    expect(one).toMatchObject({ dir: a })
    expect(two).toMatchObject({ dir: b })
    const editors = await hosts.list()
    expect(new Set(editors.map(h => h.pid)).size).toBe(2)
    // A free editor can be reassigned, even when two calls race to reuse it.
    const reused = await Promise.all([read(c), read(c)])
    expect(reused[0]).toEqual(reused[1])
    expect(reused[0]).toMatchObject({ dir: c })
    expect(await hosts.list()).toHaveLength(2)
  } finally {
    await hosts.shutdown()
    await vi.waitFor(async () => expect(await hosts.list()).toHaveLength(0), { timeout: 5000 })
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}, 20_000)
