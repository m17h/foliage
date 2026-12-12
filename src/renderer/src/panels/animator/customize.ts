/**
 * "Customize this behavior": copies an engine behavior's code into the
 * project's behaviors/ folder. The copy has the same name, so it replaces the
 * engine's everywhere in this project (cards, scenes, play) with the same
 * settings; it is then the project's to change (by hand or with the agent).
 */
import { currentAiOrigin } from '@/store/ai-edits'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { BUILTIN_SOURCES } from './builtin-sources'

export interface CustomizeResult {
  path: string
  /** False when the project already had the file (left as it is). */
  created: boolean
}

export async function customizeBehavior(name: string): Promise<CustomizeResult> {
  const source = BUILTIN_SOURCES[name]
  if (!source) throw new Error(`"${name}" is not one of the engine's behaviors.`)
  const path = `behaviors/${name}.ts`
  if ((await readProjectText(path)) !== null) return { path, created: false }
  const result = await bridge.invoke('project:makeFiles', [{ path, text: source }], null, currentAiOrigin())
  if (!result.ok) throw new Error(result.error)
  return { path, created: true }
}
