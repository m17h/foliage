/**
 * The game's code for an export: a minified ES module (game.js), built once
 * from the same entry and module rules as Play (src/main/game), without a
 * source map. Code the runtime loads only when used (import(): 3D navigation's
 * Recast with its WebAssembly, about 1 MB; the model simplifier) goes in
 * files of its own under engine/, fetched on first use, so a game that never
 * uses it does not download or parse it. A chunk that only holds navigation
 * is marked, so an export of a game without 3D scenes can leave it out (the
 * runtime then routes with its grid search).
 */
import { statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { Message } from 'esbuild'
import type { BuildMessage } from '@shared/play'
import { CONTROLS_FILE } from '@shared/controls'
import { PALETTE_FILE } from '@shared/kit2d/palette'
import { SLIDERS_FILE } from '@shared/sliders/format'
import { SOUND_BOOK_FILE } from '@shared/sound/book'
import { PACK_NAME } from '@shared/tilemap/pack'
import { TILE_PACK } from '@shared/terrain/format'
import type { EnginePaths } from '../game/engine-paths'
import { engineFolderLabels } from '../game/builder'
import { ENTRY_SPECIFIER, generateEntrySource, pickEntryFile, scanBehaviorFiles } from '../game/entry'
import { toBuildMessages } from '../game/messages'
import { scanDataFiles, scanFilterFiles, scanObjectFiles } from '../game/object-files'
import { gamePlugin, gameTsconfig } from '../game/resolve'
import { classifyPath } from './plan'

/** A file of code loaded on demand (`engine/<name>-<hash>.js`, next to game.js). */
export interface ExportChunk {
  /** Relative to game.js, forward slashes. */
  path: string
  text: string
  /** It only holds 3D navigation (Recast): games without 3D scenes can leave it out. */
  navigationOnly: boolean
}

export interface ExportBundle {
  ok: boolean
  /** game.js. */
  js: string | null
  /** Code loaded on demand. */
  chunks: ExportChunk[]
  errors: BuildMessage[]
  warnings: BuildMessage[]
  /** Project-relative code files that went into the bundle (forward slashes). */
  codeFiles: string[]
}

/** Files that have a fallback when absent. Explicitly list them so a static
 * host never has to distinguish an intentionally missing file from a typo. */
export function optionalExportFiles(files: readonly { path: string }[]): string[] {
  return files.map(file => file.path).filter(path =>
    path === CONTROLS_FILE || path === PALETTE_FILE || path === SLIDERS_FILE || path === SOUND_BOOK_FILE ||
    /\.(motion|animator)\.json$/i.test(path) || path.endsWith('/' + PACK_NAME) || path.endsWith('/' + TILE_PACK))
    .filter(path => classifyPath(path) === 'game')
}

export async function buildExportBundle(
  options: { projectRoot: string; projectName: string; mainScene: string; engine: EnginePaths; gameId?: string; projectFiles?: readonly { path: string }[] },
  load: () => Promise<typeof import('esbuild')> = () => import('esbuild'),
): Promise<ExportBundle> {
  const { projectRoot, engine } = options
  const behaviorFiles = await scanBehaviorFiles(projectRoot)
  const entryFile = pickEntryFile((name) => {
    try {
      return statSync(join(projectRoot, name)).isFile()
    } catch {
      return false
    }
  })
  const entrySource = generateEntrySource({
    projectName: options.projectName,
    mainScene: options.mainScene,
    gameId: options.gameId,
    behaviorFiles,
    entryFile,
    optionalFiles: options.projectFiles && optionalExportFiles(options.projectFiles),
    objectFiles: await scanObjectFiles(projectRoot),
    filterFiles: await scanFilterFiles(projectRoot),
    dataFiles: await scanDataFiles(projectRoot),
  })
  const context = { projectRoot, engineFolders: engineFolderLabels(engine) }
  const esbuild = await load()
  try {
    const result = await esbuild.build({
      entryPoints: [ENTRY_SPECIFIER],
      absWorkingDir: projectRoot,
      outdir: join(projectRoot, '__foliage_export__'),
      entryNames: 'game',
      chunkNames: 'engine/[name]-[hash]',
      splitting: true,
      bundle: true,
      write: false,
      metafile: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      sourcemap: false,
      legalComments: 'eof',
      logLevel: 'silent',
      charset: 'utf8',
      tsconfigRaw: gameTsconfig(engine),
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [gamePlugin({ projectRoot, engine, entrySource: () => entrySource })],
    })
    const outdir = join(projectRoot, '__foliage_export__')
    const rel = (path: string) => relative(outdir, path).split(sep).join('/')
    const js = result.outputFiles.find((file) => rel(file.path) === 'game.js')?.text ?? null
    const outputs = result.metafile?.outputs ?? {}
    const outputOf = (path: string) => Object.entries(outputs).find(([out]) => rel(join(projectRoot, out)) === path)?.[1]
    const isNavigation = (input: string) => /[\\/]@recast-navigation[\\/]/.test(input)
    const chunks: ExportChunk[] = result.outputFiles
      .filter((file) => file.path.endsWith('.js') && rel(file.path) !== 'game.js')
      .map((file) => {
        const path = rel(file.path)
        const output = outputOf(path)
        const inputs = Object.keys(output?.inputs ?? {})
        // A package's entry that only re-exports its other chunks has no inputs of its own: its entry point says what it is.
        const navigationOnly = output?.entryPoint ? isNavigation(output.entryPoint) : inputs.length > 0 && inputs.every(isNavigation)
        return { path, text: file.text, navigationOnly }
      })
    const codeFiles = Object.keys(result.metafile?.inputs ?? {})
      .filter((input) => !input.startsWith('foliage:') && !input.includes('node_modules') && !/^\.\.[\\/]/.test(input) && !/^[a-z]:/i.test(input) && !input.startsWith('/'))
      .map((input) => input.replaceAll('\\', '/'))
    return {
      ok: js !== null,
      js,
      chunks,
      errors: js === null ? [{ text: 'The bundler produced no output.' }] : [],
      warnings: toBuildMessages(result.warnings, context),
      codeFiles,
    }
  } catch (error) {
    if (!error || typeof error !== 'object' || !Array.isArray((error as { errors?: unknown }).errors)) throw error
    const failure = error as { errors: Message[]; warnings?: Message[] }
    return { ok: false, js: null, chunks: [], errors: toBuildMessages(failure.errors, context), warnings: toBuildMessages(failure.warnings ?? [], context), codeFiles: [] }
  }
}
