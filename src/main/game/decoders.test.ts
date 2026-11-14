import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { DECODER_NAMES, decoderFile } from './decoders'
import { routeGameUrl } from './protocol'

describe('decoder files', () => {
  it('serves only the engine decoders, by exact name', () => {
    expect(routeGameUrl('age-game://game/engine/decoders/draco/draco_decoder.wasm')).toEqual({ kind: 'decoder', name: 'draco/draco_decoder.wasm' })
    const nm = join('C:', 'engine', 'node_modules')
    expect(decoderFile('draco/draco_decoder.wasm', nm)).toEqual({ path: join(nm, 'three', 'examples', 'jsm', 'libs', 'draco', 'draco_decoder.wasm'), type: 'application/wasm' })
    for (const bad of ['../package.json', 'draco/../../../secret', 'draco', '', 'toString', '__proto__', 'basis/basis_transcoder.js/..']) expect(decoderFile(bad, nm)).toBeNull()
    expect(DECODER_NAMES.sort()).toEqual(['basis/basis_transcoder.js', 'basis/basis_transcoder.wasm', 'draco/draco_decoder.js', 'draco/draco_decoder.wasm', 'draco/draco_wasm_wrapper.js'])
  })
})
