/**
 * The game's code for an export: one minified ES module, built once from the
 * same entry and module rules as Play (src/main/game), without a source map.
 */
import { statSync } from 'node:fs'
import { join } from 'node:path'
import type { Message } from 'esbuild'
import type { BuildMessage } from '@shared/play'
import type { EnginePaths } from '../game/engine-paths'
import { engineFolderLabels } from '../game/builder'
import { ENTRY_SPECIFIER, generateEntrySource, pickEntryFile, scanBehaviorFiles } from '../game/entry'
import { toBuildMessages } from '../game/messages'
import { scanObjectFiles } from '../game/object-files'
import { gamePlugin } from '../game/resolve'

export interface ExportBundle {
  ok: boolean
  js: string | null
  errors: BuildMessage[]
  warnings: BuildMessage[]
  /** Project-relative code files that went into the bundle (forward slashes). */
  codeFiles: string[]
}

export async function buildExportBundle(
  options: { projectRoot: string; projectName: string; mainScene: string; engine: EnginePaths; gameId?: string },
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
    objectFiles: await scanObjectFiles(projectRoot),
  })
  const context = { projectRoot, engineFolders: engineFolderLabels(engine) }
  const esbuild = await load()
  try {
    const result = await esbuild.build({
      entryPoints: [ENTRY_SPECIFIER],
      absWorkingDir: projectRoot,
      outfile: join(projectRoot, '__foliage_export__.js'),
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
      tsconfigRaw: { compilerOptions: { useDefineForClassFields: true, verbatimModuleSyntax: false } },
      define: { 'process.env.NODE_ENV': '"production"' },
      plugins: [gamePlugin({ projectRoot, engine, entrySource: () => entrySource })],
    })
    const js = result.outputFiles.find((file) => file.path.endsWith('.js'))?.text ?? null
    const codeFiles = Object.keys(result.metafile?.inputs ?? {})
      .filter((input) => !input.startsWith('foliage:') && !input.includes('node_modules') && !/^\.\.[\\/]/.test(input) && !/^[a-z]:/i.test(input) && !input.startsWith('/'))
      .map((input) => input.replaceAll('\\', '/'))
    return {
      ok: js !== null,
      js,
      errors: js === null ? [{ text: 'The bundler produced no output.' }] : [],
      warnings: toBuildMessages(result.warnings, context),
      codeFiles,
    }
  } catch (error) {
    if (!error || typeof error !== 'object' || !Array.isArray((error as { errors?: unknown }).errors)) throw error
    const failure = error as { errors: Message[]; warnings?: Message[] }
    return { ok: false, js: null, errors: toBuildMessages(failure.errors, context), warnings: toBuildMessages(failure.warnings ?? [], context), codeFiles: [] }
  }
}
