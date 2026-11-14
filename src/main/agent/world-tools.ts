/**
 * Agent tool for world building: place copies of reusable objects, models
 * or Shapes on whatever surface is below (exact spots or scattered), or
 * arrange existing objects. Everything else about reusable objects is plain
 * files (engine_reference("objects")).
 */
import { worldRpcSchemas, type WorldRpcMethods } from '../../shared/objects/rpc'
import { compactTool } from './compact-tools'
import type { EngineInvoker } from './types'

export function worldTools(invoke: EngineInvoker) {
  return [
    compactTool(
      'place_objects',
      'Put copies of reusable objects (.object.json), models or Shapes into the live 3D scene, each standing on what is below (terrain, Shapes, models), at points or scattered, in one undo step; or arrange: ground, align, distribute, save as reusable, unlink. Formats, linking, spawning: engine_reference("objects").',
      worldRpcSchemas['world.place'].shape,
      { topic: 'objects', loose: { scatter: '{center: [x, z], radius, count, spacing?, seed?}', arrange: 'Act on existing: {ids, do: ground|align|distribute|save|unlink, axis?, edge?: min|center|max, file?}' } },
      async (p) => {
        try {
          const r = (await invoke('world.place', p)) as WorldRpcMethods['world.place']['result']
          return { content: [{ type: 'text' as const, text: JSON.stringify(r) }] }
        } catch (error) {
          return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
        }
      },
    ),
  ]
}
