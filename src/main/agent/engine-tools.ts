import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { EnvironmentSchema, Vec3Schema } from '../../shared/scene'
import { ENTITY_PRESETS } from '../../shared/scene-ops'
import type { EngineRpcMethod, EngineRpcParams } from '../../shared/engine-rpc'
import type { EngineInvoker } from './types'

const id = z.string().min(1).describe('Stable entity id, not its display name')
const ids = z.array(id).describe('Entity ids; an empty list means no entities')
const parent = id.nullable().optional().describe('Parent id; null moves to scene root; omitted preserves the current parent')
const transform = z.object({
  position: Vec3Schema.optional().describe('Local XYZ position in meters; Y-up, -Z forward'),
  rotation: Vec3Schema.optional().describe('Local XYZ Euler rotation in degrees'),
  scale: Vec3Schema.optional().describe('Local XYZ scale factors'),
}).strict()
const components = z.record(z.string(), z.unknown()).optional().describe('Merge component keys. Each supplied value REPLACES the entire component (no deep merge); null removes the key. Unspecified keys remain unchanged.')

export const engineSchemas = {
  describe_scene: {},
  get_entities: { ids },
  create_entity: { preset: z.enum(ENTITY_PRESETS), name: z.string().min(1).optional(), parent,
    transform: transform.optional(), components, select: z.boolean().optional() },
  update_entity: { id, patch: z.object({ name: z.string().min(1).optional(), enabled: z.boolean().optional(), transform: transform.optional(), components }).strict(), parent },
  delete_entities: { ids },
  // Zod 4 partial() still applies inner defaults. Strip those defaults so a
  // background-only patch never resets the scene's ambient lighting.
  set_environment: { environment: z.object({
    background: EnvironmentSchema.shape.background.removeDefault().optional(),
    ambientColor: EnvironmentSchema.shape.ambientColor.removeDefault().optional(),
    ambientIntensity: EnvironmentSchema.shape.ambientIntensity.removeDefault().optional(),
  }).strict() },
  select_entities: { ids, focus: z.boolean().optional().describe('Frame selection in the viewport') },
  capture_viewport: { maxSize: z.number().int().positive().max(4096).optional().describe('Maximum screenshot dimension in pixels') },
}

/** RPC failures become MCP tool errors, never escape a tool handler. */
export async function engineToolCall<M extends EngineRpcMethod>(invoke: EngineInvoker, method: M, params: EngineRpcParams<M>) {
  try {
    const result = await invoke(method, params)
    if (method === 'viewport.capture') {
      const screenshot = result as { base64: string; mimeType: string }
      return { content: [{ type: 'image' as const, data: screenshot.base64, mimeType: screenshot.mimeType }] }
    }
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
  }
}

export function createEngineServer(invoke: EngineInvoker) {
  return createSdkMcpServer({ name: 'engine', version: '1.0.0', tools: [
    tool('describe_scene', 'Describe the live open scene: path, environment, compact entities and selection. Call before targeted edits.', engineSchemas.describe_scene, (p) => engineToolCall(invoke, 'scene.describe', p)),
    tool('get_entities', 'Get full entities by stable id including transform and all components; reports missing ids.', engineSchemas.get_entities, (p) => engineToolCall(invoke, 'scene.getEntities', p)),
    tool('create_entity', `Create a live entity with undo support. Presets: ${ENTITY_PRESETS.join(', ')}. Transforms are local, meters, Y-up, right-handed, -Z forward, XYZ Euler degrees. Null parent is root; component overrides replace keys over the preset.`, engineSchemas.create_entity, (p) => engineToolCall(invoke, 'scene.createEntity', p)),
    tool('update_entity', 'Update a live entity. Only supplied fields change. Transform merges by vector field; components merge by key, replacing entire supplied components, null deletes a key. Parent omitted preserves hierarchy; null reparents to root.', engineSchemas.update_entity, (p) => engineToolCall(invoke, 'scene.updateEntity', p)),
    tool('delete_entities', 'Delete entities AND all descendants from the live scene. Undoable.', engineSchemas.delete_entities, (p) => engineToolCall(invoke, 'scene.deleteEntities', p)),
    tool('set_environment', 'Merge supplied scene environment fields. Colors are hex; ambientIntensity is nonnegative. Omitted fields remain unchanged.', engineSchemas.set_environment, (p) => engineToolCall(invoke, 'scene.setEnvironment', p)),
    tool('select_entities', 'Set editor selection by id; [] clears selection. Optionally focus the viewport on it.', engineSchemas.select_entities, (p) => engineToolCall(invoke, 'editor.select', p)),
    tool('capture_viewport', 'Capture the current live viewport as an image. Use after visual changes to check the result.', engineSchemas.capture_viewport, (p) => engineToolCall(invoke, 'viewport.capture', p)),
  ] })
}
