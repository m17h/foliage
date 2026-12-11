/** Unsaved work that is not written automatically (a sprite sheet) is asked about before the project or the window goes. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const invoke = vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>()
let projects: typeof import('./project')
let close: typeof import('./close-request')
const removers: (() => void)[] = []

/** A guard like the sheet editor's: asks when dirty, answers with what the test says. */
function guard(dirty: boolean) {
  const answers: ((proceed: boolean) => void)[] = []
  const confirm = vi.fn(() => new Promise<boolean>((resolve) => answers.push(resolve)))
  removers.push(projects.guardProjectLeave({ pending: () => dirty, confirm }))
  return { confirm, answer: (proceed: boolean) => answers.shift()!(proceed) }
}

beforeEach(async () => {
  vi.resetModules()
  invoke.mockReset().mockImplementation(async (channel) => (channel === 'project:listRecent' ? [] : undefined))
  vi.stubGlobal('window', { bridge: { invoke, on: () => () => undefined, send: () => undefined } })
  projects = await import('./project')
  close = await import('./close-request')
})
afterEach(() => {
  for (const remove of removers.splice(0)) remove()
  vi.unstubAllGlobals()
})

describe('leaving a project with unsaved work', () => {
  it('asks before closing the project, and Cancel keeps it open', async () => {
    const sheet = guard(true)
    const closing = projects.projectStore.getState().close()
    await vi.waitFor(() => expect(sheet.confirm).toHaveBeenCalledOnce())
    sheet.answer(false)
    await closing
    expect(invoke).not.toHaveBeenCalledWith('project:close')

    const again = projects.projectStore.getState().close()
    await vi.waitFor(() => expect(sheet.confirm).toHaveBeenCalledTimes(2))
    sheet.answer(true) // Save or Don't save
    await again
    expect(invoke).toHaveBeenCalledWith('project:close')
  })

  it('asks before opening or creating another project', async () => {
    const sheet = guard(true)
    const opening = projects.projectStore.getState().open('C:/other')
    await vi.waitFor(() => expect(sheet.confirm).toHaveBeenCalledOnce())
    sheet.answer(false)
    expect(await opening).toBe(false)
    const creating = projects.projectStore.getState().create({ name: 'New', parentDir: 'C:/', template: '3d' })
    await vi.waitFor(() => expect(sheet.confirm).toHaveBeenCalledTimes(2))
    sheet.answer(false)
    expect(await creating).toBe(false)
    expect(invoke.mock.calls.map(([channel]) => channel)).not.toContain('project:open')
    expect(invoke.mock.calls.map(([channel]) => channel)).not.toContain('project:create')
  })

  it('does not ask when nothing is unsaved', async () => {
    const sheet = guard(false)
    await projects.projectStore.getState().close()
    expect(sheet.confirm).not.toHaveBeenCalled()
    expect(invoke).toHaveBeenCalledWith('project:close')
  })
})

describe('closing the window', () => {
  it('keeps the window open if an outstanding save fails', async () => {
    const replies: string[] = []
    await close.answerCloseRequest((channel) => replies.push(channel), async () => false, true)
    expect(replies).toEqual(['app:closeWaiting', 'app:closeCancelled'])
  })

  it('tells the main process it is asking (no timeout), then keeps the window open on Cancel', async () => {
    const sheet = guard(true)
    const replies: string[] = []
    const flush = vi.fn(async () => undefined)
    const answered = close.answerCloseRequest((channel) => replies.push(channel), flush)
    // Right away, before the user answers: the main process stops its 3-second timeout.
    expect(replies).toEqual(['app:closeWaiting'])
    await vi.waitFor(() => expect(sheet.confirm).toHaveBeenCalledOnce())
    sheet.answer(false)
    await answered
    expect(replies).toEqual(['app:closeWaiting', 'app:closeCancelled'])
    expect(flush).not.toHaveBeenCalled()
  })

  it('writes everything and closes after Save or Don’t save, and without asking when nothing is unsaved', async () => {
    const sheet = guard(true)
    const replies: string[] = []
    const flush = vi.fn(async () => undefined)
    const answered = close.answerCloseRequest((channel) => replies.push(channel), flush)
    await vi.waitFor(() => expect(sheet.confirm).toHaveBeenCalledOnce())
    sheet.answer(true)
    await answered
    expect(flush).toHaveBeenCalledOnce()
    expect(replies).toEqual(['app:closeWaiting', 'app:closeReady'])

    for (const remove of removers.splice(0)) remove()
    const plain: string[] = []
    await close.answerCloseRequest((channel) => plain.push(channel), flush)
    expect(plain).toEqual(['app:closeReady'])
  })
})
