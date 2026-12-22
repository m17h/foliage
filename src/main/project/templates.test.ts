import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENGINE_BEHAVIORS } from '../../shared/animator/rpc'
import { GUIDE_FILE, parseGuide, serializeGuide } from '@shared/art-guide'
import { parseScene } from '@shared/scene'
import { DEFAULT_CONTROLS, parseControls } from '@shared/controls'
import { DEMO_IDS } from '@shared/demos'
import { PROJECT_TEMPLATES } from '@shared/project'
import { BOARD_GUIDE, ENGINE_GUIDE_FILE, GAME_CODE_GUIDE, SCENE_FORMAT_GUIDE } from '@shared/agent-guide'
import { parseSpriteSheet } from '@shared/sprite'
import { parseBoard } from '@shared/board'
import { parseUiDoc, serializeUiDoc } from '@shared/ui-doc/format'
import { buildDemoFiles, buildTemplateFiles, type ProjectFiles } from './templates'

const ALL: [string, () => ProjectFiles][] = [
  ...PROJECT_TEMPLATES.map((t): [string, () => ProjectFiles] => [`template ${t}`, () => buildTemplateFiles('Demo', t)]),
  ...DEMO_IDS.map((d): [string, () => ProjectFiles] => [`demo ${d}`, () => buildDemoFiles('Demo', d)]),
]

describe('bare templates', () => {
  it.each(PROJECT_TEMPLATES)('%s: one main scene with only a camera and a light, nothing else', (template) => {
    const files = buildTemplateFiles('My Game', template)
    const scene = parseScene(files.get('scenes/main.scene.json') as string)
    expect(scene.ok).toBe(true)
    if (!scene.ok) return
    expect(scene.doc.mode).toBe(template)
    expect(scene.doc.entities.map((e) => Object.keys(e.components).sort())).toEqual([['camera'], ['light']])
    const camera = scene.doc.entities[0]!.components.camera!
    expect(camera.projection).toBe(template === '3d' ? 'perspective' : 'orthographic')
    expect(scene.doc.entities[1]!.components.light!.kind).toBe('directional')
    expect(JSON.parse(files.get('foliage.project.json') as string)).toMatchObject({ format: 'foliage.project', name: 'My Game', mainScene: 'scenes/main.scene.json' })
  })

  it.each(PROJECT_TEMPLATES)('%s: no behaviors, images or plan boards; empty behaviors/ and assets/ folders', (template) => {
    const files = buildTemplateFiles('Demo', template)
    expect([...files.keys()].sort()).toEqual([
      '.foliage/ENGINE_GUIDE.md',
      '.gitignore',
      'AGENTS.md',
      'CLAUDE.md',
      // The game palette (shared/kit2d/palette.ts): new projects draw the built-in 2D art with the painted ground.
      'art/palette.json',
      'assets/.gitkeep',
      'behaviors/.gitkeep',
      'controls.json',
      'foliage.project.json',
      'scenes/main.scene.json',
      'tsconfig.json',
    ])
    for (const content of files.values()) expect(typeof content).toBe('string')
  })

  it('2D: a pixel-perfect camera at 16 pixels per unit (320 x 180 art pixels) and light under which lit sprites keep their colors', () => {
    const scene = parseScene(buildTemplateFiles('Demo', '2d').get('scenes/main.scene.json') as string)
    if (!scene.ok) throw new Error(scene.error)
    const [camera, light] = scene.doc.entities
    expect(camera!.components.camera).toMatchObject({ pixelPerfect: true, pixelsPerUnit: 16, orthoSize: 5.625 })
    expect(camera!.transform.rotation).toEqual([0, 0, 0])
    expect(camera!.transform.position[2]).toBeGreaterThan(0)
    // A lit sprite facing the camera (+Z) gets ambient + directional * cos(angle); three divides by pi.
    const [rx, ry] = light!.transform.rotation.map((deg) => (deg * Math.PI) / 180) as [number, number]
    const facing = Math.cos(rx) * Math.cos(ry)
    const total = scene.doc.environment.ambientIntensity + light!.components.light!.intensity * facing
    expect(total / Math.PI).toBeGreaterThan(0.9)
    expect(total / Math.PI).toBeLessThan(1.05)
    expect(scene.doc.environment.ambientColor).toBe('#ffffff')
    expect(light!.components.light!.color).toBe('#ffffff')
  })
})

describe('demos', () => {
  it.each(DEMO_IDS)('%s contains a valid scene and the behaviors it uses', (demo) => {
    const files = buildDemoFiles('Demo', demo)
    const scene = parseScene(files.get('scenes/main.scene.json') as string)
    if (!scene.ok) throw new Error(scene.error)
    const used = new Set(scene.doc.entities.flatMap((e) => Object.keys(e.components.behaviors ?? {})))
    // Its own behaviors ship with it; the engine's (GameRules, PlatformerCharacter) come with the engine.
    const own = [...used].filter((name) => !existsSync(join(import.meta.dirname, '../../runtime/builtin', `${name}.ts`)))
    expect(own.length).toBeGreaterThan(0)
    for (const name of own) {
      const source = files.get(`behaviors/${name}.ts`)
      expect(source, name).toContain(`name: '${name}'`)
      expect(source, name).toContain(`from 'engine'`)
    }
    expect(files.has('assets/.gitkeep')).toBe(false)
  })

  it('ships an editable art guide with the demo that has one, and forces no style on a guide without', () => {
    const islands = parseGuide(buildDemoFiles('Mail', 'kitepost').get(GUIDE_FILE) as string)
    expect(islands.style).toBe('bright-platformer')
    expect(islands.environment).toContain('jump')
    expect(parseGuide(serializeGuide({ architecture: 'Cream plaster' }))).toEqual({ architecture: 'Cream plaster' })
    expect(buildTemplateFiles('Blank', '2d').has(GUIDE_FILE)).toBe(false)
  })

  it.each(DEMO_IDS)('%s ships every picture, sprite sheet and model its scene shows', (demo) => {
    const files = buildDemoFiles('Demo', demo)
    const scene = parseScene(files.get('scenes/main.scene.json') as string)
    if (!scene.ok) throw new Error(scene.error)
    // Every project file the scene names, wherever it names it.
    const named = new Set(JSON.stringify(scene.doc).match(/(?<=")(?:assets|art|effects|sounds|ui|tilemaps|animators)\/[^"#?]+\.\w+(?=["#?])/g))
    for (const path of named) expect(files.has(path), path).toBe(true)
    for (const entity of scene.doc.entities) {
      const image = entity.components.sprite?.image
      if (!image || !image.endsWith('.json')) continue
      const sheet = parseSpriteSheet(files.get(image) as string)
      expect(sheet.ok, image).toBe(true)
      if (!sheet.ok) continue
      const folder = image.slice(0, image.lastIndexOf('/') + 1)
      for (const file of [sheet.sheet.image, sheet.sheet.normalMap].filter(Boolean)) {
        const bytes = files.get(folder + file)
        expect(bytes, folder + file).toBeInstanceOf(Uint8Array)
      }
    }
  })

  it.each(DEMO_IDS)('%s: ships the UI documents its Screen behaviors show (its HUD), valid and in the canonical format', (demo) => {
    const files = buildDemoFiles('Demo', demo)
    const scene = parseScene(files.get('scenes/main.scene.json') as string)
    if (!scene.ok) throw new Error(scene.error)
    const shown = scene.doc.entities.flatMap((e) => {
      const screen = e.components.behaviors?.UiScreen as { file?: string } | undefined
      return screen?.file ? [screen.file] : []
    })
    expect(shown).toContain('ui/hud.ui.json')
    for (const path of shown) {
      const text = files.get(path)
      expect(typeof text, path).toBe('string')
      const doc = parseUiDoc(text as string)
      expect(doc.ok && doc.warnings, path).toEqual([])
      expect(text).toBe(doc.ok ? serializeUiDoc(doc.doc) : '')
    }
    // No code draws the HUD: the demos' behaviors count, the documents show. (The storm's Wish pins words over things in the world.)
    for (const [path, content] of files) if (path.startsWith('behaviors/') && path !== 'behaviors/Wish.ts') expect(content, path).not.toContain('addUI')
  })

  it.each(DEMO_IDS)('%s: copies only the game, not its card preview, under the chosen name', (demo) => {
    const files = buildDemoFiles('My Copy', demo)
    expect([...files.keys()].some((path) => /preview/i.test(path))).toBe(false)
    expect(JSON.parse(files.get('foliage.project.json') as string).name).toBe('My Copy')
    expect(files.get('AGENTS.md')).toContain('# My Copy')
  })

  it.each(DEMO_IDS)('%s: has a plan board whose built cards link to things that exist', (demo) => {
    const files = buildDemoFiles('Demo', demo)
    const board = parseBoard(files.get('boards/game-plan.board.json') as string)
    expect(board.ok && board.warnings).toEqual([])
    if (!board.ok) return
    expect(board.doc.cards.some((c) => c.status === 'idea')).toBe(true)
    const scene = parseScene(files.get('scenes/main.scene.json') as string)
    for (const card of board.doc.cards) {
      for (const link of card.links ?? []) {
        const [kind, target] = link.split(':') as [string, string]
        if (kind === 'behavior') expect(files.has(`behaviors/${target}.ts`) || (ENGINE_BEHAVIORS as readonly string[]).includes(target), link).toBe(true)
        if (kind === 'entity') expect(scene.ok && scene.doc.entities.some((e) => e.id === target), link).toBe(true)
      }
      if (card.status === 'built') expect(card.note, card.id).toBeTruthy()
    }
  })
})

describe('every project', () => {
  it.each(ALL)('%s has its controls in controls.json: the defaults, or a demo\'s own', (name, build) => {
    const controls = parseControls((build().get('controls.json') as string | undefined) ?? '')
    expect(controls.ok, name).toBe(true)
    if (name.startsWith('template')) expect(controls).toEqual({ ok: true, doc: DEFAULT_CONTROLS })
  })

  it.each(ALL)('%s carries the agent instructions: a short AGENTS.md and the full reference', (_, build) => {
    const files = build()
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
})
