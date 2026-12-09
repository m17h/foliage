import { describe, expect, it } from 'vitest'
import { SceneDocSchema, type SceneDoc } from '../scene'
import { defaultLayer, Layer2DSchema, type Layer2D } from './format'
import { addDepth, blurShown, blurSliderMax, defaultDepthOptions, depthOf, depthShown, FAR_BLUR, isPixelArtScene, NEAR_BLUR, removeDepth, sceneViewHeight, suggestedHazeColor, takesDepth } from './depth'
import { layerSummary } from './summary'
import { layerValue, withLayerValue } from '../sliders/address'

function scene(layers: Layer2D[], camera: Record<string, unknown> = { projection: 'orthographic', orthoSize: 5 }): SceneDoc {
  return SceneDocSchema.parse({
    format: 'foliage.scene',
    version: 1,
    name: 'Painted',
    mode: '2d',
    environment: { background: '#203048' },
    layers,
    entities: [{ id: 'cam', name: 'Camera', transform: { position: [0, 0, 50] }, components: { camera } }],
  })
}

const painted = () => [
  defaultLayer({ id: 'sky', name: 'Sky', parallax: [0, 0], fill: { kind: 'gradient', colors: ['#20305a', '#9fb4d4'] } as never }),
  defaultLayer({ id: 'mountains', name: 'Mountains', parallax: [0.2, 0.2] }),
  defaultLayer({ id: 'hills', name: 'Hills', parallax: [0.55, 0.55] }),
  defaultLayer({ id: 'world', name: 'World' }),
  defaultLayer({ id: 'branches', name: 'Branches', parallax: [1.5, 1.5] }),
  defaultLayer({ id: 'glow', name: 'Glow', parallax: [0.4, 0.4], mix: 'add' }),
]

describe('painted depth fields', () => {
  it('are optional: a layer without them parses and saves as before', () => {
    const layer = Layer2DSchema.parse({ id: 'far' })
    expect('blur' in layer).toBe(false)
    expect('haze' in layer).toBe(false)
    expect('blurPixelArt' in layer).toBe(false)
  })

  it('validate', () => {
    expect(Layer2DSchema.parse({ id: 'far', blur: 0.2, haze: { color: '#aabbcc' } }).haze).toEqual({ color: '#aabbcc', amount: 0.4 })
    expect(Layer2DSchema.safeParse({ id: 'far', blur: -1 }).success).toBe(false)
    expect(Layer2DSchema.safeParse({ id: 'far', haze: { color: 'blue', amount: 0.5 } }).success).toBe(false)
    expect(Layer2DSchema.safeParse({ id: 'far', haze: { amount: 2 } }).success).toBe(false)
  })

  it('pixel art never blurs unless the layer opts in; haze always shows', () => {
    expect(blurShown({ blur: 0.2 }, false)).toBe(true)
    expect(blurShown({ blur: 0.2 }, true)).toBe(false)
    expect(blurShown({ blur: 0.2, blurPixelArt: true }, true)).toBe(true)
    expect(blurShown({ blur: 0 }, false)).toBe(false)
    expect(depthShown({ haze: { color: '#ffffff', amount: 0.3 } }, true)).toBe(true)
    expect(depthShown({ haze: { color: '#ffffff', amount: 0 } }, false)).toBe(false)
    expect(depthShown({}, false)).toBe(false)
  })

  it('are listed for describe_scene', () => {
    const doc = scene([defaultLayer({ id: 'far', name: 'Far', blur: 0.1, haze: { color: '#aabbcc', amount: 0.25 } })])
    expect(layerSummary(doc)[0]).toContain('haze #aabbcc 0.25; blur 0.1')
  })

  it('can be driven by a slider (absent reads as sharp and clear)', () => {
    const layer = defaultLayer({ id: 'far' })
    expect(layerValue(layer, ['blur'])).toEqual({ value: 0, present: false })
    expect(layerValue(layer, ['haze', 'amount'])).toEqual({ value: 0, present: false })
    const hazy = withLayerValue(layer, ['haze', 'amount'], 0.6)
    expect(hazy.haze).toEqual({ color: '#a9bcd6', amount: 0.6 })
    expect('haze' in withLayerValue(hazy, ['haze', 'amount'], undefined)).toBe(false)
  })
})

describe('the scene view', () => {
  it('measures the view height of orthographic and perspective cameras', () => {
    expect(sceneViewHeight(scene([], { projection: 'orthographic', orthoSize: 5.625 }))).toBeCloseTo(11.25)
    expect(sceneViewHeight(scene([], { projection: 'perspective', fov: 90 }))).toBeCloseTo(100)
  })

  it('knows pixel-art scenes', () => {
    expect(isPixelArtScene(scene([], { projection: 'orthographic', pixelPerfect: true }))).toBe(true)
    expect(isPixelArtScene(scene([]))).toBe(false)
  })

  it('suggests the horizon of the sky as the air color', () => {
    expect(suggestedHazeColor(scene(painted()))).toBe('#9fb4d4')
    expect(suggestedHazeColor(scene([defaultLayer({ id: 'world' })]))).toBe('#203048')
    // A glow over the sky (screen) lightens it rather than replacing it.
    const glow = defaultLayer({ id: 'glow', parallax: [0, 0], mix: 'screen', opacity: 0.5, fill: { kind: 'gradient', colors: ['#000000', '#806040'] } as never })
    expect(suggestedHazeColor(scene([glow]))).toBe('#58575f')
  })

  it('hazes dark scenes less by default', () => {
    expect(defaultDepthOptions(scene(painted())).haze).toBeGreaterThan(0.4)
    expect(defaultDepthOptions(scene([defaultLayer({ id: 'world' })])).haze).toBeLessThan(0.3)
  })

  it('gives the blur slider a round range from the view', () => {
    expect(blurSliderMax(10)).toBe(0.5)
    expect(blurSliderMax(11.25)).toBe(1)
    expect(blurSliderMax(1080)).toBe(100)
  })
})

describe('Add depth', () => {
  it('measures depth from the sharp layer', () => {
    expect(depthOf(1, 1)).toEqual({ far: 0, near: 0 })
    expect(depthOf(0.5, 1).far).toBeCloseTo(0.5)
    expect(depthOf(1.5, 1).near).toBeCloseTo(0.5)
    expect(depthOf(3, 1).near).toBe(1)
    expect(depthOf(0.5, 0.5)).toEqual({ far: 0, near: 0 })
  })

  it('fades far layers, blurs near ones, keeps the world sharp and leaves fills and mixed layers alone', () => {
    const doc = scene(painted())
    const { doc: out, changed } = addDepth(doc, { ...defaultDepthOptions(doc), haze: 0.5, blur: 0.5 })
    const by = (id: string) => out.layers!.find((l) => l.id === id)!
    expect(changed).toBe(3)
    expect(by('mountains').haze).toEqual({ color: '#9fb4d4', amount: 0.4 })
    expect(by('mountains').blur).toBeCloseTo(0.5 * 0.8 * FAR_BLUR * 10, 4)
    expect(by('hills').haze!.amount).toBeCloseTo(0.225, 1)
    expect(by('hills').haze!.amount).toBeLessThan(by('mountains').haze!.amount)
    expect(by('world').blur).toBeUndefined()
    expect(by('world').haze).toBeUndefined()
    expect(by('branches').haze).toBeUndefined()
    expect(by('branches').blur).toBeCloseTo(0.5 * 0.5 * NEAR_BLUR * 10, 4)
    expect(by('sky')).toEqual(doc.layers![0])
    expect(by('glow')).toEqual(doc.layers![5])
    expect(takesDepth(by('sky'))).toBe(false)
  })

  it('adds haze only in pixel-art scenes', () => {
    const doc = scene(painted(), { projection: 'orthographic', orthoSize: 5.625, pixelPerfect: true })
    const { doc: out } = addDepth(doc, defaultDepthOptions(doc))
    for (const layer of out.layers!) expect(layer.blur).toBeUndefined()
    expect(out.layers!.find((l) => l.id === 'mountains')!.haze).toBeDefined()
  })

  it('moves the sharp layer', () => {
    const doc = scene(painted())
    const { doc: out } = addDepth(doc, { ...defaultDepthOptions(doc), focus: 0.55 })
    expect(out.layers!.find((l) => l.id === 'hills')!.blur).toBeUndefined()
    expect(out.layers!.find((l) => l.id === 'world')!.blur).toBeGreaterThan(0)
  })

  it('replaces its earlier depth, is unchanged when run again, and comes off again', () => {
    const doc = scene(painted())
    const once = addDepth(doc, defaultDepthOptions(doc)).doc
    expect(addDepth(once, defaultDepthOptions(doc))).toEqual({ doc: once, changed: 0 })
    const removed = removeDepth(once)
    expect(removed.changed).toBe(3)
    expect(removed.doc.layers).toEqual(doc.layers)
  })

  it('does nothing in scenes without layers', () => {
    const doc = { ...scene([]), layers: undefined }
    expect(addDepth(doc, defaultDepthOptions(doc)).changed).toBe(0)
  })
})
