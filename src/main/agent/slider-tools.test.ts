import { describe, expect, it, vi } from 'vitest'
import type { EngineInvoker } from './types'
import { editBuildingFirst, sliderTools } from './slider-tools'
import { BEHAVIOR_NOT_KNOWN_YET } from '../../shared/sliders/apply'

type Call = (args: unknown, extra: unknown) => Promise<{ isError?: boolean; content: { type: string; text?: string }[] }>
const handlerOf = (invoke: EngineInvoker) => (sliderTools(invoke)[0] as unknown as { handler: Call }).handler

describe('the sliders tool', () => {
  it("a behavior whose settings aren't known yet: the code is built and the call tried once more", async () => {
    const calls: string[] = []
    let built = false
    const invoke = vi.fn(async (method: string) => {
      calls.push(method)
      if (method === 'game.check') {
        built = true
        return { ok: true }
      }
      if (!built) throw new Error(`Nothing was changed.\nhover, target 1: ${BEHAVIOR_NOT_KNOWN_YET}: "Hover"'s settings aren't known yet`)
      return { summary: 'made', sliders: [] }
    }) as unknown as EngineInvoker
    expect((await editBuildingFirst(invoke, { make: [] })).summary).toBe('made')
    expect(calls).toEqual(['sliders.edit', 'game.check', 'sliders.edit'])
    // Other errors are answered as they are, without a build.
    const plain = vi.fn(async () => {
      throw new Error('There is no slider "x".')
    }) as unknown as EngineInvoker
    await expect(editBuildingFirst(plain, { values: { x: 1 } })).rejects.toThrow('no slider')
    expect(plain).toHaveBeenCalledTimes(1)
  })

  it('a press whose handlers ran comes with a picture of the game; one nothing listens to does not', async () => {
    const shot = { base64: 'jpg', mimeType: 'image/jpeg', width: 2, height: 2 }
    let pressed: string[] = ['respawn']
    const invoke = vi.fn(async (method: string) => (method === 'game.capture' ? shot : { summary: 'Pressed respawn', sliders: [], pressed })) as unknown as EngineInvoker
    const ran = await handlerOf(invoke)({ press: ['respawn'] }, {})
    expect(ran.content.map((c) => c.type)).toEqual(['text', 'text', 'image'])
    pressed = []
    const none = await handlerOf(invoke)({ press: ['respawn'] }, {})
    expect(none.content.map((c) => c.type)).toEqual(['text'])
  })
})
