/**
 * Sprites: shared by the game runtime and the editor viewport so both draw
 * 2D art identically. No dependency on the rest of the runtime.
 *
 *   const assets = new SpriteAssets({ url: (path) => projectFileUrl(path), onChange: redraw })
 *   const view = new SpriteView(assets, { onChange: redraw })
 *   entityGroup.add(view.object)
 *   view.apply(entity.components.sprite)      // again whenever the component changes
 *   view.update(dt)                           // optional: animate
 *   view.faceCamera(camera)                   // billboards, after updateMatrixWorld, before render
 *   assets.invalidate('art/hero.png')         // a file changed on disk
 *   view.dispose(); assets.dispose()
 *
 * Renderers must use `spriteDepthSort` as their transparent sort
 * (`configureRenderer` in ../look does).
 */
export {
  browserSpriteIO,
  createSpriteMaterial,
  normalizePath,
  resolveRelative,
  setSpritePixelSnap,
  SPRITE_ALPHA_TEST,
  SpriteAsset,
  SpriteAssets,
  spritePixelSnap,
  type SpriteAssetIO,
  type SpriteAssetsOptions,
  type SpriteAssetState,
  type SpriteSheetData,
} from './assets'
export {
  directionFromVector,
  frameUv,
  pixelPerfectFit,
  PIXEL_INSET,
  quadLayout,
  resolveClip,
  SMOOTH_INSET,
  SpriteAnimator,
  spriteDepthSort,
  writeQuadUvs,
  type FrameUv,
  type PixelPerfectFit,
  type QuadLayout,
  type ResolvedClip,
  type SortItem,
} from './math'
export { ATLAS_PADDING, dilateAlpha, planPaddedAtlas, prepareSheet, type SpriteImage } from './textures'
export { SpriteView, type PlayOptions, type SpriteViewOptions } from './view'
export { browserPixels, imageSource, isRigAssetKey, parseRigAssetKey, RigLibrary, rigAssetKey, type RigOverridesSpec, type RigSheetInfo } from './rig'
