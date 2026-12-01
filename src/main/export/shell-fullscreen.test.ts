/**
 * The exported desktop game's one question to its shell: full screen
 * (the game's Settings screen; a controller press can't use the page's own
 * Fullscreen API). Nothing else of the shell is reachable that way.
 */
import { describe, expect, it } from 'vitest'
import { FULLSCREEN_PATH, fullscreenRequest, routeRequest } from './shell/main'
import { SHELL_FULLSCREEN_PATH } from '../../runtime/settings'

describe('the shell’s full screen request', () => {
  it('asks, switches on and off; anything else is not one', () => {
    expect(FULLSCREEN_PATH).toBe(SHELL_FULLSCREEN_PATH)
    expect(fullscreenRequest('age-game://game/__foliage/fullscreen')).toEqual({ set: null })
    expect(fullscreenRequest('age-game://game/__foliage/fullscreen?set=1')).toEqual({ set: true })
    expect(fullscreenRequest('age-game://game/__foliage/fullscreen?set=0')).toEqual({ set: false })
    expect(fullscreenRequest('age-game://game/__foliage/fullscreen?set=yes')).toEqual({ set: null })
    for (const url of ['https://game/__foliage/fullscreen', 'age-game://other/__foliage/fullscreen', 'age-game://game/__foliage/fullscreen/x', 'age-game://game/project/__foliage/fullscreen', 'age-game://game:8080/__foliage/fullscreen', 'nonsense']) {
      expect(fullscreenRequest(url), url).toBeNull()
    }
    // It is never a game file either.
    expect(routeRequest('age-game://game/__foliage/fullscreen')).toBe('__foliage/fullscreen')
  })
})
