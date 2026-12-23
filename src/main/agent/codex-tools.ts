import { z } from 'zod'
import { explainIssues, readArguments, slimSchema } from './compact-tools'
import { engineTools } from './engine-tools'
import type { EngineInvoker } from './types'

/** A tool of Foliage's own for Codex. `shown`: as which tool of Claude Code the user is asked about it and sees it (default: an editor tool). */
export interface CodexProgram {
  tool: ReturnType<typeof engineTools>[number]
  shown?(args: Record<string, unknown>): { name: string; input: unknown }
}

type Output = { type: 'inputText'; text: string } | { type: 'inputImage'; imageUrl: string }
export interface ToolAnswer { success: boolean; contentItems: Output[] }
export const refused = (text: string): ToolAnswer => ({ success: false, contentItems: [{ type: 'inputText', text }] })

// List compact schemas, but validate against the original Zod objects, including
// refinements and limits that are intentionally omitted from the wire format.
export function codexTools(invoke: EngineInvoker, extra: ReturnType<typeof engineTools> = []) {
  const tools = new Map([...engineTools(invoke), ...extra].map(tool => [tool.name, { tool, schema: z.object(tool.inputSchema) }]))
  const definitions = Array.from(tools.values(), ({ tool, schema }) => ({
    type: 'function' as const, name: tool.name, description: tool.description,
    inputSchema: slimSchema(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' })),
  }))
  async function call(name: string, input: unknown, signal: AbortSignal,
    authorize?: (args: Record<string, unknown>) => Promise<string | null>, callId?: string): Promise<ToolAnswer> {
    const entry = tools.get(name)
    if (!entry) return refused('Unknown editor tool.')
    if (signal.aborted) return refused('Reply stopped.')
    const read = readArguments(entry.schema, input)
    if (read.error) return refused(read.error)
    const parsed = entry.schema.safeParse(read.args)
    if (!parsed.success) return refused(explainIssues(parsed.error, entry.schema, read.args))
    const denial = await authorize?.(parsed.data)
    if (denial !== undefined && denial !== null) return refused(denial)
    if (signal.aborted) return refused('Reply stopped.')
    const result = await entry.tool.handler(parsed.data, { signal, callId })
    const contentItems: Output[] = []
    for (const part of result.content) {
      if (part.type === 'text') contentItems.push({ type: 'inputText', text: part.text })
      if (part.type === 'image' && /^image\/(png|jpeg|webp)$/.test(part.mimeType)) {
        contentItems.push({ type: 'inputImage', imageUrl: 'data:' + part.mimeType + ';base64,' + part.data })
      }
    }
    if (read.note) contentItems.push({ type: 'inputText', text: read.note })
    return { success: !result.isError, contentItems }
  }
  return { definitions, call }
}
