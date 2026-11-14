/**
 * Decoders for compressed glTF models, served to the game page and the
 * editor from the ENGINE's own copy of three.js (never from the project or
 * the network) at `age-game://game/engine/decoders/<file>`:
 *
 *   draco/draco_wasm_wrapper.js, draco/draco_decoder.wasm, draco/draco_decoder.js
 *   basis/basis_transcoder.js, basis/basis_transcoder.wasm
 *
 * Only these exact names are served (no path from the URL reaches the disk).
 * meshopt needs no file: its decoder is a JavaScript module bundled with the
 * engine. A packaged app needs `three/examples/jsm/libs/draco` and `.../basis`
 * inside the engine's `node_modules` (see engine-paths).
 */
import { join } from 'node:path'

export const DECODER_ROUTE = '/engine/decoders/'

const FILES: Record<string, { file: string; type: string }> = {
  'draco/draco_wasm_wrapper.js': { file: 'three/examples/jsm/libs/draco/draco_wasm_wrapper.js', type: 'text/javascript; charset=utf-8' },
  'draco/draco_decoder.wasm': { file: 'three/examples/jsm/libs/draco/draco_decoder.wasm', type: 'application/wasm' },
  'draco/draco_decoder.js': { file: 'three/examples/jsm/libs/draco/draco_decoder.js', type: 'text/javascript; charset=utf-8' },
  'basis/basis_transcoder.js': { file: 'three/examples/jsm/libs/basis/basis_transcoder.js', type: 'text/javascript; charset=utf-8' },
  'basis/basis_transcoder.wasm': { file: 'three/examples/jsm/libs/basis/basis_transcoder.wasm', type: 'application/wasm' },
}

/** The decoder file a route name refers to (absolute path and content type), or null. */
export function decoderFile(name: string, nodeModulesDir: string): { path: string; type: string } | null {
  const entry = Object.hasOwn(FILES, name) ? FILES[name] : undefined
  return entry ? { path: join(nodeModulesDir, ...entry.file.split('/')), type: entry.type } : null
}

export const DECODER_NAMES = Object.keys(FILES)
