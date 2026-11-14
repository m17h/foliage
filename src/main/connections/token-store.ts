/**
 * Saved connection settings and tokens, per user, in the app's user-data
 * folder (`connections.json`). Never inside a project.
 *
 * Tokens are encrypted with the operating system's facilities (Electron
 * `safeStorage`: Keychain on macOS, DPAPI on Windows, the secret service on
 * Linux). When those are unavailable nothing is saved: there is no plain-text
 * fallback. The file holds only ciphertext, a 4-character hint and options.
 *
 * Errors raised here never contain the token.
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CONNECTION_IDS, isConnectionId, type ConnectionId } from '../../shared/connections'

/** The part of Electron's `safeStorage` used here; tests pass a fake. */
export interface SecretCipher {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(plainText: string): Promise<Buffer>
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>
  /** Linux only: "basic_text" means no real keyring (a hard-coded key), which is refused. */
  getSelectedStorageBackend?(): string
}

export interface StoredConnection {
  /** Base64 ciphertext; absent when no token is saved. */
  token?: string
  hint?: string
  enabled: boolean
  askBeforeSpending: boolean
}

interface FileShape {
  version: 1
  connections: Partial<Record<ConnectionId, StoredConnection>>
}

export const CONNECTIONS_FILE = 'connections.json'
const DEFAULTS: StoredConnection = { enabled: true, askBeforeSpending: true }

export class SecureStorageUnavailable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SecureStorageUnavailable'
  }
}

/** "••••3f9a": the last four characters, enough to tell two tokens apart. */
export function tokenHint(token: string): string {
  return `••••${token.slice(-4)}`
}

export class TokenStore {
  private cache: FileShape | null = null
  private writing: Promise<void> = Promise.resolve()

  constructor(private readonly dir: string, private readonly cipher: SecretCipher, private readonly platform: NodeJS.Platform = process.platform) {}

  /** Null when tokens can be saved; otherwise why not, in plain words. */
  async secureStorageProblem(): Promise<string | null> {
    let available = false
    try { available = await this.cipher.isAsyncEncryptionAvailable() } catch { available = false }
    if (!available) {
      return this.platform === 'linux'
        ? 'Your system has no password keyring the app can use, so tokens can’t be saved safely. Install or unlock one (for example GNOME Keyring or KWallet), then restart the app.'
        : 'Your system’s secure storage isn’t available right now, so tokens can’t be saved safely. Restart the app and try again.'
    }
    if (this.platform === 'linux') {
      let backend = ''
      try { backend = this.cipher.getSelectedStorageBackend?.() ?? '' } catch { backend = '' }
      if (backend === 'basic_text' || backend === 'unknown') {
        return 'Your system has no password keyring the app can use, so tokens can’t be saved safely. Install or unlock one (for example GNOME Keyring or KWallet), then restart the app.'
      }
    }
    return null
  }

  private async load(): Promise<FileShape> {
    if (this.cache) return this.cache
    let parsed: FileShape = { version: 1, connections: {} }
    try {
      const raw = JSON.parse(await readFile(join(this.dir, CONNECTIONS_FILE), 'utf8')) as unknown
      const record = raw && typeof raw === 'object' ? (raw as { connections?: unknown }).connections : null
      if (record && typeof record === 'object') {
        for (const [id, value] of Object.entries(record as Record<string, unknown>)) {
          if (!isConnectionId(id) || !value || typeof value !== 'object') continue
          const v = value as Record<string, unknown>
          parsed.connections[id] = {
            ...(typeof v.token === 'string' && v.token ? { token: v.token } : {}),
            ...(typeof v.hint === 'string' ? { hint: v.hint.slice(0, 12) } : {}),
            enabled: typeof v.enabled === 'boolean' ? v.enabled : DEFAULTS.enabled,
            askBeforeSpending: typeof v.askBeforeSpending === 'boolean' ? v.askBeforeSpending : DEFAULTS.askBeforeSpending,
          }
        }
      }
    } catch {
      // Missing or damaged file: start empty. A damaged file is replaced on the next save.
      parsed = { version: 1, connections: {} }
    }
    this.cache = parsed
    return parsed
  }

  /** Writes atomically (temporary file, then rename), one write at a time. */
  private async save(next: FileShape): Promise<void> {
    this.cache = next
    const run = async () => {
      await mkdir(this.dir, { recursive: true })
      const target = join(this.dir, CONNECTIONS_FILE)
      const temp = `${target}.${randomBytes(6).toString('hex')}.tmp`
      try {
        await writeFile(temp, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 })
        await rename(temp, target)
      } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined)
        throw new Error(`Could not save connection settings (${(error as NodeJS.ErrnoException).code ?? 'write failed'}).`)
      }
    }
    const result = this.writing.then(run, run)
    this.writing = result.catch(() => undefined)
    await result
  }

  async get(id: ConnectionId): Promise<StoredConnection> {
    const file = await this.load()
    return { ...DEFAULTS, ...file.connections[id] }
  }

  async all(): Promise<Record<ConnectionId, StoredConnection>> {
    const out = {} as Record<ConnectionId, StoredConnection>
    for (const id of CONNECTION_IDS) out[id] = await this.get(id)
    return out
  }

  /** Encrypts and saves a token. Throws `SecureStorageUnavailable` instead of saving it in plain text. */
  async setToken(id: ConnectionId, token: string): Promise<void> {
    const problem = await this.secureStorageProblem()
    if (problem) throw new SecureStorageUnavailable(problem)
    let encrypted: Buffer
    try { encrypted = await this.cipher.encryptStringAsync(token) } catch { throw new SecureStorageUnavailable('Your system’s secure storage refused to encrypt the token, so it was not saved.') }
    const file = await this.load()
    const current = { ...DEFAULTS, ...file.connections[id] }
    await this.save({ ...file, connections: { ...file.connections, [id]: { ...current, token: encrypted.toString('base64'), hint: tokenHint(token) } } })
  }

  /**
   * The decrypted token, or null when none is saved. `unreadable` when one is
   * saved but can't be decrypted (keychain reset, other user account).
   */
  async readToken(id: ConnectionId): Promise<{ token: string | null; unreadable: boolean }> {
    const stored = await this.get(id)
    if (!stored.token) return { token: null, unreadable: false }
    if (await this.secureStorageProblem()) return { token: null, unreadable: true }
    try {
      const { result: token, shouldReEncrypt } = await this.cipher.decryptStringAsync(Buffer.from(stored.token, 'base64'))
      if (!token) return { token: null, unreadable: true }
      // The OS rotated its key: store the token again under the new one (best effort).
      if (shouldReEncrypt) await this.setToken(id, token).catch(() => undefined)
      return { token, unreadable: false }
    } catch {
      return { token: null, unreadable: true }
    }
  }

  async removeToken(id: ConnectionId): Promise<void> {
    const file = await this.load()
    const current = file.connections[id]
    if (!current) return
    const { token: _token, hint: _hint, ...rest } = current
    await this.save({ ...file, connections: { ...file.connections, [id]: { ...DEFAULTS, ...rest } } })
  }

  async setOptions(id: ConnectionId, options: { enabled?: boolean; askBeforeSpending?: boolean }): Promise<void> {
    const file = await this.load()
    const current = { ...DEFAULTS, ...file.connections[id] }
    await this.save({ ...file, connections: { ...file.connections, [id]: {
      ...current,
      ...(typeof options.enabled === 'boolean' ? { enabled: options.enabled } : {}),
      ...(typeof options.askBeforeSpending === 'boolean' ? { askBeforeSpending: options.askBeforeSpending } : {}),
    } } })
  }
}
