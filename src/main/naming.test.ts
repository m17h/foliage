/**
 * The product is called Foliage. This test fails when its old name ("Agentic
 * Game Engine": `agentic.*` ids, `.agentic/`, `Agentic Projects`, and the
 * `age` / `AGE_` / `__age` identifiers derived from it) appears anywhere in
 * the repository's sources, scripts and docs, or in any file a new project
 * gets, except in the places listed in ALLOWED (the readers and migrations
 * that must keep it, with the reason for each).
 *
 * Kept on purpose everywhere: the `age-game://` scheme and its message
 * channel. The scheme is the origin of the game page, so anything a game
 * saves while it plays in the editor (localStorage, IndexedDB) is stored
 * under it; renaming it would drop those saves. It is never shown to users
 * (console stacks are mapped back to project files).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEMO_IDS } from '@shared/demos'
import { PROJECT_TEMPLATES } from '@shared/project'
import { GltfMotionSource } from '@shared/motion'
import { FORMAT_PREFIX, formatField, isFormat, LEGACY, legacyFormat } from '@shared/naming'
import { buildDemoFiles, buildTemplateFiles } from './project/templates'

const ROOT = resolve(__dirname, '../..')

/** What the old name looks like in text. */
const OLD_NAME: { what: string; pattern: RegExp }[] = [
  { what: 'the old product name or an agentic.* id', pattern: /agentic/i },
  { what: 'an AGE_* environment variable', pattern: /(^|[^A-Za-z])AGE_[A-Z]/ },
  { what: 'a __age* development hook', pattern: /__age/ },
  { what: 'an age.* / age: / age- / age_ identifier', pattern: /(^|[^A-Za-z0-9_$-])age([.:_-]|['"`])/ },
  { what: 'the old pack id key', pattern: /(^|[^A-Za-z])agePack/ },
]
/** Kept everywhere (see the top of this file). */
const KEPT = /age-game/g

/** Where the old name must stay, and why. `line` limits it to matching lines; without it the whole file may. */
const ALLOWED: { file: RegExp; line?: RegExp; why: string }[] = [
  { file: /^src\/(shared\/naming|main\/naming\.test)\.ts$/, why: 'the old names, defined once for readers and migrations; this test' },
  { file: /^src\/main\/project\/migrate(\.test)?\.ts$/, why: 'migrates projects: agentic.project.json and .agentic/' },
  { file: /^src\/main\/user-data-migration(\.test)?\.ts$/, why: 'copies <appData>/Agentic Game Engine to <appData>/Foliage' },
  { file: /^src\/renderer\/src\/lib\/storage-migration(\.test)?\.ts$/, why: 'copies localStorage keys age.* to foliage.*' },
  { file: /^README\.md$/, line: /"Agentic Game Engine" until|`agentic\.project\.json` and `\.agentic\/`|\(`agentic\.scene`|`Documents\/Agentic Projects`|`<appData>\/Agentic Game Engine`|keys \(`age\.\*`|still answers to `age`/, why: 'README: the section about the old name' },
  { file: /^src\/renderer\/src\/panels\/agent\/dev\/shots\.sh$/, line: /AI Projects\/Agentic Game Engine/, why: "this repository's folder path" },
  { file: /^scripts\/(runtime-harness|shot)\.mjs$/, line: /agentic\.project\.json/, why: 'dev scripts open projects not yet migrated' },
  { file: /^src\/main\/blender\/(python\/(bootstrap|foliage)\.py|README\.md)$/, line: /`age`|"age": foliage/, why: 'scripts saved in projects call the Blender helper age' },
  { file: /^scripts\/research\/headless-blender\/run_pipeline\.py$/, line: /age\.project\.json/, why: 'the research harness copies the Blender runner's list of protected files, old names included' },
  { file: /^src\/main\/blender\/(outputs|run\.test)\.ts$/, line: /\.agentic\/blender\.json/, why: 'Blender run records of projects not yet migrated' },
  { file: /^src\/shared\/material\.test\.ts$/, line: /'agentic\.material'/, why: 'tests that a format id from before the rename is read (formatField)' },
  { file: /^src\/main\/motion\/packs(\.test)?\.ts$/, line: /agePack/, why: 'animation libraries copied into projects before the rename' },
  { file: /^scripts\/clean\.mjs$/, line: /age-\*|TEMP_NAMES = /, why: 'npm run clean removes temp folders that tests and tools left before the rename' },
]

const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'dist', 'release', '.shots', '.vite', 'coverage'])
const TEXT = /\.(ts|tsx|js|mjs|cjs|json|md|py|sh|html|css|txt|yml|yaml)$/i

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name), out)
    } else if (TEXT.test(entry.name)) out.push(join(dir, entry.name))
  }
  return out
}

function findings(file: string, text: string): string[] {
  const allowed = ALLOWED.filter((a) => a.file.test(file))
  const found: string[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(KEPT, '')
    for (const { what, pattern } of OLD_NAME) {
      if (!pattern.test(line)) continue
      if (allowed.some((a) => !a.line || a.line.test(raw))) continue
      found.push(`${file}:${i + 1}: ${what}: ${raw.trim().slice(0, 160)}`)
    }
  })
  return found
}

describe('the old product name', () => {
  it('appears in the repository only where it must (readers, migrations, docs about them)', () => {
    const files = [
      ...walk(join(ROOT, 'src')),
      ...walk(join(ROOT, 'scripts')),
      ...walk(join(ROOT, 'resources')),
      ...['README.md', 'package.json', 'electron.vite.config.ts', 'vitest.config.ts', 'tsconfig.json', 'tsconfig.node.json', 'tsconfig.web.json', 'tsconfig.base.json']
        .map((f) => join(ROOT, f))
        .filter((f) => { try { return statSync(f).isFile() } catch { return false } }),
    ]
    expect(files.length).toBeGreaterThan(300)
    const found = files.flatMap((path) => findings(relative(ROOT, path).replaceAll('\\', '/'), readFileSync(path, 'utf8')))
    expect(found, 'Use "Foliage" (or add the place to ALLOWED in src/shared/naming.test.ts with a reason)').toEqual([])
  })

  it('is not in any file a new project gets, from either template or any demo', () => {
    const projects = [
      ...PROJECT_TEMPLATES.map((t) => ({ label: `template ${t}`, files: buildTemplateFiles('My Game', t) })),
      ...DEMO_IDS.map((d) => ({ label: `demo ${d}`, files: buildDemoFiles('My Copy', d) })),
    ]
    const found: string[] = []
    for (const { label, files } of projects) {
      expect([...files.keys()]).toContain('foliage.project.json')
      expect([...files.keys()]).toContain('.foliage/ENGINE_GUIDE.md')
      for (const [path, content] of files) {
        if (/agentic|\bage\b/i.test(path)) found.push(`${label}: file name ${path}`)
        if (typeof content !== 'string') continue
        // Everything with a format id uses the new one.
        const format = /"format":\s*"([^"]+)"/.exec(content)?.[1]
        if (format && !format.startsWith(FORMAT_PREFIX)) found.push(`${label}: ${path} has format ${format}`)
        // The game page origin may be named in game code or the guide; nothing else.
        found.push(...findings(`${label}: ${path}`, content))
      }
    }
    expect(found).toEqual([])
  })

  it('is not in the animation packs that come with the app', () => {
    const packs = join(ROOT, 'resources', 'motion-packs')
    const ids = readdirSync(packs, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
    expect(ids.sort()).toEqual(['quaternius-ual1', 'quaternius-ual2'])
    for (const id of ids) {
      const manifest = JSON.parse(readFileSync(join(packs, id, 'motion-pack.json'), 'utf8'))
      expect(manifest).toMatchObject({ id, author: 'Quaternius', authorUrl: 'https://quaternius.com', license: expect.stringMatching(/^CC0/) })
      expect(readFileSync(join(packs, id, 'LICENSE.txt'), 'utf8')).toMatch(/CC0 1\.0 Universal/)
      for (const file of manifest.files as string[]) {
        const glb = GltfMotionSource.fromBytes(new Uint8Array(readFileSync(join(packs, id, file))))
        expect(glb.json.asset?.extras, `${id}/${file}`).toEqual({ foliagePack: id })
        expect(glb.json.asset?.generator).toBe('Foliage motion library')
      }
    }
  })
})

describe('format ids', () => {
  it('reads the id from before the rename as the current one, so the next save writes the new id', () => {
    const field = formatField('foliage.scene')
    expect(legacyFormat('foliage.scene')).toBe(`${LEGACY.formatPrefix}scene`)
    expect(field.parse('foliage.scene')).toBe('foliage.scene')
    expect(field.parse(legacyFormat('foliage.scene'))).toBe('foliage.scene')
    expect(field.parse(undefined)).toBe('foliage.scene')
    expect(field.safeParse(legacyFormat('foliage.sprite')).success).toBe(false)
    expect(isFormat(legacyFormat('foliage.board'), 'foliage.board')).toBe(true)
    expect(isFormat('foliage.board', 'foliage.board')).toBe(true)
    expect(isFormat('foliage.scene', 'foliage.board')).toBe(false)
  })
})
