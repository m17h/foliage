import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { CONNECTIONS_FILE, SecureStorageUnavailable, TokenStore, tokenHint } from './token-store'
import { fakeCipher } from './test-helpers'

const TOKEN = 'pl_live_7f3a9c2e1b8d4f60a1b2c3d4'
let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'foliage-conn-store-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('token store (per user, encrypted, never plain text)', () => {
  it('saves only ciphertext and a 4-character hint, and reads the token back', async () => {
    const store = new TokenStore(dir, fakeCipher(), 'win32')
    await store.setToken('pixellab', TOKEN)
    const text = await readFile(join(dir, CONNECTIONS_FILE), 'utf8')
    expect(text).not.toContain(TOKEN)
    expect(text).not.toContain(TOKEN.slice(0, 12))
    expect(JSON.parse(text).connections.pixellab).toMatchObject({ hint: '••••c3d4', enabled: true, askBeforeSpending: true })
    // A fresh store (app restart) decrypts it again.
    expect(await new TokenStore(dir, fakeCipher(), 'win32').readToken('pixellab')).toEqual({ token: TOKEN, unreadable: false })
    expect(tokenHint(TOKEN)).toBe('••••c3d4')
  })

  it('refuses to save when secure storage is unavailable, with no plain-text fallback', async () => {
    const store = new TokenStore(dir, fakeCipher({ available: false }), 'darwin')
    expect(await store.secureStorageProblem()).toMatch(/secure storage/i)
    await expect(store.setToken('pixellab', TOKEN)).rejects.toBeInstanceOf(SecureStorageUnavailable)
    await expect(readFile(join(dir, CONNECTIONS_FILE), 'utf8')).rejects.toThrow()
  })

  it('treats Linux without a keyring (basic_text) as unavailable', async () => {
    const store = new TokenStore(dir, fakeCipher({ backend: 'basic_text' }), 'linux')
    expect(await store.secureStorageProblem()).toMatch(/keyring/i)
    await expect(store.setToken('pixellab', TOKEN)).rejects.toThrow(/keyring/)
  })

  it('removes and replaces tokens, keeps options, and reports undecryptable tokens', async () => {
    const store = new TokenStore(dir, fakeCipher(), 'win32')
    await store.setToken('pixellab', TOKEN)
    await store.setOptions('pixellab', { askBeforeSpending: false, enabled: false })
    await store.setToken('pixellab', `${TOKEN}-new`)
    expect((await store.readToken('pixellab')).token).toBe(`${TOKEN}-new`)
    expect(await store.get('pixellab')).toMatchObject({ askBeforeSpending: false, enabled: false })
    await store.removeToken('pixellab')
    expect(await store.readToken('pixellab')).toEqual({ token: null, unreadable: false })
    expect(await readFile(join(dir, CONNECTIONS_FILE), 'utf8')).not.toContain('token')
    // Ciphertext from another machine/account.
    await writeFile(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 1, connections: { pixellab: { token: Buffer.from('garbage').toString('base64'), hint: '••••abcd', enabled: true, askBeforeSpending: true } } }))
    expect(await new TokenStore(dir, fakeCipher(), 'win32').readToken('pixellab')).toEqual({ token: null, unreadable: true })
  })

  it('re-encrypts when the OS rotated its key, and survives a damaged file', async () => {
    const cipher = fakeCipher({ rotate: true })
    const store = new TokenStore(dir, cipher, 'win32')
    await store.setToken('pixellab', TOKEN)
    expect(cipher.encrypted).toBe(1)
    expect((await store.readToken('pixellab')).token).toBe(TOKEN)
    expect(cipher.encrypted).toBe(2)
    await writeFile(join(dir, CONNECTIONS_FILE), '{ not json')
    expect(await new TokenStore(dir, fakeCipher(), 'win32').get('pixellab')).toMatchObject({ enabled: true, askBeforeSpending: true })
  })
})
