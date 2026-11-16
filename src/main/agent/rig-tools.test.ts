import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { buildEngineGuideFile, RIG_GUIDE } from '../../shared/agent-guide'
import { rigToolSchemas } from '../../shared/rig/tool-schemas'
import { renderRigResult, rigTools } from './rig-tools'
import { toolLabel } from './mapping'
import { needsApproval } from './permissions'

describe('layered character tools', () => {
  it('accept well-formed calls and refuse malformed ones', () => {
    const edit = z.object(rigToolSchemas.edit_character)
    const ok = edit.safeParse({
      character: 'art/hero.rig.json',
      edit: {
        addParts: [{ name: 'item', parent: 'armFront', variants: { sword: { image: 'sword.png', pivot: [1.5, 8] } } }],
        animations: { wave: { fps: 8, poses: [{ f: 0, parts: { armFront: -30, torso: { y: 1 }, shinFront: { reach: [2, 0] } } }], events: [[1, 'hit']] } },
        starterMotions: { names: ['walk'] },
      },
    })
    expect(ok.success).toBe(true)
    expect(edit.safeParse({ character: 'a.rig.json', edit: { addParts: [{ name: 'bad name' }] } }).success).toBe(false)
    expect(edit.safeParse({ character: 'a.rig.json', edit: { animations: { a: { poses: [{ f: 0, parts: { arm: { rotation: 3 } } }] } } } }).success).toBe(false)
    expect(edit.safeParse({ character: 'a.rig.json', edit: { typo: true } }).success).toBe(false)
    const fromImage = z.object(rigToolSchemas.character_from_image)
    expect(fromImage.safeParse({ image: 'art/fox.png', template: 'quadruped', regions: { tail1: [[0, 0, 4, 4]] } }).success).toBe(true)
    expect(fromImage.safeParse({ image: 'art/fox.png', template: 'dragon' }).success).toBe(false)
  })

  it('return the text and every picture with a caption', () => {
    const out = renderRigResult({ path: 'a.rig.json', text: 'Hero 24x24', images: [{ mimeType: 'image/png', base64: 'AAAA', width: 10, height: 5, caption: 'walk' }] })
    expect(out.content).toEqual([
      { type: 'text', text: 'Hero 24x24' },
      { type: 'text', text: 'Image: walk (10x5)' },
      { type: 'image', data: 'AAAA', mimeType: 'image/png' },
    ])
  })

  it('turn editor errors into tool errors', async () => {
    const tools = rigTools(async () => {
      throw new Error('There is no part "x".')
    })
    const view = tools.find((t) => t.name === 'view_character')!
    const handler = view.handler as unknown as (args: unknown, extra: unknown) => Promise<unknown>
    const result = await handler({ character: 'a.rig.json' }, {})
    expect(result).toEqual({ isError: true, content: [{ type: 'text', text: 'There is no part "x".' }] })
  })

  it('view_character shows the pictures, or with facts the description in words', async () => {
    const calls: string[] = []
    const view = rigTools((async (method: string) => { calls.push(method); return { text: 'ok', images: [] } }) as never).find((t) => t.name === 'view_character')!
    const handler = view.handler as unknown as (args: unknown, extra: unknown) => Promise<{ isError?: boolean }>
    await handler({ character: 'a.rig.json', onion: true }, {})
    await handler({ character: 'a.rig.json', facts: true }, {})
    expect((await handler({ character: 'a.rig.json', facts: true, bones: true }, {})).isError).toBe(true)
    expect(calls).toEqual(['rig.view', 'rig.describe'])
    expect(toolLabel('mcp__engine__view_character', { character: 'a/b.rig.json', facts: true }, '/p').title).toBe('Describe character "b.rig.json"')
  })

  it('are engine tools: titled, never asking for permission', () => {
    expect(toolLabel('mcp__engine__view_character', { character: 'art/hero/hero.rig.json' }, '/p')).toEqual({ kind: 'engine', title: 'View character "hero.rig.json"' })
    expect(toolLabel('mcp__engine__character_from_image', { image: 'art/fox.png' }, '/p').title).toBe('Make a character from "fox.png"')
    expect(needsApproval('mcp__engine__edit_character', {}, 'ask', '/p')).toBe(false)
  })

  it('are explained briefly in the engine reference', () => {
    expect(RIG_GUIDE).toContain('character_from_image')
    expect(RIG_GUIDE).toContain('view_character')
    expect(buildEngineGuideFile()).toContain(RIG_GUIDE)
    expect(RIG_GUIDE.length).toBeLessThan(2200)
  })
})
