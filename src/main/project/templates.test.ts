import { describe, expect, it } from 'vitest'
import { parseScene } from '@shared/scene'
import { GAME_CODE_GUIDE } from '@shared/agent-guide'
import { buildTemplateFiles } from './templates'

describe('project templates', () => {
  it('starter-3d contains a valid scene and the behaviors it uses', () => {
    const files = buildTemplateFiles('Demo', 'starter-3d')
    const scene = parseScene(files.get('scenes/main.scene.json')!)
    expect(scene.ok).toBe(true)
    if (!scene.ok) return
    const used = new Set(scene.doc.entities.flatMap((e) => Object.keys(e.components.behaviors ?? {})))
    expect([...used].sort()).toEqual(['Collectible', 'FollowCamera', 'PlayerController', 'ScoreDisplay'])
    for (const name of used) {
      const source = files.get(`behaviors/${name}.ts`)
      expect(source, name).toContain(`name: '${name}'`)
      expect(source).toContain(`from 'engine'`)
    }
    for (const id of ['main-camera', 'sun', 'ground', 'cube']) expect(scene.doc.entities.some((e) => e.id === id)).toBe(true)
    expect(files.get('AGENTS.md')).toContain(GAME_CODE_GUIDE)
  })

  it('empty has no behaviors', () => {
    const files = buildTemplateFiles('Demo', 'empty')
    expect([...files.keys()].some((k) => k.startsWith('behaviors/'))).toBe(false)
    expect(parseScene(files.get('scenes/main.scene.json')!).ok).toBe(true)
  })
})
