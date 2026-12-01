/**
 * Preview screens' model: where its edits go (ScreenStyle on the game
 * rules' object, else the HUD's, else a new object), that they stay the
 * user's when the AI edits the same object later (behaviors merge per
 * setting), what the preview reads from the scene, and drags and resizes
 * turned into settings.
 */
import { describe, expect, it } from 'vitest'
import { SceneDocSchema, type SceneDoc } from '@shared/scene'
import { findEntity, mergeComponentPatch, updateEntity } from '@shared/scene-ops'
import { styleFromParams, styleIsPlain } from '@runtime/gameplay/ui-style'
import { dropPlace, hasScreens, holders, previewInputs, resizedSize, placeContext, storedStyle, styleHolderId, writeStyle, SCREEN_STYLE } from './model'

const doc = (entities: unknown[], mode: '2d' | '3d' = '2d'): SceneDoc => SceneDocSchema.parse({ name: 'T', mode, entities })
const game = (behaviors: Record<string, unknown>, id = 'game') => ({ id, name: 'Game', components: { behaviors } })
const behaviorsOf = (d: SceneDoc, id: string) => findEntity(d, id)!.components.behaviors as Record<string, Record<string, unknown>>

/** What the AI's `update_entity` does: a merge patch, applied over the current components. */
const aiEdit = (d: SceneDoc, id: string, patch: Record<string, unknown>) => updateEntity(d, id, { components: mergeComponentPatch(findEntity(d, id)!.components, patch) as never })

describe('where Preview screens writes', () => {
  it('adds ScreenStyle to the game rules’ object, leaving out values equal to their defaults', () => {
    const d = doc([game({ GameRules: { title: true } }), { id: 'hud', name: 'HUD', components: { behaviors: { Hud: {} } } }])
    expect(styleHolderId(d)).toBe('game')
    const next = writeStyle(d, { hudAt: 'top-right', hudX: 0, hudSize: 120, font: 'look' })
    expect(behaviorsOf(next, 'game')[SCREEN_STYLE]).toEqual({ hudAt: 'top-right', hudSize: 120 })
    expect(behaviorsOf(next, 'game').GameRules).toEqual({ title: true })
    // A value set back to its default is taken out again.
    expect(behaviorsOf(writeStyle(next, { hudSize: 100 }), 'game')[SCREEN_STYLE]).toEqual({ hudAt: 'top-right' })
  })
  it('uses the HUD’s object without game rules, and a new object without either', () => {
    expect(styleHolderId(doc([{ id: 'h', name: 'HUD', components: { behaviors: { Hud: {} } } }]))).toBe('h')
    const empty = doc([{ id: 'cam', name: 'Camera', components: { camera: {} } }])
    expect(hasScreens(empty)).toBe(false)
    const next = writeStyle(empty, { font: 'serif' })
    const made = holders(next).style!
    expect(made.name).toBe('Screen style')
    expect(storedStyle(next)).toEqual({ font: 'serif' })
  })
  it('changes nothing when nothing changes', () => {
    const d = doc([game({ GameRules: {}, ScreenStyle: { font: 'serif' } })])
    expect(writeStyle(d, { font: 'serif' })).toBe(d)
  })
})

describe('hand edits survive the AI’s later edits', () => {
  it('keeps the user’s places and fonts when the AI changes other settings of the same behaviors', () => {
    let d = doc([game({ GameRules: { title: true }, Hud: {} })])
    d = writeStyle(d, { hudAt: 'bottom-left', hudSize: 140, cardAt: 'top', font: 'rounded' })
    // The AI sets a color on ScreenStyle and the win title on GameRules.
    d = aiEdit(d, 'game', { behaviors: { ScreenStyle: { colors: 'own', textColor: '#222222' }, GameRules: { winText: 'Well done!' } } })
    expect(behaviorsOf(d, 'game')[SCREEN_STYLE]).toEqual({ hudAt: 'bottom-left', hudSize: 140, cardAt: 'top', font: 'rounded', colors: 'own', textColor: '#222222' })
    expect(behaviorsOf(d, 'game').GameRules).toEqual({ title: true, winText: 'Well done!' })
    // The AI adding a HUD setting doesn't touch the style either.
    d = aiEdit(d, 'game', { behaviors: { Hud: { counters: 'gems' } } })
    expect(styleFromParams(behaviorsOf(d, 'game')[SCREEN_STYLE]!).places.hud).toEqual({ at: 'bottom-left', x: 0, y: 0, size: 1.4 })
  })
})

describe('what the preview reads', () => {
  it('reads the cards’ settings and what the level holds, and no style for old scenes', () => {
    const d = doc([
      game({ GameRules: { title: true, collect: 'gems' }, Hud: { corner: 'top-right' } }),
      { id: 'g1', name: 'Gem', components: { behaviors: { Pickup: { name: 'gems' } } } },
      { id: 'g2', name: 'Gem', components: { behaviors: { Pickup: { name: 'Gems' } } } },
      { id: 'e', name: 'Slime', components: { behaviors: { Enemy: {} } } },
    ])
    const inputs = previewInputs(d, {}, 'Hollow')
    expect(inputs).toMatchObject({ sceneMode: '2d', projectName: 'Hollow', level: { exit: false, collect: 2, enemies: 1 }, style: null })
    expect(inputs.rules).toMatchObject({ title: true, collect: 'gems' })
    expect(styleIsPlain(styleFromParams(inputs.style ?? {}))).toBe(true)
  })
})

describe('drags and resizes', () => {
  const inputs = previewInputs(doc([game({ GameRules: {}, Hud: {} })]), {}, '')
  it('turns a drag into a place that keeps the part where it was dropped', () => {
    const ctx = placeContext(1000, 500, inputs, 'dialog')
    // 2D: the pixel look, whole-pixel units (500 / 180 → 3) and a 12px margin.
    expect(ctx).toEqual({ width: 1000, height: 500, pad: '12px', snap: 3 })
    const values = dropPlace('dialog', { left: 20, top: 20, width: 400, height: 100 }, ctx, inputs)
    expect(values).toEqual({ dialogAt: 'top-left', dialogX: 1, dialogY: -1.5, dialogSize: 100 })
    // Dropped where it usually is: back to its usual place.
    expect(dropPlace('hud', { left: 12, top: 12, width: 100, height: 40 }, ctx, inputs).hudAt).toBe('auto')
  })
  it('keeps a dragged part whole in the view', () => {
    const ctx = placeContext(1000, 500, inputs, 'card')
    const off = dropPlace('card', { left: -300, top: 400, width: 500, height: 300 }, ctx, inputs)
    const inside = dropPlace('card', { left: 0, top: 200, width: 500, height: 300 }, ctx, inputs)
    expect(off).toEqual(inside)
  })
  it('sizes in steps of 5% within 40–300%', () => {
    expect(resizedSize(100, 200, 300)).toBe(150)
    expect(resizedSize(100, 200, 10)).toBe(40)
    expect(resizedSize(250, 100, 400)).toBe(300)
  })
})
