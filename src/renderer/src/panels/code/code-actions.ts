/** Actions on code files shared by the code view, Assets and behavior cards. */
import { toast } from '@/components/ui'
import { bridge } from '@/lib/bridge'
import { BUILTIN_SOURCES } from '../animator/builtin-sources'
import { codeSource } from './code-model'
import { openCodeView, openEngineCode } from './code-store'

/** Opens a project file in the user's editor (VS Code or a safe app, main/project/open-in-editor.ts), telling how it went. */
export async function openInMyEditor(path: string, line?: number): Promise<void> {
  try {
    const result = await bridge.invoke('project:openInEditor', path, line)
    if (result.ok) toast.success(`Opened in ${result.value.app}`, { duration: 2200 })
    else toast.error('Could not open the file', { description: result.error })
  } catch (error) {
    toast.error('Could not open the file', { description: error instanceof Error ? error.message : String(error) })
  }
}

const hasBuiltin = (name: string) => Object.hasOwn(BUILTIN_SOURCES, name)

/** The code a behavior card can show (its project file, or the engine's built-in code), or null. */
export function behaviorCode(source: string | undefined, name: string): ReturnType<typeof codeSource> {
  return codeSource(source, name, hasBuiltin)
}

/** "View code" on a behavior card. */
export function viewBehaviorCode(source: string | undefined, name: string): void {
  const where = behaviorCode(source, name)
  if (!where) return
  if ('engine' in where) openEngineCode(where.engine)
  else openCodeView(where.path)
}
