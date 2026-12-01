import { describe, expect, it } from 'vitest'
import type { FileNode } from '@shared/project'
import {
  MAX_HIGHLIGHT_CHARS,
  MAX_QUOTED_LINES,
  askRequest,
  changedLines,
  clampLine,
  codeSource,
  codeViewEntry,
  findMatches,
  firstCodeFile,
  languageFor,
  lineQuery,
  linkLocations,
  nearestMatch,
  reloadResult,
  sameFile,
  segmentLine,
  splitLines,
  tokenizeLines,
} from './code-model'

const file = (path: string): FileNode => {
  const name = path.split('/').pop()!
  const dot = name.lastIndexOf('.')
  return { name, path, kind: 'file', ext: dot > 0 ? name.slice(dot + 1).toLowerCase() : '', size: 10 }
}

describe('which files the code view opens', () => {
  it('opens code and text files on double-click', () => {
    for (const path of ['behaviors/Player.ts', 'game.js', 'src/util.mjs', 'shaders/water.glsl', 'index.html', 'styles.css']) {
      expect(codeViewEntry(file(path)), path).toEqual({ open: true, label: 'View code' })
    }
    for (const path of ['data/items.json', 'notes.md', 'README.txt', 'config.yaml', 'AGENTS.md', 'tsconfig.json', '.gitignore']) {
      expect(codeViewEntry(file(path)), path).toEqual({ open: true, label: 'View as text' })
    }
  })
  it('leaves files the app has its own editor for to the menu', () => {
    for (const path of ['main.scene.json', 'assets/objects/crate.object.json', 'art/hero.sprite.json', 'art/tile.pixel.json', 'sfx/jump.sound.json']) {
      expect(codeViewEntry(file(path)), path).toEqual({ open: false, label: 'View as text' })
    }
  })
  it('does not offer folders, images, models or sounds', () => {
    expect(codeViewEntry({ name: 'behaviors', path: 'behaviors', kind: 'directory', ext: '' })).toBeNull()
    for (const path of ['art/hero.png', 'models/tree.glb', 'sfx/hit.wav', 'data.bin']) expect(codeViewEntry(file(path)), path).toBeNull()
  })
})

describe('language and colors', () => {
  it('picks a language from the extension', () => {
    expect(languageFor('behaviors/Player.ts')).toBe('typescript')
    expect(languageFor('a/b.tsx')).toBe('typescript')
    expect(languageFor('game.mjs')).toBe('javascript')
    expect(languageFor('data.json')).toBe('json')
    expect(languageFor('notes.md')).toBe('markdown')
    expect(languageFor('x.frag')).toBe('glsl')
    expect(languageFor('mystery.xyz')).toBe('plaintext')
  })
  it('keeps every character, line by line, in every language', () => {
    const samples: Record<string, string> = {
      'a.ts': "/* one\n two */\nexport default class Player {\n  speed = 4 // fast\n  update(dt: number) { this.x += `v${dt}` }\n}\r\n",
      'a.json': '{\n  "name": "Hero",\n  "hp": 3,\n  "tags": ["a", "b"]\n}',
      'a.md': '# Title\n\nSome *text* and `code`.\n\n```ts\nconst a = 1\n```\n',
      'a.css': 'body {\n  color: red;\n}\n',
      'a.txt': 'plain\n\ntext',
    }
    for (const [path, text] of Object.entries(samples)) {
      const lines = splitLines(text)
      const tokens = tokenizeLines(text, languageFor(path))
      expect(tokens.length, path).toBe(lines.length)
      tokens.forEach((line, i) => expect(line.map((t) => t.value).join(''), `${path}:${i + 1}`).toBe(lines[i]))
    }
  })
  it('colors code (keywords, strings, comments)', () => {
    const [line] = tokenizeLines("const name = 'Hero' // the player", 'typescript')
    const types = new Set(line!.map((t) => t.type))
    expect(types.has('keyword')).toBe(true)
    expect(types.has('string')).toBe(true)
    expect(types.has('comment')).toBe(true)
  })
  it('shows very large files without colors', () => {
    const text = 'const a = 1\n'.repeat(Math.ceil(MAX_HIGHLIGHT_CHARS / 12) + 10)
    const tokens = tokenizeLines(text, 'typescript')
    expect(tokens[0]).toEqual([{ type: 'plain', value: 'const a = 1' }])
    expect(tokens.at(-1)).toEqual([])
  })
})

describe('find in file', () => {
  const lines = ['const Player = 1', 'player.jump()', 'nothing here', 'PLAYER player']
  it('finds every place, any case, in reading order', () => {
    expect(findMatches(lines, 'player')).toEqual([
      { line: 0, start: 6, end: 12 },
      { line: 1, start: 0, end: 6 },
      { line: 3, start: 0, end: 6 },
      { line: 3, start: 7, end: 13 },
    ])
    expect(findMatches(lines, '')).toEqual([])
    expect(findMatches(lines, 'zebra')).toEqual([])
  })
  it('starts at the first hit at or below the line in view', () => {
    const matches = findMatches(lines, 'player')
    expect(nearestMatch(matches, 0)).toBe(0)
    expect(nearestMatch(matches, 2)).toBe(2)
    expect(nearestMatch(matches, 99)).toBe(0)
    expect(nearestMatch([], 0)).toBe(-1)
  })
  it('reads ":42" as go to line 42', () => {
    expect(lineQuery(':42')).toBe(42)
    expect(lineQuery(' :7 ')).toBe(7)
    expect(lineQuery('42')).toBeNull()
    expect(lineQuery(':x')).toBeNull()
  })
  it('splits colored tokens where hits start and end', () => {
    const tokens = [
      { type: 'keyword' as const, value: 'const' },
      { type: 'space' as const, value: ' ' },
      { type: 'identifier' as const, value: 'Player' },
    ]
    const segments = segmentLine(tokens, [[3, 8, 2]])
    expect(segments).toEqual([
      { type: 'keyword', text: 'con', mark: 0 },
      { type: 'keyword', text: 'st', mark: 2 },
      { type: 'space', text: ' ', mark: 2 },
      { type: 'identifier', text: 'Pl', mark: 2 },
      { type: 'identifier', text: 'ayer', mark: 0 },
    ])
    expect(segments.map((s) => s.text).join('')).toBe('const Player')
    expect(segmentLine(tokens, [])).toHaveLength(3)
  })
})

describe('following the file on disk', () => {
  it('finds the lines that changed', () => {
    expect(changedLines('a\nb\nc', 'a\nb\nc')).toBeNull()
    expect(changedLines('a\nb\nc', 'a\nB\nc')).toEqual({ start: 1, end: 2 })
    expect(changedLines('a\nb\nc', 'a\nb\nx\ny\nc')).toEqual({ start: 2, end: 4 })
    expect(changedLines('a\nb\nc', 'a\nb\nc\nd')).toEqual({ start: 3, end: 4 })
    expect(changedLines('', 'new\nfile')).toEqual({ start: 0, end: 2 })
  })
  it('marks where lines were removed', () => {
    expect(changedLines('a\nb\nc\nd', 'a\nd')).toEqual({ start: 1, end: 2 })
    expect(changedLines('a\nb\nc', 'a\nb')).toEqual({ start: 1, end: 2 })
  })
  it('decides what a change on disk does to the view', () => {
    expect(reloadResult('a\nb', null)).toEqual({ kind: 'missing' })
    expect(reloadResult('a\nb', 'a\nb')).toEqual({ kind: 'same' })
    expect(reloadResult('a\nb', 'a\nB')).toEqual({ kind: 'changed', text: 'a\nB', lines: { start: 1, end: 2 } })
    expect(reloadResult(null, 'new')).toEqual({ kind: 'changed', text: 'new', lines: null })
    expect(reloadResult('a', 'x'.repeat(3 * 1024 * 1024))).toMatchObject({ kind: 'too-large' })
  })
  it('matches file events to the file shown', () => {
    expect(sameFile('behaviors/Player.ts', 'behaviors\\Player.ts')).toBe(true)
    expect(sameFile('./behaviors/Player.ts', 'behaviors/Player.ts')).toBe(true)
    expect(sameFile('behaviors/Player.ts', 'behaviors/Enemy.ts')).toBe(false)
  })
})

describe('jumping to a line', () => {
  it('keeps the line inside the file', () => {
    expect(clampLine(12, 40)).toBe(12)
    expect(clampLine(99, 40)).toBe(40)
    expect(clampLine(0, 40)).toBe(1)
    expect(clampLine(3.7, 40)).toBe(3)
    expect(clampLine(undefined, 40)).toBeNull()
    expect(clampLine(5, 0)).toBe(1)
  })
})

describe('errors link to code', () => {
  const exists = (path: string) => ['behaviors/Player.ts', 'game.ts'].includes(path)
  it('links project places in stack traces and leaves engine ones plain', () => {
    const text = 'TypeError: x is undefined\n    at update (behaviors/Player.ts:12:5)\n    at tick (engine/runtime/game.ts:300:1)\n    at game.ts:4'
    const parts = linkLocations(text, exists)
    const links = parts.filter((p) => p.link).map((p) => p.link)
    expect(links).toEqual([
      { file: 'behaviors/Player.ts', line: 12 },
      { file: 'game.ts', line: 4 },
    ])
    expect(parts.map((p) => p.text).join('')).toBe(text)
  })
  it('leaves text without places alone', () => {
    expect(linkLocations('nothing to see', exists)).toEqual([{ text: 'nothing to see' }])
  })
})

describe('Ask AI about this', () => {
  it('names the file and quotes the selected lines', () => {
    const request = askRequest({ label: 'behaviors/Player.ts', from: 3, to: 4, code: '  jump() {\n    this.vy = 5\n  }', language: 'typescript' })
    expect(request).toContain('About behaviors/Player.ts, lines 3–4:')
    expect(request).toContain('```typescript\n  jump() {')
    expect(request.endsWith('My question: ')).toBe(true)
  })
  it('asks about one line or the whole file', () => {
    expect(askRequest({ label: 'game.ts', from: 7, to: 7, code: 'x()' })).toContain('line 7:')
    expect(askRequest({ label: 'game.ts' })).toBe('About game.ts (the whole file):\n\nMy question: ')
  })
  it('refers to long selections by line numbers only', () => {
    const code = Array.from({ length: MAX_QUOTED_LINES + 1 }, (_, i) => `line${i}`).join('\n')
    const request = askRequest({ label: 'game.ts', from: 1, to: MAX_QUOTED_LINES + 1, code })
    expect(request).not.toContain('```')
    expect(request).toContain(`lines 1–${MAX_QUOTED_LINES + 1}`)
  })
})

describe('behavior cards: where the code is', () => {
  const has = (name: string) => name === 'Patroller'
  it('finds project files and built-in engine code', () => {
    expect(codeSource('behaviors/Player.ts', 'Player', has)).toEqual({ path: 'behaviors/Player.ts' })
    expect(codeSource('engine:Patroller.ts', 'Patroller', has)).toEqual({ engine: 'Patroller' })
  })
  it('offers nothing when there is no code to show', () => {
    expect(codeSource(undefined, 'Player', has)).toBeNull()
    expect(codeSource('', 'Player', has)).toBeNull()
    expect(codeSource('engine:GameRules.ts', 'GameRules', has)).toBeNull()
    expect(codeSource('../outside.ts', 'X', has)).toBeNull()
    expect(codeSource('/abs/path.ts', 'X', has)).toBeNull()
  })
})

describe('Find: which code to show', () => {
  const files = ['game.ts', 'behaviors/Zed.ts', 'behaviors/Alpha.ts', 'main.scene.json']
  it("prefers the selected object's own behavior, then engine code, then the game's files", () => {
    expect(firstCodeFile([null, { path: 'behaviors/Zed.ts' }], files)).toEqual({ path: 'behaviors/Zed.ts' })
    expect(firstCodeFile([{ engine: 'Patroller' }, { path: 'behaviors/Gone.ts' }], files)).toEqual({ engine: 'Patroller' })
    expect(firstCodeFile([], files)).toEqual({ path: 'game.ts' })
    expect(firstCodeFile([], ['behaviors/Zed.ts', 'behaviors/Alpha.ts'])).toEqual({ path: 'behaviors/Alpha.ts' })
    expect(firstCodeFile([], ['main.scene.json'])).toBeNull()
  })
})
