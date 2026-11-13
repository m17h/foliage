import { describe, expect, it } from 'vitest'
import { parseScene } from '@shared/scene'
import { DEFAULT_CONTROLS, parseControls } from '@shared/controls'
import { PROJECT_TEMPLATES } from '@shared/project'
import { BOARD_GUIDE, ENGINE_GUIDE_FILE, GAME_CODE_GUIDE, SCENE_FORMAT_GUIDE } from '@shared/agent-guide'
import { parseSpriteSheet } from '@shared/sprite'
import { parseBoard } from '@shared/board'
import { buildTemplateFiles } from './templates'

describe('project templates', () => {
  it('starter-3d contains a valid scene and the behaviors it uses', () => {
    const files = buildTemplateFiles('Demo', 'starter-3d')
    const scene = parseScene(files.get('scenes/main.scene.json') as string)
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
    // The full reference lives in the engine's file; AGENTS.md (read on every agent turn through
    // CLAUDE.md) stays short and points to it without importing it.
    expect(files.get(ENGINE_GUIDE_FILE)).toContain(GAME_CODE_GUIDE)
    expect(files.get(ENGINE_GUIDE_FILE)).toContain(SCENE_FORMAT_GUIDE)
    expect(files.get(ENGINE_GUIDE_FILE)).toContain(BOARD_GUIDE)
    const agents = files.get('AGENTS.md') as string
    expect(agents).toContain(ENGINE_GUIDE_FILE)
    expect(agents).not.toContain(GAME_CODE_GUIDE)
    expect(agents).not.toMatch(/(^|\s)@\S/)
    expect(agents.length).toBeLessThan(1200)
    expect(files.get('CLAUDE.md')).toBe('@AGENTS.md\n')
  })

  it('starter-2d contains a 2D scene, its behaviors and every sprite sheet and image it uses', () => {
    const files = buildTemplateFiles('Demo', 'starter-2d')
    const scene = parseScene(files.get('scenes/main.scene.json') as string)
    expect(scene.ok).toBe(true)
    if (!scene.ok) return
    expect(scene.doc.mode).toBe('2d')
    const used = new Set(scene.doc.entities.flatMap((e) => Object.keys(e.components.behaviors ?? {})))
    for (const name of used) expect(files.get(`behaviors/${name}.ts`), name).toContain(`name: '${name}'`)
    for (const entity of scene.doc.entities) {
      const image = entity.components.sprite?.image
      if (!image) continue
      const sheet = parseSpriteSheet(files.get(image) as string)
      expect(sheet.ok, image).toBe(true)
      if (!sheet.ok) continue
      const folder = image.slice(0, image.lastIndexOf('/') + 1)
      for (const file of [sheet.sheet.image, sheet.sheet.normalMap].filter(Boolean)) {
        const bytes = files.get(folder + file)
        expect(bytes, folder + file).toBeInstanceOf(Uint8Array)
        // PNG signature.
        expect([...(bytes as Uint8Array).slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
      }
    }
    expect(files.has('assets/.gitkeep')).toBe(false)
  })

  it('empty has no behaviors', () => {
    const files = buildTemplateFiles('Demo', 'empty')
    expect([...files.keys()].some((k) => k.startsWith('behaviors/'))).toBe(false)
    expect(parseScene(files.get('scenes/main.scene.json') as string).ok).toBe(true)
  })

  it('every template has a plan board whose built cards link to things that exist', () => {
    for (const template of PROJECT_TEMPLATES) {
      const files = buildTemplateFiles('Demo', template)
      const board = parseBoard(files.get('boards/game-plan.board.json') as string)
      expect(board.ok && board.warnings, template).toEqual([])
      if (!board.ok) continue
      expect(board.doc.cards.some((c) => c.status === 'idea'), template).toBe(true)
      const scene = parseScene(files.get('scenes/main.scene.json') as string)
      for (const card of board.doc.cards) {
        for (const link of card.links ?? []) {
          const [kind, target] = link.split(':') as [string, string]
          if (kind === 'behavior') expect(files.has(`behaviors/${target}.ts`), `${template} ${link}`).toBe(true)
          if (kind === 'entity') expect(scene.ok && scene.doc.entities.some((e) => e.id === target), `${template} ${link}`).toBe(true)
        }
        if (card.status === 'built') expect(card.note, `${template} ${card.id}`).toBeTruthy()
      }
    }
  })

  it('every template writes the default controls to controls.json', () => {
    for (const template of PROJECT_TEMPLATES) {
      const parsed = parseControls((buildTemplateFiles('Demo', template).get('controls.json') as string | undefined) ?? '')
      expect(parsed, template).toEqual({ ok: true, doc: DEFAULT_CONTROLS })
    }
  })
})
