import { describe, expect, it } from 'vitest'
import { HERO_MOTION_PACKS } from '@shared/hero3d'
import { classifyPath, collectArtRefs, findPackRefs, missingArtNote, isCorpusFile, isServablePath, needsModelDecoders, planExport, skippedNote } from './plan'

const files = (...paths: string[]) => paths.map((path) => ({ path, size: 10 }))

describe('which project files an export carries', () => {
  it('checks scene and relative sprite paths against the case-sensitive web build', () => {
    const refs = new Map<string, string>()
    collectArtRefs(refs, 'main.scene.json', JSON.stringify({ entities: [
      { components: { tilemap: { file: 'world.tilemap.json' }, sprite: { image: 'builtin:kit/grass' } } },
      { components: { sprite: { image: 'art/hero.sprite.json' }, model: { path: 'mount.glb' } } },
    ] }))
    collectArtRefs(refs, 'art/hero.sprite.json', JSON.stringify({ format: 'foliage.sprite', image: 'hero.png', normalMap: '../normal.png' }))
    const present = files('main.scene.json', 'world.tilemap.json', 'art/hero.sprite.json', 'mount.glb', 'normal.png', 'art/Hero.png')
    expect(missingArtNote(refs, present)).toContain('“art/hero.png” in art/hero.sprite.json')
    expect(missingArtNote(refs, [...present, ...files('art/hero.png')])).toBeNull()
    expect(missingArtNote(refs, files('main.scene.json', 'art/hero.sprite.json'))).toContain('4 referenced art files')
    expect(missingArtNote(refs, [])).toBeNull()
  })

  it('keeps art direction private even when named by a project file', () => {
    const path = 'art/game.artdirection.json'
    expect(planExport(files(path, 'art/palette.json'), path).included).toEqual(files('art/palette.json'))
    expect(isCorpusFile(path)).toBe(false)
  })

  it('keeps Play checks and their example references out of the game', () => {
    const file = 'tests/walk.playcheck.json'
    expect(classifyPath(file)).toBe('editor')
    expect(isCorpusFile(file)).toBe(false)
  })

  it('carries scenes, assets, controls and sliders, and leaves out editor files, boards and code', () => {
    const plan = planExport(
      files(
        'foliage.project.json', 'AGENTS.md', 'CLAUDE.md', 'controls.json', 'sliders.json', 'game.ts',
        'scenes/main.scene.json', 'scenes/level-2.scene.json', 'behaviors/Player.ts', 'behaviors/util.js',
        'boards/game-plan.board.json', 'assets/plan.board.json', 'assets/sprites/hero.png', 'assets/sprites/hero.sprite.json',
        'assets/characters/hero.rig.json', 'assets/sounds/jump.ogg', 'assets/models/ship.glb', 'assets/data/levels.json',
        '.foliage/ENGINE_GUIDE.md', '.git/config', 'node_modules/lodash/index.js', 'assets/node_modules/x.png',
        'assets/Thumbs.db', 'package.json', 'tsconfig.json', 'notes/ideas.md',
      ),
      '',
    )
    expect(plan.included.map((f) => f.path)).toEqual([
      'assets/characters/hero.rig.json', 'assets/data/levels.json', 'assets/models/ship.glb', 'assets/sounds/jump.ogg',
      'assets/sprites/hero.png', 'assets/sprites/hero.sprite.json', 'controls.json', 'scenes/level-2.scene.json',
      'scenes/main.scene.json', 'sliders.json',
    ])
    const reasons = Object.fromEntries(plan.skipped.map((s) => [s.path, s.reason]))
    expect(reasons['boards/game-plan.board.json']).toBe('editor')
    expect(reasons['assets/plan.board.json']).toBe('editor')
    expect(reasons['.foliage/ENGINE_GUIDE.md']).toBe('editor')
    expect(reasons['node_modules/lodash/index.js']).toBe('editor')
    expect(reasons['foliage.project.json']).toBe('editor')
    expect(reasons['behaviors/Player.ts']).toBe('code')
    expect(reasons['game.ts']).toBe('code')
    expect(reasons['notes/ideas.md']).toBe('work-file')
  })

  it('carries editor work files only when the game names them', () => {
    const list = files('assets/hero.pixel.json', 'assets/tree.pixel.json', 'assets/hero.png', 'art/source.psd', 'build/old.png', 'credits.md')
    const corpus = '{"sprite":"assets/hero.pixel.json"} fetch(game.url("credits.md"))'
    expect(planExport(list, corpus).included.map((f) => f.path)).toEqual(['assets/hero.pixel.json', 'assets/hero.png', 'credits.md'])
  })

  it('a name only the root may not have is fine deeper down', () => {
    expect(classifyPath('package.json')).toBe('editor')
    expect(classifyPath('assets/data/package.json')).toBe('game')
    expect(classifyPath('boards')).toBe('game')
    // UI documents (menus, HUD panels) are read by the game.
    expect(classifyPath('ui/hud.ui.json')).toBe('game')
    expect(classifyPath('assets/boards/sign.png')).toBe('game')
  })

  it('never carries the export folder itself', () => {
    const plan = planExport(files('exports/My Game/README.txt', 'scenes/main.scene.json'), '', { outputFolder: 'exports/My Game' })
    expect(plan.included.map((f) => f.path)).toEqual(['scenes/main.scene.json'])
    expect(plan.skipped).toEqual([{ path: 'exports/My Game/README.txt', reason: 'output' }])
  })
})

describe('path safety', () => {
  it('only carries names the game page can ask for', () => {
    for (const ok of ['scenes/main.scene.json', 'assets/Hero Walk 01.png', 'assets/ümlaut/ß.png']) expect(isServablePath(ok)).toBe(true)
    for (const bad of ['', '/abs.png', 'a//b.png', '../outside.png', 'assets/../x.png', 'assets/x.png.', 'assets/x ', 'C:/x.png', 'assets\\x.png', 'a/b:c.png', 'a/*.png', 'a/"q".png', 'a/.hidden.png', 'a/\u0001.png']) {
      expect(isServablePath(bad)).toBe(false)
    }
    const plan = planExport(files('assets/odd name.', 'assets/fine.png'), '')
    expect(plan.included.map((f) => f.path)).toEqual(['assets/fine.png'])
    expect(skippedNote(plan.skipped)).toContain('"assets/odd name."')
    expect(skippedNote(planExport(files('assets/fine.png'), '').skipped)).toBeNull()
  })

  it('reads JSON and code for names, not images', () => {
    expect(isCorpusFile('scenes/main.scene.json')).toBe(true)
    expect(isCorpusFile('behaviors/Player.ts')).toBe(true)
    expect(isCorpusFile('assets/hero.png')).toBe(false)
  })
})

describe('motion packs and decoders', () => {
  it('finds pack references in scenes and code, without clip names', () => {
    const text = '{"clips":"pack:quaternius-ual1/UAL1_Standard.glb#Walk_Loop"} "pack:extra-moves/run.glb" pack:Bad/x.glb pack:x/../../etc'
    expect(findPackRefs(text)).toEqual([
      { id: 'extra-moves', file: 'run.glb' },
      { id: 'quaternius-ual1', file: 'UAL1_Standard.glb' },
    ])
  })

  it('brings the built-in hero its animation packs', () => {
    const refs = findPackRefs('{"model":{"path":"builtin:hero?skin=%23ffffff"}}')
    expect(refs.map((r) => `pack:${r.id}/${r.file}`).sort()).toEqual([...HERO_MOTION_PACKS].sort())
  })

  it('needs decoders only for models and compressed textures', () => {
    expect(needsModelDecoders(['assets/a.png', 'scenes/main.scene.json'], [])).toBe(false)
    expect(needsModelDecoders(['assets/ship.GLB'], [])).toBe(true)
    expect(needsModelDecoders([], [{ id: 'p', file: 'a.glb' }])).toBe(true)
  })
})
