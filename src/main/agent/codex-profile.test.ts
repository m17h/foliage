import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import * as rpc from './codex-rpc'
import * as discovery from './codex-discovery'
import { CodexLogin, profileClient } from './codex-profile'
import { ScriptedCodex } from './scripted-codex'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

it('keeps the same private home but separates game and conversation workspaces', async () => {
  const root = await mkdtemp(join(tmpdir(), 'foliage-codex-profile-'))
  try {
    for (const name of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_HOME', 'OPENAI_BASE_URL', 'OPENAI_ACCESS_TOKEN']) {
      vi.stubEnv(name, 'never-inherit')
    }
    const open = vi.spyOn(rpc, 'openCodex').mockImplementation(() => new ScriptedCodex())
    const first = profileClient(root, 'client', '../project', '../one')
    expect(first.cwd).toBe(profileClient(root, 'client', '../project', '../one').cwd)
    expect(first.cwd).not.toBe(profileClient(root, 'client', '../project', 'two').cwd)
    expect(first.cwd).not.toBe(profileClient(root, 'client', 'copy', '../one').cwd)
    expect(first.cwd).not.toBe(profileClient(root, 'client').cwd)
    for (const [, cwd, args, env] of open.mock.calls) {
      expect(cwd?.startsWith(join(root, 'codex-work'))).toBe(true)
      expect(env?.CODEX_HOME).toBe(join(root, 'codex-home'))
      expect(Object.values(env!).includes('never-inherit')).toBe(false)
      expect(args).toContain('features.shell_tool=false')
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

function setup(url = 'https://auth.openai.com/oauth/authorize?state=private', early = false) {
  vi.spyOn(discovery, 'findCodex').mockResolvedValue('client')
  const peer = new ScriptedCodex()
  const browse = vi.fn(async () => undefined)
  const complete = (loginId: string, success: boolean) => peer.onEvent?.('account/login/completed', { loginId, success })
  const request = peer.request.bind(peer)
  const calls = vi.spyOn(peer, 'request').mockImplementation(async (method, params) => {
    if (method === 'account/login/start') {
      if (early) complete('login', true)
      return { loginId: 'login', authUrl: url }
    }
    if (method === 'account/login/cancel') return {}
    return request(method, params)
  })
  const login = new CodexLogin(() => peer, browse)
  return { login, peer, complete, calls, browse }
}

it('starts one ChatGPT login, waits for the right callback and keeps private fields out of IPC', async () => {
  const { login, complete, calls, browse } = setup()
  const pending = login.start()
  expect(login.start()).toBe(pending)
  await vi.waitFor(() => expect(browse).toHaveBeenCalledOnce())
  expect(calls).toHaveBeenCalledWith('account/login/start', { type: 'chatgpt' })
  complete('unrelated', false)
  complete('login', true)
  expect(await pending).toEqual({ ok: true, value: null })
})

it('handles early completion without opening a redundant browser tab', async () => {
  const { login, browse } = setup(undefined, true)
  expect((await login.start()).ok).toBe(true)
  expect(browse).not.toHaveBeenCalled()
})

it.each(['http://auth.openai.com', 'https://chatgpt.com.example.org', 'file:///tmp/file', 'https://x@chatgpt.com'])(
  'blocks an unexpected login URL %s', async url => {
    const { login, browse } = setup(url)
    expect((await login.start()).ok).toBe(false)
    expect(browse).not.toHaveBeenCalled()
  })

it.each(['cancel', 'disconnect', 'timeout'])('ends the sign-in on %s', async reason => {
  vi.useFakeTimers()
  const { login, calls, browse, peer } = setup()
  const pending = login.start()
  await vi.advanceTimersByTimeAsync(0)
  expect(browse).toHaveBeenCalledOnce()
  if (reason === 'cancel') await login.cancel()
  else if (reason === 'timeout') await vi.advanceTimersByTimeAsync(180_000)
  else peer.close()
  if (reason !== 'disconnect') expect(calls).toHaveBeenCalledWith('account/login/cancel', { loginId: 'login' })
  expect((await pending).ok).toBe(false)
})

it('only signs out through the app profile and refuses logout during a login', async () => {
  const { login, peer, calls, browse } = setup()
  const pending = login.start()
  await vi.waitFor(() => expect(browse).toHaveBeenCalled())
  expect((await login.signOut()).ok).toBe(false)
  expect(calls).not.toHaveBeenCalledWith('account/logout', {})
  await login.cancel()
  await pending
  await peer.closed
  const fresh = new ScriptedCodex()
  const request = fresh.request.bind(fresh)
  fresh.request = async (method, params) => method === 'account/logout' ? {} : request(method, params)
  const spy = vi.spyOn(fresh, 'request')
  expect((await new CodexLogin(() => fresh, browse).signOut()).ok).toBe(true)
  expect(spy).toHaveBeenCalledWith('account/logout', {})
})

it('offers visible models with supported reasoning choices for a signed-in profile', async () => {
  const peer = new ScriptedCodex()
  const request = peer.request.bind(peer)
  peer.request = async (method, params) => method === 'model/list' ? { data: [
    { model: 'available', displayName: 'Available', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'unknown' }], isDefault: true },
    { model: 'retired', hidden: true },
  ] } : request(method, params)
  const status = await discovery.readCodexAccount('client', new AbortController().signal, () => peer)
  expect(status.models).toMatchObject([{ id: 'default', efforts: ['low'] }, { id: 'available', label: 'Available', efforts: ['low'] }])
})
