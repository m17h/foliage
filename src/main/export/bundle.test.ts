/**
 * The export's code (bundle.ts): game.js without the 3D navigation library
 * (Recast with its WebAssembly, about 1 MB), which goes in a file of its own
 * loaded on first use; that file loads and finds paths on its own (as the
 * exported game's runtime does through import()).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { repoLayout } from '../game/engine-paths'
import { buildExportBundle, optionalExportFiles, type ExportBundle } from './bundle'

const repo = resolve(import.meta.dirname, '../../..')
const engine = repoLayout(repo)
const temps: string[] = []
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})

async function bundleOf(): Promise<ExportBundle> {
  const projectRoot = mkdtempSync(join(tmpdir(), 'foliage-export-bundle-'))
  temps.push(projectRoot)
  writeFileSync(join(projectRoot, 'foliage.project.json'), '{}')
  const result = await buildExportBundle({ projectRoot, projectName: 'Test', mainScene: 'scenes/main.scene.json', engine })
  expect(result.errors).toEqual([])
  return result
}

describe('the exported game code', () => {
  it('lists optional files by their actual paths, without all of the game assets', () => {
    const optional = ['controls.json', 'sliders.json', 'art/palette.json', 'models/hero.motion.json',
      'models/hero.animator.json', 'farm.tilemap/chunks.pack', 'hill.terrain/tiles.pack']
    const paths = ['game.ts', 'boards/hidden.motion.json', 'build/unused.animator.json', ...optional, 'models/hero.glb', 'scenes/main.scene.json', 'farm.tilemap/0-0.chunk']
    expect(optionalExportFiles(paths.map(path => ({ path })))).toEqual(optional)
    expect(optionalExportFiles([])).toEqual([])
  })

  let bundle: ExportBundle
  it('keeps 3D navigation out of game.js, in a file loaded on first use', async () => {
    bundle = await bundleOf()
    expect(bundle.ok).toBe(true)
    const nav = bundle.chunks.filter((c) => c.navigationOnly)
    expect(nav.length).toBeGreaterThan(0)
    const navBytes = nav.reduce((n, c) => n + c.text.length, 0)
    expect(navBytes).toBeGreaterThan(700_000)
    // game.js is the game without it, and points at its files by relative path (served next to it).
    expect(bundle.js).not.toMatch(/recast-navigation\.wasm/)
    expect(bundle.js).not.toMatch(/generateSoloNavMesh/)
    for (const chunk of bundle.chunks) expect(chunk.path).toMatch(/^engine\/[\w.-]+\.js$/)
    // The model simplifier (loaded on first use too) is not navigation: every game keeps it.
    expect(bundle.chunks.some((c) => !c.navigationOnly && /meshopt/.test(c.path))).toBe(true)
    const reached = new Set<string>()
    const visit = (text: string) => {
      for (const [, name] of text.matchAll(/["']\.\.?\/(?:engine\/)?([\w.-]+\.js)["']/g)) {
        const chunk = bundle.chunks.find((c) => c.path.endsWith(`/${name}`))
        if (chunk && !reached.has(chunk.path)) {
          reached.add(chunk.path)
          visit(chunk.text)
        }
      }
    }
    visit(bundle.js!)
    for (const chunk of nav) expect(reached.has(chunk.path)).toBe(true)
    // The code that edits the paused game (Play in the editor only) is in no file of the export.
    for (const text of [bundle.js!, ...bundle.chunks.map((c) => c.text)]) expect(text).not.toContain('foliage-edit-pick')
  }, 120_000)

  it('the navigation file loads by itself and routes around an obstacle', async () => {
    const out = mkdtempSync(join(tmpdir(), 'foliage-export-chunks-'))
    temps.push(out)
    for (const chunk of bundle.chunks) {
      mkdirSync(join(out, 'engine'), { recursive: true })
      writeFileSync(join(out, ...chunk.path.split('/')), chunk.text)
    }
    // The package entries keep their export names: Recast's core (init, NavMeshQuery) and its generators.
    let core: any = null
    let generators: any = null
    for (const chunk of bundle.chunks.filter((c) => c.navigationOnly)) {
      const mod = (await import(/* @vite-ignore */ pathToFileURL(join(out, ...chunk.path.split('/'))).href)) as Record<string, unknown>
      if (typeof mod.init === 'function' && typeof mod.NavMeshQuery === 'function') core = mod
      if (typeof mod.generateSoloNavMesh === 'function') generators = mod
    }
    expect(core).not.toBeNull()
    expect(generators).not.toBeNull()
    await core.init()
    // A 20 x 20 floor with a wall across the middle, open at one end.
    const positions: number[] = []
    const indices: number[] = []
    const box = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number) => {
      const base = positions.length / 3
      for (const [x, y, z] of [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]] as const) positions.push(x, y, z)
      for (const f of [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]) indices.push(...f.map((i) => base + i))
    }
    box(-10, -10, 10, 10, -0.5, 0)
    box(-10, -0.5, 6, 0.5, 0, 2)
    const result = generators.generateSoloNavMesh(positions, indices, { cs: 0.2, ch: 0.2, walkableRadius: 2 })
    expect(result.success).toBe(true)
    const query = new core.NavMeshQuery(result.navMesh)
    const path = query.computePath({ x: -5, y: 0, z: -5 }, { x: -5, y: 0, z: 5 })
    expect(path.success).toBe(true)
    // Around the wall's open end (x > 6), not through it.
    expect(Math.max(...path.path.map((p: { x: number }) => p.x))).toBeGreaterThan(6)
    query.destroy()
    result.navMesh.destroy()
  }, 60_000)
})
