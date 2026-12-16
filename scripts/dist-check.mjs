#!/usr/bin/env node
/**
 * Checks a packed Foliage app has everything it needs at runtime. Runs
 * automatically after electron-builder packs the app (electron-builder.yml →
 * afterPack) and fails the build with a plain list of what is missing.
 *
 *   node scripts/dist-check.mjs <unpacked app folder> [platform] [arch]
 *   e.g. node scripts/dist-check.mjs release/0.1.0/win-unpacked
 *
 * Checked: the app archive and that its code is a normal build (no
 * development automation), esbuild's program unpacked for the target chip,
 * the engine files games are built from (runtime, shared, three, Rapier, zod,
 * model decoders), the motion packs, that no Claude Code program
 * was bundled, and (Windows installers) that the app knows where its updates are.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** electron-builder's Arch enum. */
const ARCH_NAMES = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64', 4: 'universal' }

function resourcesDir(appOutDir, platform) {
  if (platform !== 'darwin') return join(appOutDir, 'resources')
  const app = readdirSync(appOutDir).find((name) => name.endsWith('.app'))
  return app ? join(appOutDir, app, 'Contents', 'Resources') : join(appOutDir, 'Contents', 'Resources')
}

/** Bare package imports (static and dynamic) of compiled code, parsed by esbuild (text inside strings does not count). */
async function packageImports(code) {
  const esbuild = await import('esbuild')
  const found = new Set()
  await esbuild.build({
    stdin: { contents: code, loader: 'js' },
    bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent',
    plugins: [{
      name: 'collect',
      setup(build) {
        build.onResolve({ filter: /.*/ }, (args) => {
          if (args.kind === 'entry-point') return undefined
          if (!/^[./]/.test(args.path) && !isBuiltin(args.path) && args.path !== 'electron') found.add(args.path)
          return { path: args.path, external: true }
        })
      },
    }],
  })
  return [...found]
}

/** The file a package's `exports` gives for a path such as "./client/index.js" (how Node's `import` picks it), or null. */
function exportTarget(exports, path) {
  const pick = (entry) => {
    if (typeof entry === 'string' || !entry) return entry ?? null
    if (Array.isArray(entry)) return entry.map(pick).find(Boolean) ?? null
    const key = Object.keys(entry).find((condition) => ['import', 'node', 'module-sync', 'default'].includes(condition) && pick(entry[condition]))
    return key ? pick(entry[key]) : null
  }
  if (!exports) return null
  if (typeof exports === 'string' || !Object.keys(exports).some((key) => key.startsWith('.'))) return path === '.' ? pick(exports) : null
  if (path in exports) return pick(exports[path])
  for (const [key, entry] of Object.entries(exports)) {
    const [head, tail] = key.split('*')
    if (tail !== undefined && path.startsWith(head) && path.endsWith(tail) && path.length >= key.length) {
      return pick(entry)?.replaceAll('*', path.slice(head.length, path.length - tail.length)) ?? null
    }
  }
  return null
}

/**
 * Why a packed app could not find its updates, or null. Without resources/app-update.yml it would
 * never offer any, and nobody would notice until the next release.
 */
function updateFeedProblem(resources) {
  const file = join(resources, 'app-update.yml')
  if (!existsSync(file)) return 'The app does not know where its updates are (app-update.yml; see win.publish in electron-builder.yml)'
  const feed = require('js-yaml').load(readFileSync(file, 'utf8')) ?? {}
  if (feed.updaterCacheDirName !== 'foliage-updater') return `Updates would be kept in "${feed.updaterCacheDirName}"; the uninstaller removes "foliage-updater" (installer.nsh)`
  // The two builds of scripts/check-update.mjs read from this computer.
  if (feed.provider === 'generic' && /^http:\/\/127\.0\.0\.1:\d+$/.test(feed.url)) return null
  const [, owner, repo] = /RELEASES = \{ owner: '([^']+)', repo: '([^']+)' \}/.exec(readFileSync(join(root, 'src', 'shared', 'updates.ts'), 'utf8')) ?? []
  return feed.provider === 'github' && owner && feed.owner === owner && feed.repo === repo ? null
    : `The app would look for updates in ${JSON.stringify(feed)}, not in the repository of src/shared/updates.ts (${owner}/${repo})`
}

/** Problems found in a packed app (empty: all good). `updates`: it goes into a Windows installer, so it must know where its updates are. */
export async function checkPackedApp(appOutDir, platform = process.platform, arch = process.arch, { updates = false } = {}) {
  const problems = []
  const resources = resourcesDir(appOutDir, platform)
  const need = (path, what) => {
    if (!existsSync(join(resources, ...path.split('/')))) problems.push(`${what} is missing (${path})`)
  }

  need('app.asar', 'The app archive')
  if (existsSync(join(resources, 'app.asar'))) {
    const asar = require('@electron/asar')
    const files = asar.listPackage(join(resources, 'app.asar')).map((f) => f.replaceAll('\\', '/'))
    if (!files.includes('/out/main/index.js')) problems.push('The compiled app (out/main/index.js) is not in the archive')
    if (!files.some((f) => f.startsWith('/out/renderer/'))) problems.push('The editor page (out/renderer) is not in the archive')
    if (files.some((f) => /\/claude-agent-sdk-[^/]+\//.test(f))) problems.push('A Claude Code program was bundled; Foliage must use the user\'s own Claude Code')
    for (const name of ['esbuild', 'resedit', 'chokidar', 'zod', '@anthropic-ai/claude-agent-sdk', 'electron-updater']) {
      if (!files.includes(`/node_modules/${name}/package.json`)) problems.push(`The package ${name} is not in the archive`)
    }
    const main = !files.includes('/out/main/index.js') ? '' : asar.extractFile(join(resources, 'app.asar'), join('out', 'main', 'index.js')).toString('utf8')
    if (main.includes('FOLIAGE_ENGINE_CALLS')) problems.push('The app was built with development automation (VITE_FOLIAGE_DEV_HOOKS); run a normal `npm run build` first')
    // The version the app shows comes from the compile, the one updates compare from package.json.
    const { version } = JSON.parse(asar.extractFile(join(resources, 'app.asar'), 'package.json').toString('utf8'))
    if (main && !main.includes(JSON.stringify(version))) problems.push(`The app was not compiled as version ${version}`)
    // Every package the compiled main code imports must be in the archive (installers leave
    // some folders out of packages, such as `examples`).
    for (const file of files.filter((f) => /^\/out\/main\/[^/]+\.js$/.test(f))) {
      const code = asar.extractFile(join(resources, 'app.asar'), join(...file.split('/').filter(Boolean))).toString('utf8')
      for (const spec of await packageImports(code)) {
        const parts = spec.split('/')
        const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
        const sub = spec.slice(name.length)
        const manifest = `/node_modules/${name}/package.json`
        const { exports } = files.includes(manifest) ? JSON.parse(asar.extractFile(join(resources, 'app.asar'), join(...manifest.split('/').filter(Boolean))).toString('utf8')) : {}
        const mapped = exportTarget(exports, `.${sub}`)
        const target = mapped ? `/node_modules/${name}/${mapped.replace(/^\.\//, '')}` : /\.[cm]?js$|\.json$/.test(sub) ? `/node_modules/${spec}` : manifest
        if (!files.includes(target)) problems.push(`${file.slice(1)} imports "${spec}", which is not in the archive`)
      }
    }
  }

  const archs = arch === 'universal' ? ['x64', 'arm64'] : [arch]
  for (const a of archs) {
    const program = platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild'
    need(`app.asar.unpacked/node_modules/@esbuild/${platform}-${a}/${program}`, `esbuild's program for ${platform}-${a} (game code cannot be built without it; install @esbuild/${platform}-${a})`)
  }

  const feedProblem = updates ? updateFeedProblem(resources) : null
  if (feedProblem) problems.push(feedProblem)

  need('engine/runtime/boot.ts', 'The engine runtime')
  need('engine/runtime/index.ts', 'The engine runtime')
  need('engine/runtime/builtin', 'The built-in behaviors')
  need('engine/shared/play.ts', 'The engine\'s shared files')
  need('engine/node_modules/three/package.json', 'three.js for games')
  need('engine/node_modules/three/build/three.module.js', 'three.js for games')
  need('engine/node_modules/three/examples/jsm/libs/draco/draco_decoder.wasm', 'The model decoders')
  need('engine/node_modules/three/examples/jsm/libs/basis/basis_transcoder.wasm', 'The texture decoders')
  need('engine/node_modules/@dimforge/rapier3d-compat/package.json', 'Rapier physics for games')
  need('engine/node_modules/zod/package.json', 'zod for games')
  need('engine/node_modules/@recast-navigation/core/package.json', '3D navigation for games')
  need('engine/node_modules/@recast-navigation/generators/package.json', '3D navigation for games')
  need('engine/node_modules/@recast-navigation/wasm/dist/recast-navigation.wasm-compat.js', '3D navigation for games')
  // The type check of game code (src/main/game/engine-types.ts).
  need('engine/node_modules/@types/three/index.d.ts', 'three.js types for checking game code')
  need('engine/node_modules/zod/index.d.cts', 'zod types for checking game code')
  for (const a of archs) {
    need(`engine/node_modules/@typescript/typescript-${platform}-${a}/lib/${platform === 'win32' ? 'tsc.exe' : 'tsc'}`, `TypeScript's compiler for ${platform}-${a} (game code types cannot be checked without it)`)
    need(`engine/node_modules/@typescript/typescript-${platform}-${a}/lib/lib.dom.d.ts`, `TypeScript's library declarations for ${platform}-${a}`)
  }
  const packs = join(resources, 'motion-packs')
  if (!existsSync(packs) || !readdirSync(packs).some((d) => statSync(join(packs, d)).isDirectory())) problems.push('The bundled motion packs are missing (motion-packs)')
  if (existsSync(join(resources, 'engine', 'runtime')) && readdirSync(join(resources, 'engine', 'runtime'), { recursive: true }).some((f) => String(f).endsWith('.test.ts'))) {
    problems.push('Test files were copied into the engine folder')
  }
  return problems
}

/** electron-builder afterPack hook. */
export default async function afterPack(context) {
  const platform = context.electronPlatformName
  const arch = ARCH_NAMES[context.arch] ?? process.arch
  // electron-builder writes app-update.yml before this hook, and only when it makes an installer (not for --dir).
  const updates = platform === 'win32' && context.targets.some((target) => target.name === 'nsis')
  const problems = await checkPackedApp(context.appOutDir, platform, arch, { updates })
  if (problems.length) throw new Error(`The packed app is incomplete:\n- ${problems.join('\n- ')}`)
  console.log(`  • Foliage package check passed (${platform}-${arch})`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, platform = process.platform, arch = process.arch] = process.argv.slice(2)
  if (!dir) {
    console.error('Usage: node scripts/dist-check.mjs <unpacked app folder> [platform] [arch]')
    process.exit(2)
  }
  const problems = await checkPackedApp(resolve(dir), platform, arch)
  if (problems.length) {
    console.error(`The packed app is incomplete:\n- ${problems.join('\n- ')}`)
    process.exit(1)
  }
  console.log('Package check passed.')
}
