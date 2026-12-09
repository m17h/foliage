/**
 * Examples Claude reads (guides, reference topics, the engine API comments) call
 * `game.tween(target, to, options)` the way it works: the third argument is an options
 * object (`{ seconds: 0.8 }`), never a bare number of seconds (which throws).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path)
    return /\.(ts|md)$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : []
  })

describe('game.tween examples in guides', () => {
  it('never pass a bare number as the options', () => {
    const sources = [...files(join(root, 'src', 'shared')), ...files(join(root, 'src', 'main', 'agent')), join(root, 'src', 'runtime', 'api.ts')]
    const wrong: string[] = []
    // game.tween(target, { ... }, 0.8) or game.tween(target, 1, 0.8)
    const bare = /game\.tween\([^`\n]*?,\s*(?:\{[^{}]*\}|[\w.'"+=-]+)\s*,\s*\d*\.?\d+\s*\)/g
    for (const file of sources) {
      for (const match of readFileSync(file, 'utf8').matchAll(bare)) wrong.push(`${file}: ${match[0]}`)
    }
    expect(wrong).toEqual([])
  })
})
