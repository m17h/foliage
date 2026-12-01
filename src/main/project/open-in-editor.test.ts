import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { PROJECT_MANIFEST_FILE } from '@shared/project'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() }, dialog: {}, shell: {} }))
vi.mock('../context', () => ({ emit: vi.fn(), getMainWindow: () => null }))
import { setCurrentProject } from './state'
import { resolveInProject } from './service'
import { cleanLine, defaultAppIsSafe, editorUrl, openInEditor, type OpenInEditorDeps } from './open-in-editor'

let workspace: string
let root: string

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'foliage-open-editor-'))
  root = join(workspace, 'My Game')
  await mkdir(join(root, 'behaviors'), { recursive: true })
  await writeFile(join(root, PROJECT_MANIFEST_FILE), JSON.stringify({ name: 'Test' }))
  await writeFile(join(root, 'behaviors', 'Player.ts'), 'export default 1\n')
  await writeFile(join(root, 'notes.md'), '# Notes\n')
  await writeFile(join(workspace, 'secret.txt'), 'outside\n')
  setCurrentProject({ path: root, name: 'Test', manifest: { format: 'foliage.project', version: 1, name: 'Test', mainScene: 'main.scene.json' } })
})
afterEach(async () => {
  setCurrentProject(null)
  const absolute = resolve(workspace)
  if (!absolute.startsWith(resolve(tmpdir()) + sep) || !absolute.split(sep).at(-1)?.startsWith('foliage-open-editor-')) throw new Error('Unsafe test cleanup path')
  await rm(absolute, { recursive: true, force: true })
})

/** Real path checks (the project's own), recorded system calls. */
function deps(options: { platform?: NodeJS.Platform; editors?: string[]; openPathError?: string } = {}) {
  const calls: string[] = []
  const d: OpenInEditorDeps = {
    platform: options.platform ?? 'win32',
    resolve: resolveInProject,
    isFile: (path) => stat(path).then((info) => info.isFile(), () => false),
    appForProtocol: (url) => ((options.editors ?? []).some((scheme) => url.startsWith(`${scheme}://`)) ? 'Editor' : ''),
    openExternal: async (url) => void calls.push(`external ${url}`),
    openPath: async (path) => {
      calls.push(`openPath ${path}`)
      return options.openPathError ?? ''
    },
    launch: async (command, args) => void calls.push(`launch ${command} ${args.join(' ')}`),
  }
  return { d, calls }
}

describe('open in my editor: paths', () => {
  it('refuses paths outside the project, absolute paths and folders', async () => {
    for (const path of ['../secret.txt', 'behaviors/../../secret.txt', join(workspace, 'secret.txt'), 'C:\\Windows\\notepad.exe', '/etc/passwd', '', 'behaviors']) {
      const { d, calls } = deps({ editors: ['vscode'] })
      const result = await openInEditor(path, 1, d)
      expect(result.ok, path).toBe(false)
      expect(calls, path).toEqual([])
    }
  })
  it('refuses missing files and non-string paths', async () => {
    const { d, calls } = deps({ editors: ['vscode'] })
    expect((await openInEditor('behaviors/Nope.ts', undefined, d)).ok).toBe(false)
    expect((await openInEditor(42, undefined, d)).ok).toBe(false)
    expect((await openInEditor({ path: 'x' }, undefined, d)).ok).toBe(false)
    expect(calls).toEqual([])
  })
})

describe('open in my editor: where it goes', () => {
  it('prefers an installed code editor, at the line', async () => {
    const { d, calls } = deps({ editors: ['cursor'] })
    const result = await openInEditor('behaviors/Player.ts', 12, d)
    expect(result).toEqual({ ok: true, value: { app: 'Cursor' } })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatch(/^external cursor:\/\/file\/.*\/My%20Game\/behaviors\/Player\.ts:12$/)
  })
  it('never hands a script to the default app (it could run it); uses the plain text editor', async () => {
    const win = deps({ platform: 'win32' })
    expect(await openInEditor('behaviors/Player.ts', 3, win.d)).toEqual({ ok: true, value: { app: 'Notepad' } })
    expect(win.calls).toEqual([`launch notepad.exe ${join(root, 'behaviors', 'Player.ts')}`])
    const mac = deps({ platform: 'darwin' })
    expect((await openInEditor('behaviors/Player.ts', 3, mac.d)).ok).toBe(true)
    expect(mac.calls).toEqual([`launch open -t ${join(root, 'behaviors', 'Player.ts')}`])
  })
  it('lets the default app show plain text files, falling back to the text editor', async () => {
    const ok = deps()
    expect(await openInEditor('notes.md', undefined, ok.d)).toEqual({ ok: true, value: { app: 'its usual app' } })
    expect(ok.calls).toEqual([`openPath ${join(root, 'notes.md')}`])
    const failing = deps({ openPathError: 'No app' })
    expect(await openInEditor('notes.md', undefined, failing.d)).toEqual({ ok: true, value: { app: 'Notepad' } })
  })
  it('says what to do when nothing can open it', async () => {
    const { d } = deps({ platform: 'linux' })
    const result = await openInEditor('behaviors/Player.ts', undefined, d)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatch(/VS Code/)
  })
})

describe('open in my editor: helpers', () => {
  it('builds editor links for Windows and macOS paths', () => {
    expect(editorUrl('vscode', 'C:\\My Game\\behaviors\\Player.ts', 7)).toBe('vscode://file/C:/My%20Game/behaviors/Player.ts:7')
    expect(editorUrl('vscode', '/Users/me/My Game/a#b.ts')).toBe('vscode://file/Users/me/My%20Game/a%23b.ts')
  })
  it('keeps only sensible line numbers', () => {
    expect(cleanLine(5)).toBe(5)
    for (const bad of [0, -1, 1.5, NaN, '3', null, undefined, 1e9]) expect(cleanLine(bad)).toBeUndefined()
  })
  it('knows which files the default app only shows', () => {
    expect(defaultAppIsSafe('a/notes.MD')).toBe(true)
    expect(defaultAppIsSafe('a/data.json')).toBe(true)
    for (const risky of ['a.js', 'a.ts', 'a.py', 'a.ps1', 'a.bat', 'a.cmd', 'a.sh', 'a.vbs', 'a.html', 'a.exe', 'Makefile']) expect(defaultAppIsSafe(risky), risky).toBe(false)
  })
})
