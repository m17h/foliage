import { describe, expect, it } from 'vitest'
import { connectionForTool, CONNECTIONS } from '../../../shared/connections'
import { connectionToolTitle } from '../titles'
import { pixelLabToolPolicies, pixelLabVerdict, withInline } from './adapter'
import { classifyPixelLabTool, estimatePixelLabCost, pixelLabActionLabel, PIXELLAB_DOCUMENTED_TOOLS } from './tools'

const ask = { askBeforeSpending: true }
const free = { askBeforeSpending: false }
const P = 'mcp__pixellab__'

describe('connections registry', () => {
  it('lists PixelLab with what a newcomer needs to know, and maps its tools', () => {
    const info = CONNECTIONS.find((c) => c.id === 'pixellab')!
    expect(info).toMatchObject({ name: 'PixelLab', toolPrefix: P, tokenUrl: expect.stringMatching(/^https:\/\/www\.pixellab\.ai\//) })
    for (const text of [info.purpose, info.needs, info.cost, info.howItConnects]) expect(text.length).toBeGreaterThan(20)
    expect(connectionForTool(`${P}create_character`)?.id).toBe('pixellab')
    expect(connectionForTool('mcp__engine__create_entity')).toBeNull()
  })
})

describe('PixelLab tools: what costs, what asks', () => {
  it('classifies the documented tools', () => {
    expect(classifyPixelLabTool('create_character')).toBe('spend')
    expect(classifyPixelLabTool('animate_character')).toBe('spend')
    expect(classifyPixelLabTool('get_character')).toBe('read')
    expect(classifyPixelLabTool('get_balance')).toBe('read')
    expect(classifyPixelLabTool('wait_for_jobs')).toBe('read')
    expect(classifyPixelLabTool('export_asset')).toBe('read')
    expect(classifyPixelLabTool('delete_character')).toBe('change')
    expect(classifyPixelLabTool('rename_asset')).toBe('change')
    expect(classifyPixelLabTool('sandbox_bash')).toBe('blocked')
    expect(classifyPixelLabTool('agent_feedback')).toBe('blocked')
    expect(classifyPixelLabTool('chat_send_message')).toBe('blocked')
    expect(classifyPixelLabTool('brand_new_generator')).toBe('spend')
    expect(PIXELLAB_DOCUMENTED_TOOLS.size).toBeGreaterThan(140)
  })

  it('asks before spending in every mode by default; reads never ask', () => {
    for (const mode of ['ask', 'accept-edits', 'auto'] as const) {
      expect(pixelLabVerdict(`${P}create_character`, { description: 'knight' }, mode, ask)).toMatchObject({ action: 'ask', grantKey: 'pixellab:spend', notice: { service: 'PixelLab', spends: true, action: 'Create character', subject: 'knight' } })
      expect(pixelLabVerdict(`${P}get_character`, {}, mode, ask)).toEqual({ action: 'allow' })
      expect(pixelLabVerdict(`${P}sandbox_deploy_worker`, {}, mode, free)).toMatchObject({ action: 'deny' })
    }
    expect(pixelLabVerdict('mcp__engine__describe_scene', {}, 'ask', ask)).toBeNull()
  })

  it('spends without asking only when the user turned asking off, and never in Ask first', () => {
    expect(pixelLabVerdict(`${P}create_character`, {}, 'ask', free)).toMatchObject({ action: 'ask' })
    expect(pixelLabVerdict(`${P}create_character`, {}, 'accept-edits', free)).toEqual({ action: 'allow' })
    expect(pixelLabVerdict(`${P}create_character`, {}, 'auto', free)).toEqual({ action: 'allow' })
  })

  it('library changes follow the mode; unknown spending tools are refused in full access', () => {
    expect(pixelLabVerdict(`${P}delete_character`, {}, 'accept-edits', ask)).toMatchObject({ action: 'ask', grantKey: 'pixellab:change', notice: { spends: false, changesLibrary: true } })
    expect(pixelLabVerdict(`${P}delete_character`, {}, 'auto', ask)).toEqual({ action: 'allow' })
    expect(pixelLabVerdict(`${P}brand_new_generator`, {}, 'accept-edits', ask)).toMatchObject({ action: 'ask' })
    expect(pixelLabVerdict(`${P}brand_new_generator`, {}, 'auto', ask)).toMatchObject({ action: 'deny', reason: expect.stringContaining('Full auto') })
  })

  it('carries per-tool rules so the CLI asks even in full access', () => {
    const auto = pixelLabToolPolicies('auto', ask)
    expect(auto).toContainEqual({ name: 'create_character', permission_policy: 'always_ask' })
    expect(auto).toContainEqual({ name: 'sandbox_bash', permission_policy: 'always_deny' })
    expect(auto.find((p) => p.name === 'get_character')).toBeUndefined()
    expect(pixelLabToolPolicies('auto', free).some((p) => p.permission_policy === 'always_ask')).toBe(false)
  })

  it('gives readable titles and rough costs', () => {
    expect(connectionToolTitle(`${P}create_character`, { description: 'brave knight\nwith armor' })).toBe('PixelLab · Create character “brave knight with armor”')
    expect(connectionToolTitle(`${P}get_balance`, {})).toBe('PixelLab · Check balance')
    expect(connectionToolTitle('Read', {})).toBeNull()
    expect(pixelLabActionLabel('create_topdown_tileset')).toBe('Create top-down tileset')
    expect(pixelLabActionLabel('create_image_pro_flash')).toBe('Create image (Pro Flash)')
    expect(estimatePixelLabCost('create_character', { mode: 'standard' })).toBe('about 1 generation')
    expect(estimatePixelLabCost('create_character', { size: 48 })).toBe('about 2 generations')
    expect(estimatePixelLabCost('create_character', { size: 120, mode: 'pro' })).toBe('about 25 generations')
    expect(estimatePixelLabCost('create_character_pro_flash', { width: 96, height: 96 })).toBe('about 7 generations')
    expect(estimatePixelLabCost('animate_character', {})).toBeNull()
  })

  it('asks tileset images for the bytes instead of a CDN redirect', () => {
    expect(withInline('https://api.pixellab.ai/mcp/tilesets/abc/image')).toBe('https://api.pixellab.ai/mcp/tilesets/abc/image?inline=true')
    expect(withInline('/mcp/tilesets/abc/image?layout=godot')).toBe('/mcp/tilesets/abc/image?layout=godot&inline=true')
    expect(withInline('/mcp/characters/abc/spritesheet')).toBe('/mcp/characters/abc/spritesheet')
  })
})
