/**
 * 2D layers: the compositor that draws 2D scenes with `layers` (parallax,
 * drift, repeat, mixing modes, generated fills, 2D light, glow, screen
 * effects), shared by the game and the editor through WorldLook.
 * See ./compositor.ts and src/shared/layers2d/format.ts.
 */
export { Flat2DRenderer, type Flat2DDrawOptions, type Flat2DScene, type Flat2DStats } from './compositor'
export { generatedNormalTexture, normalsFromPixels, averageColor } from './normals'
export * from './math'
