#!/usr/bin/env node
/**
 * Synthetic Gaussian splats made by our own code from analytic shapes (no
 * third-party splats may be added to the repository): test and capture
 * content for the splat renderer, deterministic, no downloads.
 *
 *   node scripts/make-test-splats.mjs [--out <folder>] [--only room,statue,...] [--format spz|ply]
 *
 * Default folder: .shots/splat-test-content. Writes:
 *   room.spz        a furnished 8 x 3 x 10 m room with a doorway and a window (~0.5 M splats)
 *   statue.spz      a 2.4 m stone figure on a plinth
 *   landscape.spz   a 40 x 40 m patch of hills, rocks, grass and bushes
 *   field-500k.spz, field-2m.spz, field-5m.spz   speed-test fields of 0.5, 2 and 5 million splats
 *   room-ydown.ply  the room in the y-down frame most PLY trainers write (tests "Stands the wrong way up?")
 *
 * The generators live in src/shared/splat/synthetic.ts; this script bundles
 * them with esbuild and runs them.
 */
import { build } from 'esbuild'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`)
  return i >= 0 ? args[i + 1] : d
}
const out = resolve(opt('out', join(root, '.shots', 'splat-test-content')))
const only = opt('only', '')?.split(',').filter(Boolean)
const format = opt('format', 'spz')

const entry = `
import { splatRoom, splatStatue, splatLandscape, splatField } from '@shared/splat/synthetic'
import { writeSplat } from '@shared/splat/io'
import { transformCloud } from '@shared/splat/data'
export const makers = {
  room: () => splatRoom(),
  statue: () => splatStatue(),
  landscape: () => splatLandscape(),
  'field-500k': () => splatField(500_000, 120),
  'field-2m': () => splatField(2_000_000, 220),
  'field-5m': () => splatField(5_000_000, 340),
  'room-ydown': () => transformCloud(splatRoom({ spacing: 0.05 }), [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]),
}
export { writeSplat }
`
const bundle = await build({
  stdin: { contents: entry, resolveDir: root, loader: 'ts' },
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  alias: { '@shared': join(root, 'src', 'shared') },
  logLevel: 'warning',
})
mkdirSync(join(root, '.shots', 'tmp'), { recursive: true })
const modPath = join(root, '.shots', 'tmp', 'make-test-splats.bundle.mjs')
writeFileSync(modPath, bundle.outputFiles[0].text)
const { makers, writeSplat } = await import(pathToFileURL(modPath).href)

mkdirSync(out, { recursive: true })
for (const [name, make] of Object.entries(makers)) {
  if (only?.length && !only.includes(name)) continue
  const t0 = performance.now()
  const cloud = make()
  const fmt = name.endsWith('ydown') ? 'ply' : format
  const bytes = writeSplat(cloud, fmt)
  const file = join(out, `${name}.${fmt}`)
  writeFileSync(file, bytes)
  console.log(`${name}.${fmt}: ${cloud.count.toLocaleString('en-US')} splats, ${(bytes.length / 1e6).toFixed(1)} MB, ${Math.round(performance.now() - t0)} ms`)
}
