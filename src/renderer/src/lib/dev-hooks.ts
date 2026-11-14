/**
 * Development hooks on `window` (`__foliage`, `__foliageOpenProject`, `__foliageLayout`,
 * `__foliageViewport`, `__foliageGamepads`, `__foliageThumbStats`) for scripted checks
 * (`scripts/shot.mjs --eval`) and debugging. Present with `npm run dev` and in
 * builds made with `VITE_FOLIAGE_DEV_HOOKS=1` (shot.mjs builds that way); left out
 * of normal production builds.
 */
export const DEV_HOOKS: boolean = import.meta.env.DEV || import.meta.env.VITE_FOLIAGE_DEV_HOOKS === '1'
