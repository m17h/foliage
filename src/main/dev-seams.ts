/**
 * Development seams of the main process (screenshot automation, the PixelLab
 * fake, fake Blender states, other folders for packs and projects) exist only
 * in `npm run dev` and in builds made for automation (`VITE_FOLIAGE_DEV_HOOKS=1`,
 * as `scripts/shot.mjs` builds). Normal builds replace `__FOLIAGE_DEV_SEAMS__`
 * with false, so code behind `if (DEV_SEAMS ...)` is left out of the bundle
 * entirely (see electron.vite.config.ts). Check `app.isPackaged` too: a
 * packaged app never honours them.
 */
declare const __FOLIAGE_DEV_SEAMS__: boolean

export const DEV_SEAMS: boolean = __FOLIAGE_DEV_SEAMS__
