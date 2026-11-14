/**
 * Engine RPC for surfaces (the agent's material_preview): renders the
 * material off screen under the open scene's light.
 */
import { surfaceRpcSchemas, type SurfaceRpcMethods } from '@shared/surface/rpc'
import { isMaterialPath, isTextureImagePath, resolveMaterialRef } from '@shared/material'
import { drawnLayers, describeWhere } from '@shared/surface/layers'
import { readProjectText } from '@/lib/project-files'
import { renderMaterialPreview } from '@/surfaces/material-preview'
import { DEV_HOOKS } from '@/lib/dev-hooks'

export const surfaceSchemas = surfaceRpcSchemas

export const surfaceHandlers = {
  async 'material.preview'(params: SurfaceRpcMethods['material.preview']['params']): Promise<SurfaceRpcMethods['material.preview']['result']> {
    const ref = params.material
    if (!ref.startsWith('builtin:') && !isMaterialPath(ref) && !isTextureImagePath(ref)) throw new Error(`"${ref}" is not a material: use "builtin:<name>", a .material.json file or an image.`)
    const { desc, error } = await resolveMaterialRef(ref, async (path) => {
      const text = await readProjectText(path)
      if (text === null) throw new Error('file not found')
      return text
    })
    const result = await renderMaterialPreview(ref, { view: params.view ?? 'set' })
    if (!result) throw new Error('The preview could not be drawn (no graphics context).')
    const layers = drawnLayers(desc.layers)
    const summary = [
      `${ref}: ${desc.builtin ? `base ${desc.builtin}` : desc.map ? 'image' : 'plain'}, color ${desc.color}, roughness ${desc.roughness}, tile ${desc.tileSize[0]} m`,
      layers.length ? `layers: ${layers.map((l) => `${l.name || l.material || 'wet'} (${describeWhere(l.where)}, ${Math.round(l.amount * 100)}%)`).join('; ')}` : 'no layers',
      params.view === 'sphere' ? 'View: one ball.' : 'View: ball 1.2 m and cube 1.1 m on a 7 x 5 m patch of ground, under the scene sun.',
    ].join('\n')
    const base64 = result.url.slice(result.url.indexOf(',') + 1)
    return { image: { mimeType: 'image/png', base64, width: params.view === 'sphere' ? 128 : 768, height: params.view === 'sphere' ? 128 : 432 }, problems: [...(error ? [error] : []), ...result.problems], summary }
  },
}

// Scripted checks (scripts/shot.mjs): window.__foliageSurfaces.
if (DEV_HOOKS) void import('@/surfaces/dev').then((m) => m.installSurfaceDevHooks())
