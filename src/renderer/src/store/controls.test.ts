import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONTROLS, serializeControls, type ControlsDoc } from '@shared/controls'
import { connectControls, controlsStore, selectCanRedoControls, selectCanUndoControls, type ControlsConnection } from './controls'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

const state = () => controlsStore.getState()
const withJump = (doc: ControlsDoc, bindings: string[]): ControlsDoc => ({
  ...doc,
  actions: doc.actions.map((a) => (a.id === 'jump' ? ({ ...a, bindings } as typeof a) : a)),
})
const jumpBindings = () => state().doc.actions.find((a) => a.id === 'jump')?.bindings

let disk: string | null
let read: ReturnType<typeof vi.fn<(path: string) => Promise<string | null>>>
let write: ReturnType<typeof vi.fn<(path: string, text: string) => Promise<{ ok: true } | { ok: false; error: string }>>>
let connection: ControlsConnection
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

beforeEach(() => {
  disk = null
  read = vi.fn(async () => disk)
  write = vi.fn(async (_path: string, text: string) => {
    disk = text
    return { ok: true as const }
  })
})
afterEach(() => {
  connection?.disconnect()
  vi.useRealTimers()
})

async function connect() {
  connection = connectControls({ read, write })
  await settle()
}

describe('controls store: loading', () => {
  it('uses the defaults without a file and does not create one', async () => {
    await connect()
    expect(read).toHaveBeenCalledWith('controls.json')
    expect(state()).toMatchObject({ exists: false, error: null, loading: false, connected: true })
    expect(state().doc).toEqual(DEFAULT_CONTROLS)
    expect(write).not.toHaveBeenCalled()
  })

  it('loads a valid file without rewriting it', async () => {
    disk = serializeControls(withJump(DEFAULT_CONTROLS, ['KeyJ']))
    await connect()
    expect(state().exists).toBe(true)
    expect(jumpBindings()).toEqual(['KeyJ'])
    expect(write).not.toHaveBeenCalled()
  })

  it('falls back to the defaults with an error for an invalid file', async () => {
    disk = '{ "actions": [ { "kind": "button", "id": "Bad id" } ] }'
    await connect()
    expect(state().exists).toBe(true)
    expect(state().error).toMatch(/camelCase/)
    expect(state().doc).toEqual(DEFAULT_CONTROLS)
    disk = '{ nope'
    await connect()
    expect(state().error).toMatch(/Invalid JSON/)
  })

  it('ignores edits while disconnected or still loading', async () => {
    state().setDoc(withJump(DEFAULT_CONTROLS, ['KeyJ']))
    expect(jumpBindings()).toEqual(['Space', 'GamepadA'])
    const slow = deferred<string | null>()
    read.mockReturnValueOnce(slow.promise)
    connection = connectControls({ read, write })
    expect(state().loading).toBe(true)
    state().setDoc(withJump(DEFAULT_CONTROLS, ['KeyJ']))
    expect(jumpBindings()).toEqual(['Space', 'GamepadA'])
    slow.resolve(null)
    await settle()
    expect(state().loading).toBe(false)
    expect(write).not.toHaveBeenCalled()
  })
})

describe('controls store: editing and history', () => {
  it('applies edits immediately, creates the file on the first save and is undoable', async () => {
    await connect()
    state().setDoc(withJump(state().doc, ['KeyJ']), 'Bind Jump')
    expect(jumpBindings()).toEqual(['KeyJ'])
    expect(state().exists).toBe(true)
    await settle()
    expect(write).toHaveBeenCalledTimes(1)
    expect(JSON.parse(disk!).actions.find((a: { id: string }) => a.id === 'jump').bindings).toEqual(['KeyJ'])
    expect(selectCanUndoControls(state())).toBe(true)
    expect(state().past.at(-1)?.label).toBe('Bind Jump')

    state().undo()
    expect(jumpBindings()).toEqual(['Space', 'GamepadA'])
    expect(selectCanRedoControls(state())).toBe(true)
    await settle()
    expect(JSON.parse(disk!).actions.find((a: { id: string }) => a.id === 'jump').bindings).toEqual(['Space', 'GamepadA'])

    state().redo()
    expect(jumpBindings()).toEqual(['KeyJ'])
    await settle()
    expect(write).toHaveBeenCalledTimes(3)
  })

  it('rejects invalid documents without changing anything', async () => {
    await connect()
    const before = state().doc
    state().setDoc({ ...before, actions: [...before.actions, before.actions[0]!] })
    expect(state().doc).toBe(before)
    expect(state().past).toHaveLength(0)
    await settle()
    expect(write).not.toHaveBeenCalled()
  })

  it('merges quick repeated edits with the same label into one undo step', async () => {
    vi.useFakeTimers()
    await connect()
    const settings = (deadzone: number) => ({ ...state().doc, settings: { ...state().doc.settings, stickDeadzone: deadzone } })
    state().setDoc(settings(0.2), 'Change dead zone')
    state().setDoc(settings(0.3), 'Change dead zone')
    state().setDoc(settings(0.4), 'Change dead zone')
    expect(state().past).toHaveLength(1)
    vi.advanceTimersByTime(1500)
    state().setDoc(settings(0.5), 'Change dead zone')
    expect(state().past).toHaveLength(2)
    state().undo()
    state().undo()
    expect(state().doc.settings.stickDeadzone).toBe(0.15)
  })

  it('serializes writes and always ends with the latest document on disk', async () => {
    await connect()
    const first = deferred<{ ok: true }>()
    write.mockImplementationOnce(async (_p, text) => {
      await first.promise
      disk = text
      return { ok: true }
    })
    state().setDoc(withJump(state().doc, ['KeyA']), 'a')
    state().setDoc(withJump(state().doc, ['KeyB']), 'b')
    state().setDoc(withJump(state().doc, ['KeyC']), 'c')
    await settle()
    expect(write).toHaveBeenCalledTimes(1)
    first.resolve({ ok: true })
    await settle()
    expect(write).toHaveBeenCalledTimes(2)
    expect(JSON.parse(disk!).actions.find((a: { id: string }) => a.id === 'jump').bindings).toEqual(['KeyC'])
  })

  it('reports a failed save and clears it on the next success', async () => {
    await connect()
    write.mockResolvedValueOnce({ ok: false, error: 'Disk full' })
    state().setDoc(withJump(state().doc, ['KeyJ']))
    await settle()
    expect(state().saveError).toBe('Disk full')
    state().setDoc(withJump(state().doc, ['KeyK']), 'other')
    await settle()
    expect(state().saveError).toBeNull()
  })

  it('reset restores the defaults as an undoable step', async () => {
    disk = serializeControls(withJump(DEFAULT_CONTROLS, ['KeyJ']))
    await connect()
    state().reset()
    expect(state().doc).toEqual(DEFAULT_CONTROLS)
    expect(state().doc).not.toBe(DEFAULT_CONTROLS)
    await settle()
    expect(disk).toBe(serializeControls(DEFAULT_CONTROLS))
    state().undo()
    expect(jumpBindings()).toEqual(['KeyJ'])
  })

  it('reset replaces a broken file', async () => {
    disk = '{ nope'
    await connect()
    state().reset()
    expect(state().error).toBeNull()
    await settle()
    expect(disk).toBe(serializeControls(DEFAULT_CONTROLS))
  })
})

describe('controls store: changes on disk', () => {
  it('ignores the echo of its own writes', async () => {
    await connect()
    state().setDoc(withJump(state().doc, ['KeyJ']))
    await settle()
    const past = state().past
    const doc = state().doc
    connection.fileChanged('added')
    await settle()
    expect(state().past).toBe(past)
    expect(state().doc).toBe(doc)
  })

  it('ignores an echo that arrives before the write is acknowledged', async () => {
    await connect()
    const ack = deferred<{ ok: true }>()
    write.mockImplementationOnce(async (_p, text) => {
      disk = text
      connection.fileChanged('changed')
      await ack.promise
      return { ok: true }
    })
    state().setDoc(withJump(state().doc, ['KeyJ']))
    await settle()
    ack.resolve({ ok: true })
    await settle()
    expect(jumpBindings()).toEqual(['KeyJ'])
    expect(state().past).toHaveLength(1)
  })

  it('applies an external edit as an undoable step', async () => {
    await connect()
    disk = serializeControls(withJump(DEFAULT_CONTROLS, ['KeyX']))
    connection.fileChanged('added')
    await settle()
    expect(jumpBindings()).toEqual(['KeyX'])
    expect(state().exists).toBe(true)
    expect(state().past.at(-1)?.label).toBe('Change from file')
    expect(write).not.toHaveBeenCalled()
    state().undo()
    expect(jumpBindings()).toEqual(['Space', 'GamepadA'])
    await settle()
    expect(write).toHaveBeenCalledTimes(1)
  })

  it('shows an external edit that breaks the file as an error, and the removal of the file as defaults', async () => {
    disk = serializeControls(withJump(DEFAULT_CONTROLS, ['KeyJ']))
    await connect()
    disk = '{ "format": "something else" }'
    connection.fileChanged('changed')
    await settle()
    expect(state().error).not.toBeNull()
    expect(state().doc).toEqual(DEFAULT_CONTROLS)
    disk = null
    connection.fileChanged('removed')
    await settle()
    expect(state()).toMatchObject({ exists: false, error: null })
  })

  it('does not lose a local edit made while an external change was being read', async () => {
    await connect()
    const slowWrite = deferred<{ ok: true }>()
    write.mockImplementationOnce(async (_p, text) => {
      await slowWrite.promise
      disk = text
      return { ok: true }
    })
    state().setDoc(withJump(state().doc, ['KeyL']))
    await settle()
    // An agent writes while our save is in flight; ours lands afterwards.
    disk = serializeControls(withJump(DEFAULT_CONTROLS, ['KeyZ']))
    connection.fileChanged('changed')
    await settle()
    slowWrite.resolve({ ok: true })
    await settle()
    // Store and disk agree afterwards.
    expect(JSON.parse(disk!).actions.find((a: { id: string }) => a.id === 'jump').bindings).toEqual(jumpBindings())
  })
})

describe('controls store: project changes', () => {
  it('resets everything when the project changes or closes', async () => {
    await connect()
    state().setDoc(withJump(state().doc, ['KeyJ']))
    await settle()
    const old = connection
    disk = null
    await connect()
    expect(state().doc).toEqual(DEFAULT_CONTROLS)
    expect(state().past).toHaveLength(0)
    // Events for the old project are ignored.
    disk = serializeControls(withJump(DEFAULT_CONTROLS, ['KeyQ']))
    old.fileChanged('changed')
    await settle()
    expect(jumpBindings()).toEqual(['Space', 'GamepadA'])
    connection.disconnect()
    expect(state()).toMatchObject({ connected: false, exists: false, past: [], future: [] })
  })

  it('drops a read that finishes after the project changed', async () => {
    const slow = deferred<string | null>()
    read.mockReturnValueOnce(slow.promise)
    connection = connectControls({ read, write })
    await connect()
    slow.resolve(serializeControls(withJump(DEFAULT_CONTROLS, ['KeyQ'])))
    await settle()
    expect(jumpBindings()).toEqual(['Space', 'GamepadA'])
  })
})
