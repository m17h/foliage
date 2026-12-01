import { describe, expect, it } from 'vitest'
import { allHowTos } from './howto'
import { concepts, searchHowTos } from './search'
import { useAppSettings } from '@/lib/app-settings'
import { DEFAULT_APP_SETTINGS } from '@shared/app-settings'
import './entries'

/**
 * How newcomers ask, and the answer that must come first. Written from what
 * people type into search boxes and say to a friend, not from the labels.
 * [question, the right answer (or answers equally right), the open scene's kind]
 */
const PHRASINGS: [string, string | string[], ('2d' | '3d')?][] = [
  // Preview screens (menus and HUD by hand)
  ['move the hud', 'play.screens'],
  ['change the menu font', 'play.screens'],
  // The code view
  ['show me the code', 'place.code'],
  ['open in vs code', 'place.code'],
  // The Particles section (effects edited by hand)
  ['change the particle color', 'place.particles'],
  ['particle editor', 'place.particles'],
  // Lists and tables on behavior cards
  ['loot table', 'place.behavior-lists'],
  ['edit the enemy waves', 'place.behavior-lists'],
  // Paths
  ['make the platform follow a path', 'world.path'],
  ['patrol route', 'world.path'],
  // Splats
  ['3d scan', 'world.splat-photos', '3d'],
  ['photogrammetry', 'world.splat-photos', '3d'],
  ['scan my room', 'world.splat-photos', '3d'],
  ['nerf', 'world.splat-photos', '3d'],
  ['polycam', 'world.splat', '3d'],
  ['luma', 'world.splat', '3d'],
  ['gaussian splat', 'world.splat', '3d'],
  ['world model', 'world.splat-prompt', '3d'],
  ['turn into a splat', 'world.splat-scene', '3d'],
  ['walk around a scan', 'world.splat-walk', '3d'],
  // Tilemaps
  ['rpg map', 'world.tilemap', '2d'],
  ['zelda map', 'world.tilemap', '2d'],
  ['paint tiles', 'world.tile-painter', '2d'],
  ['dungeon generator', 'world.tilemap-starts', '2d'],
  ['import a tileset', 'world.tileset', '2d'],
  ['make the map bigger', 'world.bigger', '2d'],
  ['make the map bigger', 'world.bigger-3d', '3d'],
  // The owner's questions
  ['dead cells', 'character.from-3d'],
  ['how do I do that technique dead cells did', 'character.from-3d'],
  ['3d to sprite', 'character.from-3d'],
  ['3D to sprite technique', 'character.from-3d'],
  ['turn my 3d model into pixel art', 'character.from-3d'],
  ['make sprites from a 3d model', 'character.from-3d'],
  ['prerendered sprites like donkey kong country', 'character.from-3d'],
  ['bake a character in 8 directions', 'character.from-3d'],
  ['make my character attack', 'play.attack'],
  // Gameplay kit
  ['dodge roll', 'play.attack'],
  ['health bar', ['play.health', 'play.hud']],
  ['enemy that chases me', 'character.enemy'],
  ['open a door with a key', 'play.door-key'],
  ['talk to npc', 'play.talk'],
  ['lever opens door', 'play.links'],
  ['spikes', 'play.hazards'],
  ['walk behind trees', 'play.sort', '2d'],
  ['boss health bar', 'play.hud'],
  ['rain', 'look.weather'],
  ['how do i make it rain', 'look.weather'],
  ['make the map bigger', ['world.bigger', 'world.bigger-3d']],
  ['why is it dark', 'look.dark'],
  // Characters
  ['add a player', 'character.playable'],
  ['how do i make a character I can control', 'character.playable'],
  ['character that runs and jumps', 'character.playable'],
  ['how do I move my character', 'character.playable'],
  ['draw my own character', 'character.pixel', '2d'],
  ['pixel art editor', 'character.pixel'],
  ['animate a sprite', ['character.pixel', 'place.sprites']],
  ['paper doll character', 'character.layered'],
  ['character made of parts', 'character.layered'],
  ['use my mixamo character', 'character.model'],
  ['import my own 3d character', 'character.model', '3d'],
  ['give my model a walk animation', 'character.animations'],
  ['add animations', 'character.animations'],
  ['add an enemy', 'character.enemy'],
  ['monster that chases me', 'character.enemy'],
  // Worlds
  ['make hills and mountains', 'world.terrain'],
  ['landscape', 'world.terrain'],
  ['how to make an island', 'world.terrain'],
  ['add trees', ['world.terrain', 'things.brush']],
  ['parallax background', 'world.layers'],
  ['scrolling background in 2d', 'world.layers'],
  ['build a house', 'world.build'],
  ['walls and floors', 'world.build'],
  ['level is too small', 'world.bigger'],
  // Things
  ['prefab', 'things.reusable'],
  ['place lots of rocks', 'things.brush'],
  ['scatter rocks', 'things.brush'],
  ['campfire', 'things.effect'],
  ['particles', 'things.effect'],
  ['explosion', 'things.effect'],
  ['add a torch light', 'things.light'],
  ['spotlight', 'things.light'],
  ['background music', 'things.sound'],
  ['footstep sounds', 'things.sound'],
  ['add my own png', 'things.sprite', '2d'],
  ['puddles on the floor', 'things.decal'],
  ['cracks on the wall', 'things.decal'],
  // Look
  ['make it night', 'look.mood'],
  ['sunset', 'look.mood'],
  ['make it look prettier', 'look.mood'],
  ['snow', 'look.weather'],
  ['falling leaves', 'look.weather'],
  ['mossy stone texture', 'look.materials'],
  ['make the walls look old', 'look.materials'],
  ['2d lighting', 'look.light2d'],
  ['glow in pixel art', 'look.light2d', '2d'],
  ['everything is black', 'look.dark'],
  ['scene too dark', 'look.dark'],
  // Play
  ['jump higher', 'play.behaviors'],
  ['change the speed', 'play.behaviors'],
  ['sword combat', 'play.attack'],
  ['collect coins', 'play.pickups'],
  ['score counter', 'play.pickups'],
  ['change the keys', 'play.controls'],
  ['gamepad support', 'play.controls'],
  ['slider for grass density', 'play.sliders'],
  ['custom slider', 'play.sliders'],
  ['test my game', 'play.play'],
  ['show me an example game', 'play.demo'],
  // The 2D kit
  ['premade sprites for my 2d game', 'things.kit2d', '2d'],
  ['make a village', 'world.sets', '2d'],
  ['add some villagers', 'things.kit2d', '2d'],
  // Plan and help
  ['write the story', 'plan.board'],
  ['quest line', 'plan.board'],
  ['what can i make', 'place.make'],
  ['where do i start', 'place.make'],
  ['my character falls through the floor', 'place.collider'],
  ['hitbox', 'place.collider'],
  ['how do i use the ai', 'place.ai'],
  // Typos and fragments
  ['terain', 'world.terrain'],
  ['partcles', 'things.effect'],
  ['raini', 'look.weather'],
]

describe('experimental entries', () => {
  it('leaves splats out of Make, Find and Learn until they are switched on in Settings', () => {
    useAppSettings.setState({ settings: { ...DEFAULT_APP_SETTINGS } })
    expect(allHowTos().some((e) => e.id.startsWith('world.splat'))).toBe(false)
    useAppSettings.setState({ settings: { ...DEFAULT_APP_SETTINGS, experimentalSplats: true } })
    expect(allHowTos().filter((e) => e.id.startsWith('world.splat'))).toHaveLength(5)
  })
})

describe('how-to search', () => {
  // Every entry, experimental ones included (Settings › Experimental switched on).
  useAppSettings.setState({ settings: { ...DEFAULT_APP_SETTINGS, experimentalSplats: true } })
  const entries = allHowTos()

  it('has every entry it is asked about', () => {
    const ids = new Set(entries.map((e) => e.id))
    for (const [, expected] of PHRASINGS) for (const id of [expected].flat()) expect(ids.has(id), id).toBe(true)
  })

  it(`answers at least sixty newcomer phrasings (${PHRASINGS.length})`, () => {
    expect(PHRASINGS.length).toBeGreaterThanOrEqual(60)
    let first = 0
    let top3 = 0
    const misses: string[] = []
    for (const [question, expected, mode] of PHRASINGS) {
      const want = [expected].flat()
      const found = searchHowTos(entries, question, { mode: mode ?? null })
      const hits = found.map((h) => h.entry.id)
      if (want.includes(hits[0] ?? '')) first++
      else misses.push(`"${question}" → ${found.slice(0, 3).map((h) => `${h.entry.id} ${h.score.toFixed(2)}`).join(', ') || 'nothing'} (want ${want.join(' or ')})`)
      if (hits.slice(0, 3).some((id) => want.includes(id))) top3++
    }
    const rate = (n: number) => `${n}/${PHRASINGS.length} (${Math.round((n / PHRASINGS.length) * 100)}%)`
    console.log(`how-to search: right answer first ${rate(first)}, in the first three ${rate(top3)}`)
    if (misses.length) console.log(`not first:\n  ${misses.join('\n  ')}`)
    expect(top3).toBe(PHRASINGS.length)
    expect(first / PHRASINGS.length).toBeGreaterThanOrEqual(0.95)
  })

  it('reads small words, plurals and synonyms as the same thing', () => {
    expect(concepts('How do I make my sprites?')).toEqual(['sprite'])
    expect(concepts('3-D models')).toEqual(['3d', 'model'])
    expect(concepts('pixel art top-down')).toEqual(['sprite', 'top'])
    expect(concepts('the knight')).toEqual(['character'])
  })

  it('finds nothing for questions without meaning, or about something Foliage does not have', () => {
    expect(searchHowTos(entries, 'how do I')).toEqual([])
    expect(searchHowTos(entries, 'spreadsheet taxes invoice')).toEqual([])
  })

  it('gives "Make the world bigger" its own card per kind of project, with a picture (B23)', () => {
    const cards = entries.filter((e) => e.title === 'Make the world bigger')
    expect(cards.map((e) => [e.id, e.modes])).toEqual([['world.bigger-3d', ['3d']], ['world.bigger', ['2d']]])
    const [threeD, twoD] = cards as [typeof cards[number], typeof cards[number]]
    expect(`${threeD.sentence} ${threeD.where}`).not.toMatch(/tile ?map|2D/i)
    expect(threeD.preview).toEqual({ kind: 'terrain', start: 'island' })
    expect(`${twoD.sentence} ${twoD.where}`).not.toMatch(/terrain|3D/i)
  })

  it('puts the answer for the open kind of scene first', () => {
    const in2d = searchHowTos(entries, 'add lighting', { mode: '2d' }).map((h) => h.entry.id)
    expect(in2d.indexOf('look.light2d')).toBeLessThan(Math.max(0, in2d.indexOf('look.materials')) || 99)
  })
})
