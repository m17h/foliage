/**
 * Development hooks on `window` (`__age`, `__ageOpenProject`, `__ageLayout`,
 * `__ageViewport`, `__ageGamepads`, `__ageThumbStats`) for scripted checks
 * (`scripts/shot.mjs --eval`) and debugging. Present with `npm run dev` and in
 * builds made with `VITE_AGE_DEV_HOOKS=1` (shot.mjs builds that way); left out
 * of normal production builds.
 */
export const DEV_HOOKS: boolean = import.meta.env.DEV || import.meta.env.VITE_AGE_DEV_HOOKS === '1'
