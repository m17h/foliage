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

  it('send one-off scripts to node, not Python (the pilot ran python, which was not installed)', () => {
    const core = buildAgentSystemGuide()
    expect(core).toContain('use `node -e`, always installed; Python may not be.')
    // Engine-locked backdrops are not the user's locks.
    expect(core).toContain('backdrop layers the engine locked')
  })

  it('2D: before a level is done, close shots along the path with collider outlines, and the placement lint (P12)', () => {
    const core = buildAgentSystemGuide()
    expect(core).toContain("2D: before calling a level done, take close\nshots along the hero's path (`view` `distance` 3, about 100+ px/m, `colliders: true`)\nand fix every `placement` line `play_game` reports.")
  })

  it('say one thing about placing by script (B15)', () => {
    const core = buildAgentSystemGuide()
    expect(core).toContain('write a\n    script only for a layout they cannot express')
    expect(core).not.toMatch(/never compute positions/i)
  })

  it('run Finish only for new scenes and keep what the user set by hand (B16, B19)', () => {
    const core = buildAgentSystemGuide()
    expect(core).toContain('When you make a\nnew scene or level, **Finish** it; other requests skip Finish')
    expect(core).not.toMatch(/Finish \(every scene\)|Whatever route\s+you take, \*\*Finish/)
    expect(core).toContain("**Values the user changed by hand are theirs:** don't reset them; if your\nchange needs to, say so.")
    expect(core).toMatch(/Leave the look, mood, sound and other environment\s+settings as they are unless the user asks/)
  })

  it('turn sound on with a field set_environment has (B17)', () => {
    const core = buildAgentSystemGuide()
    expect(core).toContain('Sound on: `set_environment` `sound: {}`')
    expect(core).not.toContain('`environment.sound` on')
  })

  it('have one "which way" table with one default per row, hand-drawn only when asked (B18)', () => {
    const core = buildAgentSystemGuide()
    expect(core.match(/\*\*Which way\*\*/g)).toHaveLength(1)
    const rows = core.split('\n').filter((l) => /^\s+\| (a |props)/.test(l))
    expect(rows.length).toBeGreaterThanOrEqual(4)
    expect(rows.find((r) => r.includes('a 2D character'))).toContain('a 2D kit hero')
    expect(rows.find((r) => r.includes('hand-drawn'))).toContain('when the user asks')
    expect(core).toContain('Hand-drawn, when asked: `create_character`')
  })

  it('claim lock checks for direct file edits only on scene files (B11)', () => {
    expect(buildAgentSystemGuide()).toMatch(/Of direct file edits only scene\s+files are checked against locks/)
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
