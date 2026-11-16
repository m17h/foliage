import { describe, expect, it } from 'vitest'
import { SPLAT_PLAYBOOK } from './agent-core'
import { BAKE_GUIDE, BOARD_GUIDE, GAME_CODE_GUIDE, GUIDE_TOPICS, PIXEL_GUIDE, REFERENCE_INDEX, RIG_GUIDE, SCENE_FORMAT_GUIDE, buildAgentSystemGuide, buildEngineGuideFile } from './agent-guide'

describe('agent instructions', () => {
  it('leave experimental splats out of the instructions every turn gets (they come with the setting)', () => {
    expect(buildAgentSystemGuide().toLowerCase()).not.toContain('splat')
    expect(buildEngineGuideFile().toLowerCase()).not.toContain('make_splat')
    expect(SPLAT_PLAYBOOK).toContain('make_splat')
  })

  it('name only tools that exist (merged tools are gone from the text)', () => {
    const text = buildAgentSystemGuide() + buildEngineGuideFile()
    for (const old of ['get_entities', 'list_behaviors', 'stop_game', 'get_game_state', 'send_game_input', 'capture_game', 'pixel_inspect', 'pixel_preview', 'pixel_check', 'pixel_edit', 'pixel_history', 'pixel_import', 'pixel_parts', 'adjust_pixel_art', 'preview_pixel_art', 'touch_up_pixel_art', 'list_boards', 'show_board', 'describe_character']) {
      expect(text, old).not.toMatch(new RegExp(`\b${old}\b`))
    }
  })

  it('keep the per-turn core small and point at every other section of the reference', () => {
    const core = buildAgentSystemGuide()
    // Raised from 22,000 for sliders, surfaces, 2D layers, effects and saved objects: at most
    // 350 characters of core each (when to use it and which topic to read); the rest is topics.
    expect(core.length).toBeLessThan(23_500)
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
