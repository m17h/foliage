/**
 * The engine's own additions to every lit shader (light inside buildings, the stepped light of the 3D pixel
 * look, wet weather), made part of a shader only once something uses them.
 *
 * At zero they add nothing to the picture, but they are most of what a standard lit shader costs to make: on
 * a fast Windows PC 0.5 s with all three and 0.19 s without, for every single one, before a game can show its
 * first frame. So a page starts without them. The first scene that turns one on (`needExtra`, called where its
 * values are set) has it from its first frame: the loading screen asks for shaders by running a real frame.
 * When one comes up while a game runs (the first rain), the shaders with it are made in the background and
 * what is on screen keeps the ones it has until then (warmup.ts). Once needed it stays for the page.
 *
 * Which extras a material's shader has is written in its `defines` (WORLD_EXTRAS), so it is part of three's
 * program key and nothing has to be told apart by hand. The code that adds them reads it with `shaderHas`.
 */
import type { Material } from 'three'

const BITS = { indoor: 1, pixels: 2, wet: 4 } as const
export type Extra = keyof typeof BITS

export const EXTRAS_DEFINE = 'WORLD_EXTRAS'

let needed = 0

/** Something uses this from now on. */
export function needExtra(extra: Extra): void {
  needed |= BITS[extra]
}

/** The extras in use, as one number (0: none). */
export function neededExtras(): number {
  return needed
}

/** For tests: as a fresh page. */
export function resetExtras(): void {
  needed = 0
}

/** Whether a shader being put together (`onBeforeCompile`) is to have this extra. */
export function shaderHas(shader: object, extra: Extra): boolean {
  const defines = (shader as { defines?: Record<string, unknown> | null }).defines
  return ((Number(defines?.[EXTRAS_DEFINE]) || 0) & BITS[extra]) !== 0
}

/** A material whose shader has the lights in it. */
export function takesLight(material: Material): boolean {
  const m = material as Material & { isMeshStandardMaterial?: boolean; isMeshLambertMaterial?: boolean; isMeshPhongMaterial?: boolean; isMeshToonMaterial?: boolean; isShadowMaterial?: boolean; lights?: boolean }
  return !!(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshToonMaterial || m.isShadowMaterial || m.lights === true)
}

type Marked = Material & { defines?: Record<string, unknown>; __extras?: number }

/** Before a material is drawn or its shader asked for: it gets the extras in use. */
export function applyExtras(material: Material): void {
  if (needed === 0) return
  const m = material as Marked
  if ((m.__extras === needed && m.defines?.[EXTRAS_DEFINE] === needed) || !takesLight(m)) return
  m.__extras = needed
  // (Not the same object: several materials may share one.)
  m.defines = { ...m.defines, [EXTRAS_DEFINE]: needed }
  m.needsUpdate = true
}
