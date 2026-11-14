import { describe, expect, it } from 'vitest'
import { BAKE_GUIDE, BOARD_GUIDE, GAME_CODE_GUIDE, GUIDE_TOPICS, PIXEL_GUIDE, REFERENCE_INDEX, RIG_GUIDE, SCENE_FORMAT_GUIDE, buildAgentSystemGuide, buildEngineGuideFile } from './agent-guide'

describe('agent instructions', () => {
  it('keep the per-turn core small and point at every other section of the reference', () => {
    const core = buildAgentSystemGuide()
    expect(core.length).toBeLessThan(22_000)
    expect(core).toContain('mcp__engine__')
    expect(core).toContain(REFERENCE_INDEX)
    expect(core).toContain('mcp__engine__engine_reference')
    // Every guide topic is named in the index, has content, and is in the reference file too.
    const file = buildEngineGuideFile()
    expect(Object.keys(GUIDE_TOPICS).length).toBeGreaterThan(6)
    for (const [topic, text] of Object.entries(GUIDE_TOPICS)) {
      expect(REFERENCE_INDEX, topic).toContain('`' + topic + '`')
      expect(text.length, topic).toBeGreaterThan(300)
      for (const part of text.split('\n\n').slice(0, 3)) expect(file, topic).toContain(part)
    }
    // Nothing is lost: the reference holds every guide in full.
    for (const guide of [SCENE_FORMAT_GUIDE, GAME_CODE_GUIDE, BOARD_GUIDE, PIXEL_GUIDE, RIG_GUIDE, BAKE_GUIDE]) expect(file).toContain(guide)
    // The detailed references are not in the core.
    for (const detail of [BOARD_GUIDE, PIXEL_GUIDE, RIG_GUIDE, BAKE_GUIDE, '### Physics\n', '### Sprites and 2D\n', '### 3D models\n']) expect(core).not.toContain(detail)
  })
})
