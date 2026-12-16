/** The check after opening: once, a second later, silent unless it finds something the user is not looking at already. */
import { beforeEach, expect, it, vi } from 'vitest'
import type { UpdateState } from '@shared/updates'

const idle: UpdateState = { version: '0.8.0', how: 'install', phase: 'idle', latest: null, percent: 0, error: null, checkedAt: null }
const found: UpdateState = { ...idle, phase: 'available', latest: { version: '0.9.0', date: null, size: null }, checkedAt: 1 }
vi.stubGlobal('window', {})
const toast = Object.assign(vi.fn(), { dismiss: vi.fn() })
const invoke = vi.fn()

vi.mock('@/components/ui', () => ({ toast }))
vi.mock('@/lib/bridge', () => ({ bridge: { invoke, on: vi.fn(() => () => {}) } }))

/** Opens the app: the shell mounts twice, as in StrictMode. */
async function open(before: UpdateState, answer: () => Promise<UpdateState>, look?: 'updates' | 'ai-accounts') {
  vi.resetModules()
  invoke.mockImplementation(async (channel: string) => (channel === 'updates:check' ? answer() : channel === 'updates:getState' ? before : null))
  const { startUpdates } = await import('./updates')
  const { openSettings } = await import('./store')
  startUpdates()
  startUpdates()
  if (look) openSettings(look)
  const earlier = checks()
  await vi.advanceTimersByTimeAsync(999)
  expect(checks()).toBe(earlier)
  await vi.advanceTimersByTimeAsync(5000)
}
const checks = () => invoke.mock.calls.filter(([channel]) => channel === 'updates:check').length

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
})

it('looks once and says what it found', async () => {
  await open(idle, async () => found, 'ai-accounts')
  expect(checks()).toBe(1)
  expect(invoke).toHaveBeenCalledWith('updates:check', true)
  expect(toast).toHaveBeenCalledTimes(1)
  expect(toast.mock.calls[0]![0]).toBe('Foliage 0.9.0 is available')
})

it('says nothing over the open section, without news, or when it fails', async () => {
  await open(idle, async () => found, 'updates')
  await open(idle, async () => ({ ...idle, phase: 'current', checkedAt: 1 }))
  await open(idle, async () => { throw new Error('offline') })
  expect(checks()).toBe(3)
  expect(toast).not.toHaveBeenCalled()
})

it('does not look in a copy that cannot update, or again when the page is loaded again', async () => {
  await open({ ...idle, how: 'none' }, async () => found)
  await open(found, async () => found)
  expect(checks()).toBe(0)
})
