/** Runs in build.mjs's hidden window, which has the encoder a browser has. */
import { encodeOpus } from '../../src/renderer/src/music/encode'

declare const require: (name: string) => { readFileSync(file: string): Uint8Array; writeFileSync(file: string, data: Uint8Array): void }
const fs = require('node:fs')

export async function encodeFile(from: string, to: string, mono: boolean, bitrate: number): Promise<number> {
  const bytes = fs.readFileSync(from)
  const all = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  const n = all.length / 2
  const data = await encodeOpus(all.subarray(0, n), mono ? null : all.subarray(n), bitrate)
  fs.writeFileSync(to, data)
  return data.length
}
