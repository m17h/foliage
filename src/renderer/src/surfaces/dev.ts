/**
 * Scripted checks (scripts/shot.mjs, `npm run dev`): `window.__foliageSurfaces`
 * sets the viewport's wetness, starts painting an object, adds decals and
 * reaches the scene's surface system. Left out of normal production builds
 * (DEV_HOOKS).
 */
import { DEV_HOOKS } from '@/lib/dev-hooks'
import { setSurfaceWetness, surfaceWetness } from '@runtime/render/surfaces/wetness'
import { SurfaceSystem } from '@runtime/render/surfaces/system'
import { paintStore, startPainting } from './paint-mode'
import { addDecal } from './decal-actions'

export function installSurfaceDevHooks(): void {
  if (!DEV_HOOKS || typeof window === 'undefined') return
  ;(window as unknown as { __foliageSurfaces?: unknown }).__foliageSurfaces = {
    setWetness: setSurfaceWetness,
    wetness: surfaceWetness,
    startPainting,
    paint: paintStore,
    addDecal,
    system: () => SurfaceSystem.editor,
  }
}
