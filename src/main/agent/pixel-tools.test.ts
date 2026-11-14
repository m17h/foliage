import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { PIXEL_GUIDE, buildEngineGuideFile } from '../../shared/agent-guide'
import { PIXEL_SCRIPT_API, pixelCall, pixelSchemas } from './pixel-tools'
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
    expect(draw.safeParse({ doc: 'a', ops: [{ op: 'addLayer', name: 'x' }] }).success).toBe(false)
    expect(draw.safeParse({ doc: 'a', ops: [{ op: 'line', from: [0], to: [1, 1], color: 1 }] }).success).toBe(false)
    const edit = z.object(pixelSchemas.pixel_edit)
    expect(edit.safeParse({ doc: 'a', ops: [{ op: 'addFrames', count: 3, copyOf: 0 }, { op: 'setAnimation', name: 'run', from: 1, to: 3 }, { op: 'updateLayer', layer: 'l1', tags: ['part:arm-left'] }] }).success).toBe(true)
    expect(edit.safeParse({ doc: 'a', ops: [{ op: 'rect', x: 0, y: 0, w: 1, h: 1, color: 1 }] }).success).toBe(false)
    expect(z.object(pixelSchemas.pixel_create).safeParse({ path: 'art/x', width: 0, height: 8 }).success).toBe(false)
    expect(z.object(pixelSchemas.pixel_reference).safeParse({ image: 'refs/knight.png', doc: 'art/knight', width: 32, height: 32, palette: 'meadow' }).success).toBe(true)
    expect(z.object(pixelSchemas.pixel_preview).safeParse({ doc: 'a', mode: 'onion', frames: { from: 0, to: 3 } }).success).toBe(true)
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
