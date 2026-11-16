/**
 * The exported game's main script: shell/main.ts, shipped inside the editor
 * as text and compiled to CommonJS when exporting (esbuild is already part of
 * the editor for building game code).
 */
import shellTs from './shell/main.ts?raw'

export async function compileShell(load: () => Promise<typeof import('esbuild')> = () => import('esbuild')): Promise<string> {
  const esbuild = await load()
  const result = await esbuild.transform(shellTs, {
    loader: 'ts',
    format: 'cjs',
    platform: 'node',
    target: 'node20',
    define: { __FOLIAGE_GAME_SHELL__: 'true' },
    legalComments: 'none',
    charset: 'utf8',
  })
  return `// The main script of a game made with Foliage. Generated; see the README for how to play.\n${result.code}`
}
