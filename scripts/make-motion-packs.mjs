#!/usr/bin/env node
/**
 * Builds the motion packs the app ships pre-installed: Quaternius' Universal
 * Animation Library, volumes 1 and 2 (CC0), stripped to animation only.
 *
 *   node scripts/make-motion-packs.mjs <UAL1 .zip or folder> <UAL2 .zip or folder> [--out resources/motion-packs]
 *
 * For each volume it reads the glTF files (the mannequin mesh, its textures
 * and any FBX are dropped), keeps the skeleton and every clip (tracks that
 * never leave the rest pose removed, as when a project copies a clip) and
 * installs the result the same way "Install pack…" does: one folder per pack
 * with the stripped .glb files, the pack's LICENSE.txt, index.json (clip
 * facts for search_motion) and motion-pack.json. The app lists every folder
 * of `resources/motion-packs` as pre-installed (read-only, not removable;
 * see src/main/motion/index.ts). Re-running replaces the output folders.
 */
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const outIndex = args.indexOf('--out')
const out = resolve(outIndex >= 0 ? args[outIndex + 1] : join(root, 'resources', 'motion-packs'))
const sources = args.filter((a, i) => !a.startsWith('--') && (outIndex < 0 || i !== outIndex + 1))
if (sources.length !== 2) {
  console.error('Usage: node scripts/make-motion-packs.mjs <UAL1 .zip or folder> <UAL2 .zip or folder> [--out <dir>]')
  process.exit(1)
}

const PACKS = [
  { id: 'quaternius-ual1', name: 'Universal Animation Library', author: 'Quaternius', authorUrl: 'https://quaternius.com', homepage: 'https://quaternius.itch.io/universal-animation-library' },
  { id: 'quaternius-ual2', name: 'Universal Animation Library 2', author: 'Quaternius', authorUrl: 'https://quaternius.com', homepage: 'https://quaternius.com/packs/universalanimationlibrary2.html' },
]

// The engine's own glTF reader and writer are TypeScript: bundle a tiny entry with esbuild.
const work = mkdtempSync(join(tmpdir(), 'foliage-motion-packs-'))
try {
  const entry = join(work, 'entry.mjs')
  await build({
    stdin: {
      contents: `
        export { PackStore } from './src/main/motion/packs'
        export { GltfMotionSource, compactClip, writeMotionGlb } from './src/shared/motion'
        export { readZip } from './src/main/motion/zip'`,
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: entry,
    logLevel: 'warning',
  })
  const { PackStore, GltfMotionSource, compactClip, writeMotionGlb, readZip } = await import(pathToFileURL(entry).href)
  const { mkdir, readdir, readFile, writeFile } = await import('node:fs/promises')

  /** The pack's glTF files and license text, from a .zip or a folder. */
  async function readSource(path) {
    const files = []
    let license = null
    const take = (name, read) => {
      const base = name.split(/[\\/]/).pop() ?? ''
      if (/\.glb$/i.test(base)) files.push({ name: base, read })
      else if (/^licen[cs]e[^/\\]*\.txt$/i.test(base) && !license) license = read
    }
    if (statSync(path).isDirectory()) {
      const walk = async (dir) => {
        for (const e of await readdir(dir, { withFileTypes: true })) {
          const full = join(dir, e.name)
          if (e.isDirectory()) await walk(full)
          else take(e.name, async () => new Uint8Array(await readFile(full)))
        }
      }
      await walk(path)
    } else for (const e of readZip(new Uint8Array(await readFile(path)))) take(e.name, async () => e.read())
    return { files, license }
  }

  await mkdir(out, { recursive: true })
  const store = new PackStore(out)
  for (const [i, pack] of PACKS.entries()) {
    const source = resolve(sources[i])
    const { files, license } = await readSource(source)
    if (!files.length) throw new Error(`${source}: no .glb files found.`)
    if (!license) throw new Error(`${source}: no License.txt found; the license text must ship with the pack.`)
    const licenseText = new TextDecoder().decode(await license())
    if (!/CC0/i.test(licenseText)) throw new Error(`${source}: the license is not CC0; check it before shipping.`)
    const stripped = join(work, pack.id)
    await mkdir(stripped, { recursive: true })
    let before = 0
    let after = 0
    for (const f of files) {
      const bytes = await f.read()
      const motion = GltfMotionSource.fromBytes(bytes)
      if (!motion.clips.length) continue
      const clips = motion.clips.map((h) => compactClip(motion.clip(h.index), motion.rig))
      const glb = writeMotionGlb({ rig: motion.rig, clips, extras: { foliagePack: pack.id } })
      await writeFile(join(stripped, f.name), glb)
      before += bytes.byteLength
      after += glb.byteLength
    }
    await writeFile(join(stripped, 'License.txt'), licenseText)
    if (await store.info(pack.id)) await store.remove(pack.id)
    const info = await store.install(stripped, { id: pack.id, name: pack.name, author: pack.author, authorUrl: pack.authorUrl, homepage: pack.homepage })
    console.log(`${pack.id}: ${info.manifest.files.length} files, ${info.clips} clips, ${(before / 1048576).toFixed(1)} MB -> ${(after / 1048576).toFixed(1)} MB (${info.manifest.license})`)
  }
  let total = 0
  const sum = async (dir) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.isDirectory()) await sum(join(dir, e.name))
      else total += statSync(join(dir, e.name)).size
    }
  }
  await sum(out)
  console.log(`Wrote ${out} (${(total / 1048576).toFixed(1)} MB in all).`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
