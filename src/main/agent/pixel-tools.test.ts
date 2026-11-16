import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { PIXEL_GUIDE, buildEngineGuideFile } from '../../shared/agent-guide'
import { PIXEL_SCRIPT_API, pixelCall, pixelSchemas, pixelTools } from './pixel-tools'
import { referenceFor } from './reference-tool'
import { toolLabel } from './mapping'
import { needsApproval } from './permissions'
import type { EngineInvoker } from './types'

describe('pixel tools', () => {
  it('accept well-formed drawing and refuse what the editor would refuse', () => {
    const draw = z.object(pixelSchemas.pixel_draw)
    expect(draw.safeParse({
      doc: 'art/hero',
      layer: 'Body',
      frames: 'idle',
      ops: [
        { op: 'grid', x: 2, y: 3, rows: ['.oo.', 'osso'] },
        { op: 'rect', x: 0, y: 0, w: 4, h: 4, color: 'skin2', mirror: 'x' },
        { op: 'line', from: [0, 0], to: [5, 3], color: 1, perfect: true, frames: [0, 2] },
        { op: 'shade', strength: 1.5 },
        { op: 'outline', color: 'selective' },
        { op: 'rotate', angle: 30 },
      ],
    }).success).toBe(true)
    expect(draw.safeParse({ doc: 'a', ops: [] }).success).toBe(false)
    expect(draw.safeParse({ doc: 'a', ops: [{ op: 'rect', x: 0, y: 0, w: 1, h: 1 }] }).success).toBe(false)
    expect(draw.safeParse({ doc: 'a', ops: [{ op: 'rect', x: 0, y: 0, w: 1, h: 1, color: 1, extra: true }] }).success).toBe(false)
    expect(draw.safeParse({ doc: 'a', ops: [{ op: 'addLayer' }] }).success).toBe(false)
    expect(draw.safeParse({ doc: 'a', ops: [{ op: 'line', from: [0], to: [1, 1], color: 1 }] }).success).toBe(false)
    // Structure ops (layers, frames, palette) go in the same list.
    expect(draw.safeParse({ doc: 'a', ops: [{ op: 'addFrames', count: 3, copyOf: 0 }, { op: 'setAnimation', name: 'run', from: 1, to: 3 }, { op: 'updateLayer', layer: 'l1', tags: ['part:arm-left'] }, { op: 'rect', x: 0, y: 0, w: 1, h: 1, color: 1 }] }).success).toBe(true)
    expect(draw.safeParse({ doc: 'a', undo: 2 }).success).toBe(true)
    expect(z.object(pixelSchemas.pixel_create).safeParse({ path: 'art/x', width: 0, height: 8 }).success).toBe(false)
    expect(z.object(pixelSchemas.pixel_reference).safeParse({ image: 'refs/knight.png', doc: 'art/knight', width: 32, height: 32, palette: 'meadow' }).success).toBe(true)
    expect(z.object(pixelSchemas.pixel_view).safeParse({ doc: 'a', mode: 'onion', frames: { from: 0, to: 3 } }).success).toBe(true)
    expect(z.object(pixelSchemas.pixel_view).safeParse({ doc: 'a', mode: 'check', fix: true }).success).toBe(true)
    expect(z.object(pixelSchemas.pixel_create).safeParse({ source: 'refs/hero.png', width: 32 }).success).toBe(true)
  })

  it('send each merged action to its editor method, and refuse fields of another action with what is allowed', async () => {
    const calls: [string, unknown][] = []
    const invoke = (async (m: string, params: unknown) => { calls.push([m, params]); return { text: 'ok' } }) as unknown as EngineInvoker
    const tools = Object.fromEntries(pixelTools(invoke).map((t) => [t.name, t.handler as (args: unknown, extra: unknown) => Promise<{ isError?: boolean; content: { text?: string }[] }>]))
    const run = (name: string, args: unknown) => tools[name]!(args, {})
    await run('pixel_create', { path: 'art/a.pixel.json', width: 16, height: 16 })
    await run('pixel_create', { source: 'refs/hero.png', width: 32, palette: 'meadow' })
    await run('pixel_draw', { doc: 'a', ops: [{ op: 'addLayer', name: 'Arm' }] })
    await run('pixel_draw', { doc: 'a', ops: [{ op: 'rect', x: 0, y: 0, w: 1, h: 1, color: 1 }] })
    await run('pixel_draw', { doc: 'a', undo: 2 })
    await run('pixel_view', {})
    await run('pixel_view', { doc: 'a', rows: { frame: 0 } })
    await run('pixel_view', { doc: 'a', mode: 'onion', frames: 'all' })
    await run('pixel_view', { doc: 'a', mode: 'check', fix: true })
    await run('pixel_export', { doc: 'a', parts: true })
    await run('pixel_export', { doc: 'a', gif: true, parts: { untagged: 'body' } })
    expect(calls).toEqual([
      ['pixel.create', { path: 'art/a.pixel.json', width: 16, height: 16 }],
      ['pixel.import', { source: 'refs/hero.png', width: 32, palette: 'meadow' }],
      ['pixel.apply', { doc: 'a', ops: [{ op: 'addLayer', name: 'Arm' }], preview: false }],
      ['pixel.apply', { doc: 'a', ops: [{ op: 'rect', x: 0, y: 0, w: 1, h: 1, color: 1 }] }],
      ['pixel.history', { doc: 'a', undo: 2 }],
      ['pixel.list', {}],
      ['pixel.inspect', { doc: 'a', grid: { frame: 0 } }],
      ['pixel.preview', { doc: 'a', mode: 'onion', frames: 'all' }],
      ['pixel.check', { doc: 'a', fix: true }],
      ['pixel.parts', { doc: 'a' }],
      ['pixel.export', { doc: 'a', gif: true }],
      ['pixel.parts', { doc: 'a', untagged: 'body' }],
    ].map(([m, params]) => [m, expect.objectContaining(params as object)]))
    const n = calls.length
    expect(await run('pixel_view', { doc: 'a', mode: 'onion', fix: true })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('fix: not for mode "onion". It takes frames, layers, region') }] })
    expect(await run('pixel_create', { source: 'refs/a.png', layers: ['x'] })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('only for a blank document') }] })
    expect(await run('pixel_create', { path: 'art/b' })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('path, width and height') }] })
    expect(await run('pixel_draw', { doc: 'a', ops: [{ op: 'nope' }] })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('addLayer') }] })
    expect(await run('pixel_draw', { doc: 'a', ops: [{ op: 'clear' }], undo: 1 })).toMatchObject({ isError: true })
    expect(calls).toHaveLength(n)
  })

  it('return text and the preview image, and turn failures into tool errors', async () => {
    const invoke = vi.fn().mockResolvedValue({ text: 'Drew 4 pixels.', image: { mimeType: 'image/png', base64: 'AAA', width: 1, height: 1 } }) as unknown as EngineInvoker
    expect(await pixelCall(invoke, 'pixel.apply', { doc: 'a', ops: [] })).toEqual({ content: [{ type: 'text', text: 'Drew 4 pixels.' }, { type: 'image', data: 'AAA', mimeType: 'image/png' }] })
    const fail = vi.fn().mockRejectedValue(new Error('Operation 1 (rect): Unknown color "nope".')) as unknown as EngineInvoker
    expect(await pixelCall(fail, 'pixel.apply', { doc: 'a', ops: [] })).toEqual({ isError: true, content: [{ type: 'text', text: 'Operation 1 (rect): Unknown color "nope".' }] })
  })

  it('are titled engine tools that never ask for permission', () => {
    expect(toolLabel('mcp__engine__pixel_draw', { doc: 'art/hero', ops: [{}, {}] }, '/p')).toEqual({ kind: 'engine', title: 'Draw on "art/hero" (2 ops)' })
    expect(toolLabel('mcp__engine__pixel_reference', { image: 'refs/k.png' }, '/p').title).toBe('Pixel art from "refs/k.png"')
    expect(needsApproval('mcp__engine__pixel_script', {}, 'ask', '/p')).toBe(false)
  })

  it('are taught briefly in the guide, with the script API served by engine_reference', () => {
    expect(PIXEL_GUIDE).toContain('pixel_reference')
    expect(PIXEL_GUIDE.length).toBeLessThan(2000)
    expect(buildEngineGuideFile()).toContain(PIXEL_GUIDE)
    for (const name of ['layer(', 'read(', 'canvas(', 'animation(', 'isoBox', 'outline(', 'shade(', 'stamp(']) expect(PIXEL_SCRIPT_API).toContain(name)
    expect(referenceFor('pixel-script')).toContain(PIXEL_SCRIPT_API)
  })
})
