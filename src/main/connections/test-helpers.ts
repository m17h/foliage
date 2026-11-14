/** Test doubles shared by the connections tests. */
import type { SecretCipher } from './token-store'

/**
 * A stand-in for Electron's safeStorage: reversible, but the ciphertext never
 * contains the plain text (so tests can assert nothing leaks to disk).
 */
export function fakeCipher(options: { available?: boolean; backend?: string; rotate?: boolean } = {}): SecretCipher & { encrypted: number } {
  const key = 0x5a
  const cipher = {
    encrypted: 0,
    isAsyncEncryptionAvailable: async () => options.available ?? true,
    encryptStringAsync: async (text: string) => {
      if (options.available === false) throw new Error('unavailable')
      cipher.encrypted++
      return Buffer.concat([Buffer.from('v10'), Buffer.from(Buffer.from(text, 'utf8').map((b) => b ^ key))])
    },
    decryptStringAsync: async (data: Buffer) => {
      if (data.subarray(0, 3).toString() !== 'v10') throw new Error('bad data')
      return { result: Buffer.from(data.subarray(3).map((b) => b ^ key)).toString('utf8'), shouldReEncrypt: options.rotate ?? false }
    },
    getSelectedStorageBackend: () => options.backend ?? 'gnome_libsecret',
  }
  return cipher
}
