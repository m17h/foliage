import { afterEach, describe, expect, it } from 'vitest'
import { parseHex, rgbToOklch } from '../pixel/color'
import { KIT_LOOKS, KIT_MATERIALS } from './looks'
import {
  activePalette,
  applyPaletteFile,
  kitLook,
  mergePaletteInput,
  paintedTiles,
  paletteColors,
  paletteFingerprint,
  paletteKey,
  paletteSummary,
  PALETTE_FILE,
  PALETTE_GROUPS,
  PALETTE_PRESETS,
  presetDoc,
  setActivePalette,
} from './palette'
import { cachedKitSheet, kit2dDoc, kitPreview, kitSheet, useKitPreview } from './catalog'
import { builtinAtlas, builtinAtlasReady } from '../tilemap/art/atlas'
import { tileLook } from '../tilemap/look'

const L = (hex: string) => {
  const c = parseHex(hex)
  return rgbToOklch(c[0], c[1], c[2])[0]
}

afterEach(() => {
  setActivePalette(null)
})

describe('game palette', () => {
  it('without one, everything is drawn exactly as before (kit colors, classic tiles, the same cache keys)', () => {
    expect(activePalette()).toBeNull()
    expect(paletteKey()).toBe('')
    expect(kitLook('rich')).toBe(KIT_LOOKS.rich)
    expect(paintedTiles()).toBe(false)
  })

  it('a group color moves its anchor and the rest of the group keeps its relation to it', () => {
    const colors = paletteColors(presetDoc('dusk'))
    expect(colors.get('grass')).not.toBe(KIT_MATERIALS.grass)
    // leaf-dark stays darker than leaf, leaf-light lighter.
    expect(L(colors.get('leaf-dark')!)).toBeLessThan(L(colors.get('leaf')!))
    expect(L(colors.get('leaf-light')!)).toBeGreaterThan(L(colors.get('leaf')!))
    // Characters, creatures and treasure keep their own colors.
    for (const m of ['skin', 'cloth-red', 'slime', 'gold', 'fire']) expect(colors.has(m)).toBe(false)
  })

  it('saturation, brightness and tint act on world colors only', () => {
    const grey = paletteColors(mergePaletteInput(null, { saturation: 0 }).doc!)
    const g = parseHex(grey.get('grass')!)
    expect(Math.max(g[0], g[1], g[2]) - Math.min(g[0], g[1], g[2])).toBeLessThan(6)
    expect(grey.has('skin')).toBe(false)
    const dark = paletteColors(mergePaletteInput(null, { brightness: -0.5 }).doc!)
    expect(L(dark.get('path')!)).toBeLessThan(L(KIT_MATERIALS.path))
  })

  it('every preset parses, differs from the others and has a name and a description', () => {
    const keys = new Set<string>()
    for (const p of PALETTE_PRESETS) {
      expect(p.name).toMatch(/^[A-Z]/)
      expect(p.description.length).toBeGreaterThan(10)
      keys.add(paletteFingerprint(presetDoc(p.id)))
    }
    expect(keys.size).toBe(PALETTE_PRESETS.length)
    expect(PALETTE_GROUPS.map((g) => g.id)).toContain('roofs')
  })

  it('Claude\'s changes merge over the file: a preset, colors key by key (null removes), errors that say what exists', () => {
    expect(mergePaletteInput(null, 'golden').doc?.preset).toBe('golden')
    expect(mergePaletteInput(null, 'sunny').error).toMatch(/presets: kit, storybook/)
    const base = mergePaletteInput(null, { preset: 'storybook', colors: { roofs: '#3f5a8a' } }).doc!
    expect(base.colors.roofs).toBe('#3f5a8a')
    expect(base.colors.grass).toBe(presetDoc('storybook').colors.grass)
    const removed = mergePaletteInput(base, { colors: { roofs: null }, saturation: 1.2 }).doc!
    expect(removed.colors.roofs).toBeUndefined()
    expect(removed.saturation).toBe(1.2)
    expect(mergePaletteInput(base, { colors: { lawn: '#00ff00' } }).error).toMatch(/no group "lawn".*grass, leaves/)
    expect(mergePaletteInput(base, { colors: { grass: 'green' } }).error).toMatch(/colors\.grass/)
    // null: the kit's own colors, the painted tiles stay as they were.
    expect(mergePaletteInput({ ...base, tiles: 'classic' }, null).doc).toMatchObject({ preset: 'kit', colors: {}, tiles: 'classic' })
    expect(paletteSummary(base)).toMatch(/Palette \(art\/palette.json, from "Storybook"; painted tiles\): grass #/)
    expect(paletteSummary(null)).toMatch(/none/)
  })

  it('reuses only rendered kit sprites from the same palette and art version, within the Play budget', () => {
    const ref = { look: 'rich' as const, view: 'top' as const, id: 'barrel' }
    const objects = kit2dDoc(ref).entities
    setActivePalette(presetDoc('storybook'))
    expect(kitPreview(objects)).toBeNull()
    const drawn = kitSheet(ref)
    const bytes = drawn.image.data.byteLength + drawn.normal.data.byteLength
    expect(kitPreview(objects, bytes - 1)).toBeNull()
    const outgoing = kitPreview([...objects, ...objects], bytes)!
    const preview = structuredClone(outgoing, { transfer: [...outgoing.sheets.values()].flatMap((s) => [s.image, s.normal]) })
    expect(drawn.image.data.byteLength + drawn.normal.data.byteLength).toBe(bytes)
    expect(preview.sheets.size).toBe(1)
    setActivePalette(null)
    useKitPreview(preview)
    expect(cachedKitSheet(ref)).toBeNull()
    setActivePalette(presetDoc('storybook'))
    useKitPreview({ ...preview, version: -1 })
    expect(cachedKitSheet(ref)).toBeNull()
    useKitPreview(preview)
    const restored = cachedKitSheet(ref)!
    expect(restored.image.data.buffer).not.toBe(drawn.image.data.buffer)
    expect(Buffer.from(restored.image.data).equals(Buffer.from(drawn.image.data))).toBe(true)
    expect(Buffer.from(restored.normal.data).equals(Buffer.from(drawn.normal.data))).toBe(true)
  })

  it('kit sheets and tile atlases are drawn in the active palette and cached per palette', () => {
    const ref = { look: 'rich' as const, view: 'top' as const, id: 'barrel' }
    const plain = kitSheet(ref)
    const atlas = builtinAtlas('classic', 'top')
    const ramp = tileLook('rich').ramp('grass')
    setActivePalette(presetDoc('haunted'))
    expect(paletteKey()).toMatch(/^p[0-9a-z]+$/)
    expect(paintedTiles()).toBe(true)
    expect(tileLook('rich').ramp('grass')).not.toEqual(ramp)
    const haunted = kitSheet(ref)
    expect(haunted).not.toBe(plain)
    expect(Buffer.from(haunted.image.data).equals(Buffer.from(plain.image.data))).toBe(false)
    expect(builtinAtlasReady('classic', 'top')).toBe(false)
    const repainted = builtinAtlas('classic', 'top')
    expect(repainted).not.toBe(atlas)
    expect(repainted.palette).toBe(paletteKey())
    // Back to none: the original pictures again.
    setActivePalette(null)
    expect(Buffer.from(kitSheet(ref).image.data).equals(Buffer.from(plain.image.data))).toBe(true)
  })

  it('the file: missing means none, a broken one keeps the colors and says why', async () => {
    setActivePalette(presetDoc('autumn'))
    expect(await applyPaletteFile(async () => '{"format": "foliage.palette", "colors": {"grass": "#123"}}')).toMatch(/colors\.grass/)
    expect(activePalette()?.preset).toBe('autumn')
    expect(await applyPaletteFile(async () => '{ not json')).toMatch(/not valid JSON/)
    expect(activePalette()?.preset).toBe('autumn')
    expect(await applyPaletteFile(async (path) => (path === PALETTE_FILE ? JSON.stringify(presetDoc('winter')) : null))).toBeNull()
    expect(activePalette()?.preset).toBe('winter')
    expect(await applyPaletteFile(async () => null)).toBeNull()
    expect(activePalette()).toBeNull()
  })
})
