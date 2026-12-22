/**
 * Agent tools for surfaces. Materials (with layers) and decals are plain
 * project files and scene components the agent writes directly
 * (engine_reference("materials")); the one tool lets it SEE a material.
 */
import { z } from 'zod'
import { surfaceRpcSchemas, type SurfaceRpcMethods } from '../../shared/surface/rpc'
import { MaterialFieldsSchema, BUILTIN_MATERIALS, LAYER_ONLY_BUILTINS } from '../../shared/material'
import { PRESET_INFO, PRESET_MATERIALS } from '../../shared/surface/presets'
import { BUILTIN_DECALS, DECAL_INFO, DecalComponentSchema } from '../../shared/surface/decal'
import { SurfaceComponentSchema } from '../../shared/surface/component'
import { SurfaceLayerSchema, SurfaceRuleObjectSchema } from '../../shared/surface/layers'
import { compactTool, referenceText } from './compact-tools'
import type { EngineInvoker } from './types'

const MATERIALS_INTRO = `Materials: a mesh component's "material" (and a model part, a terrain layer, a decal fill) names one: "builtin:<name>", a project *.material.json, or an image. Files: {"format":"foliage.material","version":1, ...fields}; every field optional, missing ones come from "base" (a built-in). Write them under assets/materials/; the viewport and a running game reload them. A wrong file is reported to you right after you write it (and in the editor's console); the mesh falls back to its plain color meanwhile.
Built-ins: ${BUILTIN_MATERIALS.filter((b) => !LAYER_ONLY_BUILTINS.includes(b)).join(', ')} (and "cracks", made to be a layer: amount 0.5 shows only its lines).
Ready-made layered materials (a base to tune: copy one into a file and give it this game's colors and wear): ${PRESET_MATERIALS.map((p) => `builtin:${p} (${PRESET_INFO[p].description})`).join('; ')}.
LAYERS: "layers" (bottom first, at most 4 drawn) put other materials on top of the base where rules say. A layer: material (any reference; a file gives its base) or "wetness" alone (water: darker, glossy, flat; puddles pool in low spots); "where": rules that must all agree, each a string shorthand or an object: top (faces turned up), bottom, slope {min,max degrees}, height {above,below world meters,fade}, crevices (cracks, gaps, mortar, hollows of models), edges (box/cylinder edges exactly, model ridges, high spots of the texture), patches {size meters, seed}, painted {channel 0-3: painted by hand in the editor}; any rule takes "not":true. No rules: everywhere. amount 0..1 (how much of the allowed area), depth 0..1 (settles into the low parts of what is below first: moss fills cracks before covering stones), blend 0..1 (soft edge), breakup 0..1 (ragged edge), color (tint), tileSize. "hidden": true keeps it but does not draw it.
Richness: detail 0..1 (close-up grain), variation 0..1 (large color changes over big areas), noRepeat true (hide tiling). mapping: world (default; three-sided projection in world meters, seamless across blocks), uv (the mesh's UVs; tileSize = repeats), object (projected in the object's own space: moves with it, for animated models).
Per object, the "surface" component: materials {"<model part name>"|"*": ref} gives any part of a model a Foliage material (part names are the model file's material names); paint {file, rev} is the editor brush's mask (do not write it by hand); ground {blend meters, darken 0..1} makes rocks, walls and props sit in the terrain under them (they take its colors near the ground, no hard line, and shade where they touch); decals true lets a moving object (body, character, animated model) take decals, which it otherwise does not.
DECALS: an object with a "decal" component projects an image down its own -Y axis onto Shapes, models and terrain. Its transform is the box: scale X = width, Z = length, Y = how deep it reaches (keep about 0.5-1); rotate it to put it on a wall (rotation [90,0,0] faces +Z). Make one with create_entity preset "empty" plus components.decal. Built-in images: ${BUILTIN_DECALS.map((d) => `builtin:${d} (${DECAL_INFO[d].description})`).join('; ')}; or any project image (its alpha is the shape). path, tracks and footprints repeat along the box's length (stretch Z; footprints about 0.6 m wide). Later decals draw over earlier ones; "order" overrides. Hundreds are cheap.
Check the look: material_preview shows a material on a ball, a cube and ground under the scene's sun; capture_viewport shows the scene.
Examples:
assets/materials/old-wall.material.json: {"format":"foliage.material","version":1,"base":"brick","noRepeat":true,"variation":0.5,"layers":[{"name":"Moss","material":"builtin:moss","where":["crevices"],"amount":0.6,"depth":0.9},{"name":"Soot","material":"builtin:dirt","where":["top",{"on":"height","below":0.6}],"amount":0.5,"color":"#4a4038"}]}
Snow above 40 m on steep rock: {"base":"rock","layers":[{"material":"builtin:snow","where":["top",{"on":"height","above":40,"fade":4}],"amount":0.7}]}
Rain-soaked floor: {"base":"stone","layers":[{"wetness":0.5,"amount":1,"depth":0},{"wetness":1,"where":["crevices"],"amount":0.7,"depth":1}]}
A puddle decal: components {"decal":{"image":"builtin:puddle"}}, transform {"position":[2,0,1],"scale":[2.5,0.6,1.8]}
Moss patch on a wall: components {"decal":{"image":"builtin:splotch","material":"builtin:moss"}}, rotation [90,0,0], scale [1.5,0.6,1.5]
A model's body made rusty: components {"surface":{"materials":{"Body":"builtin:rusty-metal"}}}
Game code: entity.mesh.material = game.material("builtin:snowy-rock") swaps a Shape's material; game.spawn({components:{decal:{image:"builtin:scorch"}}, transform:{...}}) makes a decal (bullet holes, footprints, scorch marks).`

export function materialsReference(): string {
  return [
    referenceText('Material file fields (*.material.json)', MaterialFieldsSchema, { intro: MATERIALS_INTRO, omit: ['layers'] }),
    referenceText('Layer fields (layers[])', SurfaceLayerSchema, { omit: ['where'] }),
    referenceText('Layer rules (where[]: a kind as a string, or {on, ...})', z.array(SurfaceRuleObjectSchema), { discriminator: 'on' }),
    referenceText('Decal component (components.decal)', DecalComponentSchema),
    referenceText('Surface component (components.surface)', SurfaceComponentSchema),
  ].join('\n\n')
}

type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }

export function surfaceTools(invoke: EngineInvoker) {
  return [
    compactTool(
      'material_preview',
      'See a material: a picture of it on a ball, a cube and a patch of ground under the open scene\'s sun (or one ball), with its layers in words. Use it after writing or changing a material file. Fields of materials, layers, decals: engine_reference("materials").',
      surfaceRpcSchemas['material.preview'].shape,
      {},
      async (p) => {
        try {
          const r = (await invoke('material.preview', p)) as SurfaceRpcMethods['material.preview']['result']
          const content: Content[] = [{ type: 'text', text: `${r.summary}${r.problems.length ? `\nProblems: ${r.problems.join(' | ')}` : ''}` }, { type: 'image', data: r.image.base64, mimeType: r.image.mimeType }]
          return { content }
        } catch (error) {
          return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
        }
      },
    ),
  ]
}

export function surfaceToolLabels(p: Record<string, unknown>): Record<string, string> {
  return { material_preview: `Preview material ${JSON.stringify(typeof p.material === 'string' ? p.material : '')}` }
}
