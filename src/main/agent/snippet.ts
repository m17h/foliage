/**
 * Code an agent runs inside the running game (play_game input `run` and `until`): TypeScript or JavaScript,
 * an expression ("game.score") or statements with a return, made into a module the game page can import.
 */
import type { TransformFailure } from 'esbuild'

const SCOPE = '{ game, THREE, engine, entity, input }'

export async function gameSnippet(code: string): Promise<string> {
  const { transform } = await import('esbuild')
  const options = { loader: 'ts', target: 'es2022', format: 'esm', logLevel: 'silent' } as const
  try {
    return (await transform(`export default async (${SCOPE}) => {\nreturn (${code.trim().replace(/;+$/, '')}\n)\n}`, options)).code
  } catch { /* statements, then */ }
  try {
    return (await transform(`export default async (${SCOPE}) => {\n${code}\n}`, options)).code
  } catch (error) {
    const first = (error as TransformFailure).errors?.[0]
    if (!first) throw error
    const line = first.location ? ` (line ${first.location.line - 1}: ${first.location.lineText.trim().slice(0, 120)})` : ''
    throw new Error(`The code to run in the game has a mistake: ${first.text}${line}`)
  }
}
