/**
 * One script out of a program and the project files it imports. The files come as text, so the
 * bundler never looks at the disk; errors are led back to the line of the file they happened in.
 */
import { SourceMap } from 'node:module'
import type { Plugin } from 'esbuild'
import { importCandidates } from '@shared/program/code'
import { packageFile } from '@shared/program/packages'

export interface BundledProgram {
  /** Statements that leave the module's exports in `__foliageProgram`. */
  code: string
  /** The place in a file for a place in `code` (lines and columns from 1). */
  where(line: number, column: number): { file: string; line: number } | null
}

const LOADERS = { js: 'js', mjs: 'js', ts: 'ts', json: 'json' } as const

function inMemory(files: Record<string, string>): Plugin {
  return {
    name: 'project',
    setup(build) {
      build.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
        if (kind === 'entry-point') return { path, namespace: 'project' }
        const found = importCandidates(importer, path).find((c) => Object.hasOwn(files, c))
        if (found) return { path: found, namespace: 'project' }
        return { errors: [{ text: /^\.{0,2}\//.test(path) || /\.(?:js|mjs|ts|json)$/.test(path) ? `there is no "${path}" in the project` : `there is no "${path}" in the project${path.startsWith('node:') || !packageFile(path) ? '. A program runs without Node\'s own modules' : `. If it is an npm package, install it there first: npm install ${path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/')}`}` }] }
      })
      build.onLoad({ filter: /.*/, namespace: 'project' }, ({ path }) => ({ contents: files[path]!, loader: LOADERS[path.split('.').pop()!.toLowerCase() as keyof typeof LOADERS] ?? 'js' }))
    },
  }
}

/** Throws with file and line for code that does not parse, or imports what is not there. */
export async function bundleProgram(entry: string, files: Record<string, string>): Promise<BundledProgram> {
  if (!Object.hasOwn(files, entry)) throw new Error(`There is no ${entry}. Write the program there: export default function (audio, dsp) { … }`)
  const esbuild = await import('esbuild')
  let out
  try {
    out = await esbuild.build({
      entryPoints: [entry],
      plugins: [inMemory(files)],
      bundle: true,
      write: false,
      outfile: 'program.js',
      format: 'iife',
      globalName: '__foliageProgram',
      sourcemap: 'external',
      platform: 'neutral',
      target: 'chrome120',
      charset: 'utf8',
      logLevel: 'silent',
      legalComments: 'none',
    })
  } catch (error) {
    const { errors } = error as { errors?: { text: string; location: { file: string; line: number } | null }[] }
    if (!errors?.length) throw error
    throw new Error(errors.slice(0, 3).map(({ text, location }) => `${location ? `${location.file.replace(/^project:/, '')}:${location.line}: ` : ''}${text}`).join('\n'), { cause: error })
  }
  const code = out.outputFiles.find((f) => f.path.endsWith('.js'))!.text
  const map = new SourceMap(JSON.parse(out.outputFiles.find((f) => f.path.endsWith('.map'))!.text))
  return {
    code,
    where(line, column) {
      const found = map.findEntry(line - 1, column - 1)
      return 'originalSource' in found ? { file: found.originalSource.replace(/^project:/, ''), line: found.originalLine + 1 } : null
    },
  }
}
