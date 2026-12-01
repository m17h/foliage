import { afterEach, describe, expect, it } from 'vitest'
import { bestMatch, describeModelText, modelToolLabels, modelTools, searchMany, searchMotionText, setModelConverterForAgent, useMotionText } from './model-tools'

describe('describe_model', () => {
  it('lists exact clip and bone names, size and problems', () => {
    const text = describeModelText({
      path: 'assets/hero.glb',
      ok: true,
      error: null,
      clips: [{ name: 'Idle', duration: 2 }, { name: 'Run', duration: 0.6 }],
      bones: ['Root', 'HandR'],
      nodes: ['Hero'],
      skinned: true,
      triangles: 288,
      materials: 1,
      textures: 0,
      size: [0.7, 1.97, 0.42],
      bottom: 0,
      externalFiles: [],
      notes: [],
    })
    expect(text).toContain('animations: Idle (2.00 s), Run (0.60 s)')
    expect(text).toContain('bones: Root, HandR')
    expect(text).toContain('0.7 x 1.97 x 0.42')
    expect(text).not.toContain('anchor "bottom"')
    const broken = describeModelText({ path: 'a.glb', ok: false, error: 'uses Draco', clips: [], bones: [], nodes: [], skinned: false, triangles: 0, materials: 0, textures: 0, size: null, bottom: null, externalFiles: [], notes: [] })
    expect(broken).toMatch(/CAN'T BE SHOWN: uses Draco/)
    expect(modelToolLabels({ path: 'assets/models/hero.glb' }).describe_model).toBe('Describe model "hero.glb"')
  })
})

describe('describe_model on FBX / OBJ files', () => {
  const description = { path: 'assets/hero.glb', ok: true, error: null, clips: [{ name: 'Walk', duration: 1 }], bones: [], nodes: [], skinned: true, triangles: 12, materials: 1, textures: 0, size: [0.5, 1.8, 0.3] as [number, number, number], bottom: 0, externalFiles: [], notes: [] }
  const tool = (asked: string[]) => modelTools((async (_method: string, params: { path: string }) => { asked.push(params.path); return { ...description, path: params.path } }) as never)[0]!
  const text = (r: { content: { type: string; text?: string }[] }) => r.content.map((c) => c.text ?? '').join('\n')
  afterEach(() => setModelConverterForAgent(null))

  it('converts first and describes the .glb, naming it', async () => {
    const asked: string[] = []
    setModelConverterForAgent(async (path: string) => ({ source: path, glb: 'assets/hero.glb', state: 'done', message: 'Converted to hero.glb.', notes: ['It was 180 units across, so it was read as centimeters and scaled to 1.80 m.'], facts: null }))
    const out = text(await tool(asked).handler({ path: 'assets/hero.fbx' } as never, {}) as never)
    expect(asked).toEqual(['assets/hero.glb'])
    expect(out).toMatch(/^assets\/hero\.fbx was converted to assets\/hero\.glb through Blender: use the \.glb/)
    expect(out).toContain('read as centimeters')
    expect(out).toContain('animations: Walk (1.00 s)')
  })

  it('says why when it can\'t be converted, and leaves .glb paths alone', async () => {
    const asked: string[] = []
    setModelConverterForAgent(async (path: string) => ({ source: path, glb: null, state: 'needs-blender', message: 'FBX models need Blender (free) to become a .glb the engine can show. Set up Blender in Settings → Connections.', notes: [], facts: null }))
    const r = await tool(asked).handler({ path: 'assets/hero.fbx' } as never, {}) as never as { isError?: boolean; content: { type: string; text?: string }[] }
    expect(r.isError).toBe(true)
    expect(text(r)).toMatch(/can't be shown until it is converted to \.glb: FBX models need Blender/)
    await tool(asked).handler({ path: 'assets/tree.glb' } as never, {})
    expect(asked).toEqual(['assets/tree.glb'])
  })
})

describe('shared motion tools', () => {
  it('describes library clips, skeleton and retargeting warnings', () => {
    const text = describeModelText({
      path: 'assets/knight.glb', ok: true, error: null,
      clips: [{ name: 'Idle', duration: 2 }, { name: 'Walk_Loop', duration: 1.1, source: 'assets/motion/ual.glb' }],
      bones: ['pelvis'], nodes: [], skinned: true, triangles: 10, materials: 1, textures: 0, size: [1, 1.8, 0.5], bottom: 0, externalFiles: [], notes: [],
      motion: { sidecar: 'assets/knight.motion.json', libraries: [{ path: 'assets/motion/ual.glb', clips: 43, error: null }], scheme: 'Mixamo', humanoid: true, missing: ['left arm'], summary: 'Retargeted from A to B.', warnings: ['Left arm not mapped on the model (it will not move).'], problems: [] },
    })
    expect(text).toContain('animations: Idle (2.00 s)')
    expect(text).toContain('from library assets/motion/ual.glb (1): Walk_Loop')
    expect(text).toContain('skeleton: Mixamo, humanoid (not found: left arm)')
    expect(text).toContain('warning: Left arm not mapped')
  })

  it('lists search candidates with the value to pass to use_motion', () => {
    const text = searchMotionText({
      results: [{ name: 'Sword_Heavy_Combo', clip: 'pack:ual2/UAL2_Standard.glb#Sword_Heavy_Combo', source: 'pack:ual2/UAL2_Standard.glb', attached: false, summary: 'combat, plays once, 4.33 s, hands busy', score: 5, why: ['name has "heavy"'] }],
      searched: [{ source: 'pack UAL2 (CC0)', clips: 43 }],
      note: null,
    })
    expect(text).toContain('1. Sword_Heavy_Combo — combat')
    expect(text).toContain('clip: "pack:ual2/UAL2_Standard.glb#Sword_Heavy_Combo"')
    expect(useMotionText({ model: 'assets/k.glb', clip: 'Sword_Heavy_Combo', library: 'assets/motion/ual2.glb', copied: true, entities: ['e1'], summary: null, warnings: [] })).toContain('entity.model.play("Sword_Heavy_Combo")')
    expect(modelToolLabels({ clip: 'pack:a/b.glb#Walk' }).use_motion).toBe('Use motion "Walk"')
  })
})

describe('the clip use: true picks', () => {
  it('skips a clip that adds what the query did not ask for', () => {
    const results = [{ name: 'Crouch_Idle_Loop' }, { name: 'Idle_Loop' }, { name: 'Idle_Talking' }]
    expect(bestMatch('idle loop', results)?.name).toBe('Idle_Loop')
    expect(bestMatch('crouch idle', results)?.name).toBe('Crouch_Idle_Loop')
    expect(bestMatch('walk', [{ name: 'Walk_Back' }])?.name).toBe('Walk_Back')
  })
})
