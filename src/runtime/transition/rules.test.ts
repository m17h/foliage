import { describe, expect, it } from 'vitest'
import { DEFAULT_TRANSITION } from '@shared/transition/format'
import { sceneChangeTransition } from './rules'
import { buildRegistry } from '../behaviors'
import { BUILTIN_MODULES } from '../builtin'

describe("a behavior's Scene change settings", () => {
  it("GameRules' defaults are the fade every game had: black, half a second, half out and half in", () => {
    const info = buildRegistry(BUILTIN_MODULES).infos.find((i) => i.name === 'GameRules')!
    const defaults = Object.fromEntries(Object.entries(info.params).map(([k, spec]) => [k, 'default' in spec ? spec.default : null]))
    expect(sceneChangeTransition(defaults as never)).toEqual(DEFAULT_TRANSITION)
  })

  it('reads each setting, and None is a cut', () => {
    expect(sceneChangeTransition({ transition: 'none', transitionTime: 1 })).toBeNull()
    expect(
      sceneChangeTransition({
        transition: 'wipe',
        transitionTime: 1,
        transitionColor: '#ffffff',
        transitionOut: 0.3,
        transitionIn: 0,
        transitionEase: 'steps',
        transitionEdge: 'hard',
        transitionDirection: 'up-left',
      }),
    ).toEqual({ kind: 'wipe', color: '#ffffff', out: 0.3, in: 0.5, ease: 'steps', edge: 'hard', angle: 225, at: 'player' })
    expect(sceneChangeTransition({ transition: 'iris', transitionTime: 0.8, transitionAt: { id: 'door', destroyed: false } as never })?.at).toEqual({ object: 'door' })
    // The project's own picture, straight from the card's setting.
    expect(sceneChangeTransition({ transition: 'art/swirl.png', transitionTime: 0.5 })).toMatchObject({ kind: 'picture', picture: 'art/swirl.png' })
    // A kind a newer project saved and an older engine doesn't know: a fade.
    expect(sceneChangeTransition({ transition: 'swirl', transitionTime: 0.5 })?.kind).toBe('fade')
  })
})
