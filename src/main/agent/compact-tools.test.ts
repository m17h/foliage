import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { bakeTools } from './bake-tools'
import { boardTools } from './board-tools'
import { explainIssues, referenceText, slimSchema } from './compact-tools'
import { pixelTools } from './pixel-tools'
import { referenceTool } from './reference-tool'
import { rigTools } from './rig-tools'

type Result = { content: { type: string; text?: string }[]; isError?: boolean }
type Def = { name: string; handler: (args: unknown, extra: unknown) => Promise<Result> }

function find(tools: unknown[], name: string): Def {
  const t = (tools as Def[]).find((d) => d.name === name)
  if (!t) throw new Error(`no tool ${name}`)
  return t
}
const text = (r: Result) => r.content.map((c) => c.text ?? '').join('\n')

describe('compact tools: the call is checked against the full schema', () => {
  const invoke = vi.fn(async () => ({ text: 'done', images: [] }) as never)

  it('names the fields an op allows when one is wrong, and changes nothing', async () => {
    invoke.mockClear()
    const draw = find(pixelTools(invoke), 'pixel_draw')
    const result = await draw.handler({ doc: 'art/a.pixel.json', ops: [{ op: 'rect', x: 1, y: 1, w: 4, h: 4, glow: 'red' }] }, {})
    expect(result.isError).toBe(true)
    expect(invoke).not.toHaveBeenCalled()
    const message = text(result)
    expect(message).toContain('nothing was changed')
    expect(message).toContain('ops[0]')
    expect(message).toMatch(/glow/)
    // What a rect takes, so the next call can be right.
    expect(message).toMatch(/Allowed here: \{ op: "rect".*\bcolor\b.*\bfill\?/)
    expect(message).toContain('engine_reference("pixel-ops")')
  })

  it('reads a field that is plainly meant, and says so', async () => {
    invoke.mockClear()
    const draw = find(pixelTools(invoke), 'pixel_draw')
    const result = await draw.handler({ doc: 'art/a.pixel.json', ops: [{ op: 'rect', x: 1, y: 1, w: 4, h: 4, colour: 'red' }] }, {})
    expect(result.isError).toBeFalsy()
    expect(invoke).toHaveBeenCalledWith('pixel.apply', expect.objectContaining({ ops: [expect.objectContaining({ color: 'red' })] }))
    expect(text(result)).toContain('read "colour" as "color"')
  })

  it('lists the op names for an unknown op', async () => {
    const draw = find(pixelTools(invoke), 'pixel_draw')
    const message = text(await draw.handler({ doc: 'a', ops: [{ op: 'square', x: 0 }] }, {}))
    expect(message).toMatch(/ops[0].op: .*'pixels' | 'line' | 'polyline' | 'rect'/)
    expect(message).toContain('polish')
  })

  it('names a missing required field with its type', async () => {
    const draw = find(pixelTools(invoke), 'pixel_draw')
    const message = text(await draw.handler({ doc: 'a', ops: [{ op: 'line', from: [0, 0], color: 1 }] }, {}))
    expect(message).toContain('ops[0].to: expected [number, number], got nothing')
  })

  it('passes a valid call through, parsed', async () => {
    invoke.mockClear()
    const draw = find(pixelTools(invoke), 'pixel_draw')
    await draw.handler({ doc: 'art/a', ops: [{ op: 'rect', x: 0, y: 0, w: 2, h: 2, color: 'red' }], preview: false }, {})
    expect(invoke).toHaveBeenCalledWith('pixel.apply', expect.objectContaining({ doc: 'art/a', ops: [expect.objectContaining({ op: 'rect', w: 2 })] }))
  })

  it('structure ops, character edits, board edits and bake settings answer the same way', async () => {
    const edit = find(pixelTools(invoke), 'pixel_draw')
    expect(text(await edit.handler({ doc: 'a', ops: [{ op: 'addLayer', title: 'x' }] }, {}))).toMatch(/Allowed here: \{ op: "addLayer", name: string/)

    const character = find(rigTools(invoke), 'edit_character')
    const c = text(await character.handler({ character: 'a.rig.json', edit: { addParts: [{ spin: [1, 1] }] } }, {}))
    expect(c).toContain('edit.addParts[0]')
    expect(c).toMatch(/Allowed here: .*\bpivot\?/)
    expect(c).toContain('engine_reference("character-edit")')

    const board = find(boardTools(invoke), 'edit_board')
    expect(text(await board.handler({ board: 'b', edit: { add: [{ name: 'x' }] } }, {}))).toMatch(/edit\.add\[0\].*title/)

    const bake = find(bakeTools(invoke), 'model_to_pixel_art')
    const b = text(await bake.handler({ recipe: 'r.bake.json', settings: { stretch: 32 } }, {}))
    expect(b).toMatch(/Allowed here: .*\bheight\?/)
  })
})

describe('character tracks', () => {
  it('accept per-part tracks that key only some properties', async () => {
    const invoke = vi.fn(async () => ({ text: 'ok', images: [] }) as never)
    const character = find(rigTools(invoke), 'edit_character')
    const result = await character.handler({ character: 'a.rig.json', edit: { animations: { wave: { fps: 8, tracks: { head: { rot: [[0, 0], [2, 8]] } } } } } }, {})
    expect(text(result)).toBe('ok')
    expect(invoke).toHaveBeenCalledWith('rig.edit', expect.objectContaining({ character: 'a.rig.json' }))
  })
})

describe('engine_reference', () => {
  it('returns the topics asked for, generated from the schemas', async () => {
    const ref = referenceTool() as unknown as Def
    const out = text(await ref.handler({ topics: ['pixel-ops', 'bake-settings'] }, {}))
    expect(out).toContain('## pixel_draw draw and fix ops')
    expect(out).toMatch(/- rect: Rectangle\n {4}x: number/)
    expect(out).toContain('- dither')
    expect(out).toContain('## Pixel art bake settings')
    expect(out).toMatch(/- view\?: /)
    const guide = text(await ref.handler({ topics: ['physics'] }, {}))
    expect(guide.length).toBeGreaterThan(500)
  })
})

describe('helpers', () => {
  it('referenceText lists object fields with types and descriptions', () => {
    const t = referenceText('T', z.strictObject({ a: z.number().describe('A number'), b: z.enum(['x', 'y']).optional() }))
    expect(t).toBe('## T\n- a: number: A number\n- b?: "x"|"y"')
  })

  it('explainIssues says what is allowed at the wrong spot', () => {
    const schema = z.strictObject({ list: z.array(z.strictObject({ a: z.number(), b: z.string().optional() })) })
    const data = { list: [{ a: 1, c: 2 }] }
    const parsed = schema.safeParse(data)
    expect(parsed.success).toBe(false)
    const message = explainIssues(parsed.error!, schema, data, 'topic')
    expect(message).toContain('list[0]: Unrecognized key: "c". Allowed here: { a: number, b?: string }')
    expect(message).toContain('engine_reference("topic")')
  })

  it('slimSchema drops size-only keywords and keeps the meaning', () => {
    const slim = slimSchema({
      $schema: 'x', type: 'object',
      properties: { s: { type: 'string', minLength: 1, maxLength: 9, pattern: '^a' }, n: { type: 'integer', minimum: -9007199254740991, maximum: 9007199254740991 }, m: { type: 'number', minimum: 0, maximum: 1 }, r: { type: 'object', propertyNames: { type: 'string' }, additionalProperties: {} } },
    })
    expect(slim).toEqual({ type: 'object', properties: { s: { type: 'string', pattern: '^a' }, n: { type: 'integer' }, m: { type: 'number', minimum: 0, maximum: 1 }, r: { type: 'object' } } })
  })
})

describe('calls the SDK refuses before a tool runs', () => {
  it('ui_screen({}) is answered in plain words, not raw zod issues', async () => {
    const { createEngineServer } = await import('./engine-tools')
    const server = createEngineServer(async () => null as never) as unknown as { instance: { server: { _requestHandlers: Map<string, (r: unknown, e: unknown) => Promise<{ isError?: boolean; content: { text: string }[] }>> } } }
    const call = server.instance.server._requestHandlers.get('tools/call')!
    const r = await call({ method: 'tools/call', params: { name: 'ui_screen', arguments: {} } }, { signal: new AbortController().signal, sendNotification: async () => undefined, sendRequest: async () => undefined })
    expect(r.isError).toBe(true)
    expect(r.content[0]!.text).toContain('Invalid input for ui_screen, nothing was changed')
    expect(r.content[0]!.text).toContain('file: expected')
    expect(r.content[0]!.text).not.toContain('"code"')
  })
})
