import { expect, it } from 'vitest'
import { ApiIndex, declarationsOf } from './api-lookup'

const API = `/** What a sound call takes. */
export interface PlaySoundOptions {
    /** 0 to 1. */
    volume?: number;
}
export interface Sounds {
    /** Plays a sound once. */
    play(file: string, options?: PlaySoundOptions): void;
}
/**
 * A running game.
 */
export interface Game {
    readonly sound: Sounds;
    /** Values of your own. */
    data: Record<string, unknown>;
}
export declare class Mover {
    private readonly game;
    /** A push. */
    push(strength: number): void;
}
declare const inside: number;
`
const index = new ApiIndex(declarationsOf(API, 'runtime/api', new Set(['Game', 'Sounds', 'Mover', 'PlaySoundOptions'])))

it('answers types, members, paths and bare member names from the declarations', () => {
  expect(index.find('Mover')).toContain('A push.')
  expect(index.find('Mover')).not.toContain('private')
  expect(index.find('game')).toContain('A running game.')
  expect(index.find('Game.data')).toMatch(/Values of your own\.[\s\S]*data: Record/)
  const play = index.find('game.sound.play()')!
  expect(play).toContain('Plays a sound once.')
  expect(play).toContain('volume?: number')
  expect(index.find('push')).toContain("Mover.push (import from 'engine')")
  expect(index.find('inside')).toContain('engine internals')
  expect(index.find('nothing')).toBeNull()
  expect(index.near('MoverApi')).toEqual(['Mover'])
})
