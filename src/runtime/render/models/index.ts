/**
 * 3D models (glTF 2.0: `.glb`, `.gltf`): shared by the game runtime, the
 * editor viewport, Assets thumbnails and the off-screen renderer, so a model
 * looks and moves the same everywhere. No dependency on the rest of the
 * runtime (only the shared look).
 *
 *   const models = new ModelAssets({ url: (path) => projectFileUrl(path), onChange: redraw })
 *   const view = new ModelView(models, { entityId, onChange: redraw })
 *   entityGroup.add(view.object)
 *   view.apply(entity.components.model)      // again whenever the component changes
 *   view.play('Run', { fade: 0.2 })          // crossfade; one-shots: { loop: false, onFinish }
 *   view.update(dt)                          // game time
 *   view.bone('Hand.R')                      // attach things to bones
 *   models.invalidate('assets/hero.glb')     // a file changed on disk
 *
 * Off-screen rendering (pixel art bakes, thumbnails):
 *   const baker = new ModelBaker()
 *   const buffers = baker.render(asset.data!, { clip: 'Walk', time: 0.25, view: { facing: 45, pitch: 30, pixelsPerUnit: 32 }, width: 64, height: 64 })
 *   const frame = resolveModelBuffers(buffers)
 */
export { browserModelIO, ModelAsset, ModelAssets, setDefaultModelDecoders, type ModelAssetIO, type ModelAssetsOptions, type ModelAssetState, type ModelDecoders } from './assets'
export { createModelDecoders, MESHOPT_EXTENSIONS, type DisposableModelDecoders, type ModelDecoderOptions } from './decoders'
export { describeClips, findClip, makeInPlace, rootTravel, skeletonRoots, type ClipInfo } from './animation'
export {
  ALL_BAKE_PASSES,
  ModelBaker,
  type BakeLighting,
  type BakeParts,
  type BakePass,
  type BakePoint,
  type BakeRequest,
  type ModelBakerOptions,
  type ModelBuffers,
} from './bake'
export {
  BAKE_PRESETS,
  bakeCamera,
  defaultPivot,
  directionFacings,
  directionNames,
  fitCanvas,
  ISOMETRIC_Y_SCALE,
  normalizeDegrees,
  PIXEL_ISOMETRIC_PITCH,
  pixelsPerUnitFor,
  TRUE_ISOMETRIC_PITCH,
  viewToPixel,
  type BakeCameraSetup,
  type BakePreset,
  type BakeProjection,
  type BakeView,
} from './bake-camera'
export { benchModel, type BenchOptions, type BenchResult } from './bench'
export { fitBounds, fitPoint, MODEL_YAW, modelFit, type BoundsLike, type ModelFit } from './fit'
export {
  COMPRESSION_EXTENSIONS,
  gltfJsonText,
  gltfSummary,
  readGltfInfo,
  sanitizeName,
  SUPPORTED_EXTENSIONS,
  unsupportedMessage,
  type GltfClipInfo,
  type GltfInfo,
  type GltfReadResult,
} from './gltf-info'
export { modelNameFromPath, normalizePath, resolveRelative } from './paths'
export { contactSheet, hashBytes, idColor, PART_FLAG_THIN, resolveModelBuffers, visualize, type ResolvedFrame, type ResolveOptions, type RgbaImage } from './resolve'
export { expandByVertices, ModelTemplate, type ModelTemplateSource, type ModelTriangles } from './template'
export { countParts, modelParts, partLabel, type ModelPart } from './parts'
export { ModelView, type ModelPlayOptions, type ModelViewOptions } from './view'
export { findBone, isSkinnedItem, ModelGearSet, wearItem, type ModelWornSpec } from './gear'
export { ModelMotion, MotionLibraries, MotionLibrary, registerPreviewLibrary, rigFromObject, toAnimationClip, type MotionClipInfo, type MotionReader } from './motion'
export * from './anim'
