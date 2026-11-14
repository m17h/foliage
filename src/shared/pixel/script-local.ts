/**
 * Runs a paint script IN THE CURRENT PROCESS, with no isolation. Only for
 * unit tests and development scripts that need the exact sandbox wrapper
 * and API. The app never uses this: scripts run in the sandbox
 * (src/main/pixel/sandbox.ts).
 */
import { createPaintApi, mapScriptLine, wrapScript, type PaintInput, type PaintOutput } from './script-runtime'

export function runPaintScriptLocally(input: PaintInput, source: string, modules: { path: string; source: string }[] = []): PaintOutput {
  const { code, map } = wrapScript(source, modules)
  const scope: { __paintMain?: (api: Record<string, unknown>) => void } = {}
  try {
    new Function('self', code)(scope)
  } catch (err) {
    throw new Error(`Syntax error: ${(err as Error).message}`)
  }
  const { api, collect } = createPaintApi(input)
  try {
    scope.__paintMain!(api)
  } catch (err) {
    const stack = (err as Error).stack ?? ''
    const line = /<anonymous>:(\d+):(\d+)/.exec(stack)
    const at = line ? mapScriptLine(Number(line[1]) - 2, map) : null
    throw new Error(`${at ? `${at}: ` : ''}${(err as Error).message}`)
  }
  return collect()
}
