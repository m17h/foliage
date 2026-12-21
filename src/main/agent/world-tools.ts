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
      'Put many things into the live scene in one undo step, at points or scattered by rules (an area, a spacing, avoid paths/buildings/each other): 3D: reusable objects, models, Shapes standing on what is below; 2D: also 2D kit/<id>, sprite sheets, images, builtin: art, at [x, y], drawn lower-in-front in top-down scenes, solid: base colliders. Use it before placing by script; script only a layout it cannot express. arrange (3D): ground, align, distribute, save as reusable, unlink. engine_reference("objects").',
      worldRpcSchemas['world.place'].shape,
      { topic: 'objects', loose: { scatter: '{rect: [x0, y0, x1, y1] | center: [x, y] + radius, count, spacing?, seed?}', arrange: '{ids, do: ground|align|distribute|save|unlink|split, axis?, edge?, file?}' } },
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
