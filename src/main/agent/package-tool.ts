/** npm packages for the game's code, for both AIs (project/packages.ts). The user is asked first (permissions.ts). */
import { tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { changePackages, PackageError } from '../project/packages'

export const PACKAGE_TOOL = 'install_packages'

export function packageTool(cwd: string, signal: AbortSignal) {
  return tool(PACKAGE_TOOL,
    'Add or remove npm packages the game\'s code imports. Works without Node or npm on the computer; don\'t use npm itself. Only packages that run in a browser work in a game. Without names: downloads what package.json lists.', {
      packages: z.array(z.string().min(1).max(200)).max(100).optional().describe('npm names to add, a version optional: "simplex-noise", "simplex-noise@4"'),
      remove: z.array(z.string().min(1).max(200)).max(100).optional(),
    }, async ({ packages: add, remove }) => {
      try {
        const { packages, notes } = await changePackages(cwd, { add, remove }, { signal })
        const has = packages.map((p) => `${p.name} ${p.version ?? '(not installed)'}${p.license ? ` (license: ${p.license})` : ''}`).join('\n')
        return { content: [{ type: 'text' as const, text: [
          has ? `Packages of the game:\n${has}` : 'The game has no packages.',
          ...notes,
          ...(add?.length ? ['Import by name, then check_game_code: it says when a package can\'t run in a game.'] : []),
        ].join('\n\n') }] }
      } catch (error) {
        return { isError: true, content: [{ type: 'text' as const, text: error instanceof PackageError ? error.message : 'The packages could not be changed.' }] }
      }
    })
}
