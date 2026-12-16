import { describe, expect, it, vi } from 'vitest'
import type { UpdateState } from '../../shared/updates'
import { Updates, type UpdateSource } from './updates'

vi.mock('electron', () => ({ app: {}, shell: {} }))
const { newer } = await import('./source')

const NEXT = { version: '0.5.0', date: null, size: 10 }
function setup(source: Partial<UpdateSource> = {}, host: { blocked?: string; leave?: boolean } = {}) {
  const seen: UpdateState[] = []
  const work = { how: source.how ?? 'install', check: vi.fn<UpdateSource['check']>(source.check ?? (async () => NEXT)), download: vi.fn<UpdateSource['download']>(source.download ?? (async () => undefined)), install: vi.fn<UpdateSource['install']>() }
  const leave = vi.fn(async (then: () => void) => { if (host.leave === false) return false; then(); return true })
  const updates = new Updates({ version: '0.4.0', source: work, changed: (s) => seen.push(s), blocked: async () => host.blocked ?? null, leave })
  return { updates, work, leave, seen }
}

describe('updates', () => {
  it('checks by itself once, and never downloads or installs unasked', async () => {
    const { updates, work } = setup()
    expect(await updates.check(true)).toMatchObject({ phase: 'available', latest: NEXT })
    await updates.check(true)
    expect(work.check).toHaveBeenCalledTimes(1)
    await updates.install()
    expect(work.download).not.toHaveBeenCalled()
    expect(work.install).not.toHaveBeenCalled()
    await updates.check()
    expect(work.check).toHaveBeenCalledTimes(2)
  })

  it('is silent when the automatic check fails, and says why when the user asked', async () => {
    const { updates } = setup({ check: async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED') } })
    expect(await updates.check(true)).toMatchObject({ phase: 'idle', error: null })
    expect((await updates.check()).error).toContain('internet connection')
  })

  it('says why when the user asks while the automatic check still runs', async () => {
    const { updates, work } = setup()
    work.check.mockImplementationOnce(() => new Promise((_resolve, reject) => setTimeout(() => reject(new Error('fetch failed')), 20)))
    void updates.check(true)
    expect((await updates.check()).error).toContain('internet connection')
    expect(work.check).toHaveBeenCalledTimes(1)
  })

  it('keeps a found update when a later check fails', async () => {
    const { updates, work } = setup()
    await updates.check()
    work.check.mockRejectedValueOnce(new Error('HTTP 500'))
    expect(await updates.check()).toMatchObject({ phase: 'available', latest: NEXT, error: expect.stringContaining('releases') })
  })

  it('downloads, shows how far it is, then saves the work before it installs', async () => {
    const { updates, work, leave, seen } = setup({ download: async (progress) => { for (const p of [1.2, 1.9, 60, 100]) progress(p) } })
    await updates.check()
    expect(await updates.fetch()).toMatchObject({ phase: 'ready' })
    expect(seen.filter((s) => s.phase === 'downloading').map((s) => s.percent)).toEqual([0, 1, 60, 100])
    await updates.install()
    expect(leave).toHaveBeenCalledTimes(1)
    expect(work.install).toHaveBeenCalledTimes(1)
  })

  it('stops a download when cancelled, without calling it an error', async () => {
    const { updates } = setup({ download: (_, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')))) })
    await updates.check()
    const going = updates.fetch()
    updates.cancel()
    expect(await going).toMatchObject({ phase: 'available', error: null })
  })

  it('refuses a damaged download', async () => {
    const { updates } = setup({ download: async () => { throw new Error('sha512 checksum mismatch, expected a, got b') } })
    await updates.check()
    expect(await updates.fetch()).toMatchObject({ phase: 'available', error: expect.stringContaining('damaged') })
  })

  it.each([[{ blocked: 'A reply is running.' }, 'A reply is running.'], [{ leave: false }, null]])('stays open and ready with %o', async (host, error) => {
    const { updates, work } = setup({}, host)
    await updates.check()
    await updates.fetch()
    expect(await updates.install()).toMatchObject({ phase: 'ready', error })
    expect(work.install).not.toHaveBeenCalled()
  })

  it('opens the page where Foliage cannot install by itself, and does nothing in a development copy', async () => {
    const { updates } = setup({ how: 'page' })
    await updates.check()
    expect(await updates.fetch()).toMatchObject({ phase: 'available', how: 'page' })
    const none = new Updates({ version: '0.4.0', source: null, changed: () => undefined, blocked: async () => null, leave: async () => true })
    expect(await none.check()).toMatchObject({ how: 'none', phase: 'idle' })
  })
})

it.each([['0.4.0', '0.3.9', true], ['0.10.0', '0.9.0', true], ['1.0.0', '1.0.0', false], ['0.3.0', '0.4.0', false], ['', '0.4.0', false]])('newer(%s, %s)', (a, b, want) => {
  expect(newer(a, b)).toBe(want)
})
