/**
 * Recast/Detour (recast-navigation-js, MIT), loaded on first use: 2D games
 * and 3D games without characters the game walks never evaluate it or
 * compile its WebAssembly. The package embeds its WebAssembly (the "compat"
 * build, like Rapier's), so the game bundle, the exported desktop game and
 * the web export need no extra file.
 */
import type * as Core from '@recast-navigation/core'
import type * as Generators from '@recast-navigation/generators'

export interface Recast {
  core: typeof Core
  generators: typeof Generators
}

let loading: Promise<Recast | null> | null = null
let loaded: Recast | null = null
let failure: string | null = null
/** Tests: pretend the module can't be loaded (the grid search takes over). */
let blocked = false

/** Loads Recast once; null when it can't be loaded (an old browser, a broken install). */
export function loadRecast(): Promise<Recast | null> {
  if (blocked) return Promise.resolve(null)
  loading ??= (async () => {
    try {
      const [core, generators] = await Promise.all([import('@recast-navigation/core'), import('@recast-navigation/generators')])
      await core.init()
      loaded = { core, generators }
      return loaded
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
      return null
    }
  })()
  return loading
}

/** The module once loaded (null before, or when it failed). */
export function recastNow(): Recast | null {
  return blocked ? null : loaded
}

/** Why it couldn't be loaded, or null. */
export function recastFailure(): string | null {
  return blocked ? 'turned off' : failure
}

/** Tests: block (or allow again) loading Recast. */
export function blockRecastForTests(on: boolean): void {
  blocked = on
}
