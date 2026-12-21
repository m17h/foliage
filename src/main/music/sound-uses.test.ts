/** Every place a project can name a sound is found, and code is read honestly. */
import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { documentSounds } from '@shared/sound/usage'
import { codeSounds } from './code-uses'
import { projectSoundUses } from './sound-uses'

const FILES = ['assets/step-1.wav', 'assets/step-2.wav', 'assets/theme.ogg', 'assets/hit.wav', 'music/boss.song.json']
const code = (text: string) => codeSounds('behaviors/A.ts', text, FILES)
/** What it plays; "!" for a sound played around the engine. */
const refs = (text: string) => code(text).uses.map((u) => (u.direct ? `!${u.ref}` : u.ref))

describe('names made of parts', () => {
  it('says when it cannot tell which sound code plays', () => {
    const read = (line: string) => codeSounds('a.ts', line, ['steps/1.wav', 'steps/2.wav'])
    expect(read("game.sound.play('steps/' + n + '.wav')").uses.map((u) => u.ref)).toEqual(['steps/1.wav', 'steps/2.wav'])
    expect(read("game.sound.play('builtin:footstep-' + ground)").uses.length).toBeGreaterThan(3)
    expect(read("game.sound.play('builtin:' + name)")).toMatchObject({ uses: [], unclear: [{ why: 'name' }] })
    expect(read("game.sound.play('voices/' + name + '.wav')")).toMatchObject({ uses: [], unclear: [{ why: 'name' }] })
    expect(read("new Audio(game.url('steps/1.wav'))")).toMatchObject({ uses: [{ ref: 'steps/1.wav', direct: true }], unclear: [] })
    expect(read('new Audio(url)')).toMatchObject({ uses: [], unclear: [{ why: 'opens' }] })
  })
})

describe('sounds in game code', () => {
  it('finds names in calls, constants, choices and lists', () => {
    expect(refs(`game.sound.play('coin')\nentity.sound.play(\`assets/hit.wav\`)`)).toEqual(['builtin:coin', 'assets/hit.wav'])
    expect(refs(`const S = { a: 'coin', b: 'gem' }\ngame.sound.play(S[k])`)).toEqual(['builtin:coin', 'builtin:gem'])
    expect(refs(`game.sound.play(big ? 'explosion' : 'pop')\ngame.music.fadeTo('music/boss.song.json', 2)`)).toEqual(['builtin:explosion', 'builtin:pop', 'music/boss.song.json'])
    expect(refs(`game.effects.spawn('coin-pickup', at)`)).toEqual(['builtin:coin'])
    expect(refs(`export default defineBehavior({ params: { hit: { type: 'sound', default: 'builtin:hit' } } })`)).toEqual(['builtin:hit'])
  })

  it('follows names glued together to the files they can mean', () => {
    const r = code("game.sound.play(`assets/step-${n}.wav`)\ngame.sound.play('assets/' + name + '.ogg')")
    expect(r.uses.map((u) => u.ref)).toEqual(['assets/step-1.wav', 'assets/step-2.wav', 'assets/theme.ogg'])
    expect(r.unclear).toEqual([])
  })

  it('says when a sound is opened without the engine, so replacing it cannot work', () => {
    expect(refs(`new Audio('assets/theme.ogg').play()`)).toEqual(['!assets/theme.ogg'])
    expect(refs(`const list = ['assets/hit.wav']\nfetch(game.url('assets/theme.ogg'))`)).toEqual(['!assets/theme.ogg', '!assets/hit.wav'])
    expect(refs(`const url = 'assets/hit.wav'\nconst a = new Audio(url)`)).toEqual(['!assets/hit.wav'])
  })

  it('says when it cannot tell, but not for behavior parameters', () => {
    expect(code('game.sound.play(row.sound)').unclear).toEqual([{ file: 'behaviors/A.ts', line: 1, why: 'name', text: 'game.sound.play(row.sound)' }])
    expect(code('if (params.sound) game.sound.play(params.sound)')).toEqual({ uses: [], unclear: [] })
    expect(code('const ctx = new AudioContext()').unclear[0]).toMatchObject({ why: 'made' })
    expect(code('game.sound.play(((').uses).toEqual([])
  })

  it('does not take an effect, a tag or a word for a sound', () => {
    expect(refs(`const tag = 'coin'\nworld.find('explosion')\ngame.effects.spawn('fireflies')`)).toEqual([])
  })
})

describe('sounds in project documents', () => {
  it('finds scene music, ambience, weather, steps, objects, effects, links and timelines', () => {
    const { uses, behaviors } = documentSounds('scenes/town.scene.json', {
      name: 'Town',
      mode: '2d',
      environment: { sound: { music: 'assets/theme.ogg', ambience: 'cave' }, weather: { kind: 'rain', amount: 0.5, wind: 0 } },
      entities: [
        { id: 'fire', name: 'Camp', components: { effect: { effect: 'builtin:campfire' }, sound: { sound: 'builtin:embers' } } },
        { id: 'hero', name: 'Mira', components: { behaviors: { TopDownCharacter: { speed: 3 } }, links: [{ when: 'hurt', do: 'sound', value: 'gem' }] } },
        { id: 'gate', name: 'Gate', components: { sequence: { tracks: [{ property: 'sound', keys: [{ time: 0, sound: 'builtin:door' }] }] } } },
      ],
    })
    const at = (ref: string) => uses.find((u) => u.ref === ref)?.where
    expect(at('assets/theme.ogg')).toBe('Music of Town')
    expect(at('builtin:drip')).toBe('The cave ambience of Town')
    expect(at('builtin:rain-light')).toBe('The weather of Town')
    expect(at('builtin:footstep-grass')).toBe('Steps on grass in Town')
    expect(at('builtin:fire')).toBe('Camp in Town (its effect)')
    expect(at('builtin:embers')).toBe('Camp in Town')
    expect(at('builtin:gem')).toBe('Mira in Town (when hurt)')
    expect(at('builtin:door')).toBe('Gate in Town (its timeline)')
    expect(behaviors).toEqual([expect.objectContaining({ behavior: 'TopDownCharacter', entity: 'hero', object: 'Mira in Town' })])
  })

  it('a scene without sound plays nothing by itself', () => {
    const scene = { mode: '2d', environment: { weather: { kind: 'rain', amount: 1, wind: 0 } }, entities: [{ id: 'f', components: { effect: { effect: 'builtin:campfire' } } }] }
    expect(documentSounds('scenes/a.scene.json', scene).uses).toEqual([])
  })

  it('finds them in screens, tables, effects and recipes', () => {
    const shop = { name: 'Shop', nodes: [{ id: 'buy', action: { do: 'sound', id: 'coin' }, text: 'coin' }] }
    expect(documentSounds('ui/shop.ui.json', shop).uses).toEqual([{ ref: 'builtin:coin', kind: 'screen', where: 'The screen Shop', file: 'ui/shop.ui.json' }])
    expect(documentSounds('data/foes.data.json', { name: 'Foes', rows: [{ id: 'a', cry: 'assets/hit.wav' }] }).uses[0]).toMatchObject({ ref: 'assets/hit.wav', kind: 'data' })
    expect(documentSounds('effects/a.effect.json', { name: 'Zap', sound: 'sounds/zap.sound.json' }).uses[0]).toMatchObject({ where: 'The effect Zap' })
    expect(documentSounds('sounds/zap.sound.json', { name: 'Zap', files: ['assets/hit.wav'] }).uses[0]).toMatchObject({ kind: 'sound' })
  })

  it('reads every demo', async () => {
    for (const demo of readdirSync('src/demos', { withFileTypes: true }).filter((d) => d.isDirectory())) {
      const { uses, behaviors } = await projectSoundUses(`src/demos/${demo.name}`)
      expect(uses.length + behaviors.length, demo.name).toBeGreaterThan(3)
      expect(uses.every((u) => u.ref && u.where && u.file)).toBe(true)
    }
  })
})
