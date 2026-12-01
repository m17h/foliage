/**
 * "Open in my editor" for the code view: opens a project file in the user's
 * code editor (VS Code, Cursor, VSCodium or Windsurf when installed, at the
 * line shown), else in the system's app for that kind of file, else in the
 * plain text editor (Notepad, TextEdit).
 *
 * Safety: only files inside the open project (through `resolveInProject`),
 * never folders. Files whose default app could *run* them (scripts: .js,
 * .ts, .py, .ps1, .bat, .sh...; Windows runs .js files with Windows Script
 * Host on a double-click) never go to the default app, only to a code editor
 * or the plain text editor. The core takes its system calls as arguments so
 * it is unit tested without Electron.
 */
import { extname } from 'node:path'
import type { Result } from '@shared/project'

/** Code editors that open `<scheme>://file/<absolute path>:<line>` links (registered when installed). */
export const CODE_EDITORS: ReadonlyArray<{ scheme: string; name: string }> = [
  { scheme: 'vscode', name: 'VS Code' },
  { scheme: 'cursor', name: 'Cursor' },
  { scheme: 'vscodium', name: 'VSCodium' },
  { scheme: 'windsurf', name: 'Windsurf' },
]

/**
 * Text files the system's default app may open (it shows them; none of them
 * runs anything). Everything else goes to a code editor or the plain text editor.
 */
export const DEFAULT_APP_EXTENSIONS: ReadonlySet<string> = new Set([
  'md', 'markdown', 'mdx', 'txt', 'rst', 'json', 'jsonc', 'json5', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'csv', 'css', 'scss', 'glsl', 'wgsl', 'frag', 'vert',
])

export interface OpenInEditorDeps {
  platform: NodeJS.Platform
  /** Absolute path of a project-relative path, or null when it is outside the project (or no project is open). */
  resolve(relativePath: string): string | null
  /** Whether `absolutePath` is an existing file (not a folder). */
  isFile(absolutePath: string): Promise<boolean>
  /** Name of the app registered for a URL's scheme, '' when none (Electron's `app.getApplicationNameForProtocol`). */
  appForProtocol(url: string): string
  openExternal(url: string): Promise<void>
  /** Opens with the default app; resolves '' on success, else an error message (Electron's `shell.openPath`). */
  openPath(absolutePath: string): Promise<string>
  /** Starts a program (no shell) and does not wait for it. */
  launch(command: string, args: readonly string[]): Promise<void>
}

/** A clean line number (1 or more) or undefined. */
export function cleanLine(line: unknown): number | undefined {
  return typeof line === 'number' && Number.isInteger(line) && line >= 1 && line <= 10_000_000 ? line : undefined
}

/** `vscode://file/C:/My%20Game/behaviors/Player.ts:12` (the editor's "open file at line" link). */
export function editorUrl(scheme: string, absolutePath: string, line?: number): string {
  const posix = absolutePath.replaceAll('\\', '/')
  const parts = posix.split('/').map((part, i) => (i === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part)))
  let path = parts.join('/')
  if (!path.startsWith('/')) path = `/${path}`
  return `${scheme}://file${path}${line ? `:${line}` : ''}`
}

/** Whether the system's default app is safe for this file (it shows it rather than running it). */
export function defaultAppIsSafe(path: string): boolean {
  return DEFAULT_APP_EXTENSIONS.has(extname(path).slice(1).toLowerCase())
}

/** Opens a project file in the user's editor. `app` says where it went (for the toast). */
export async function openInEditor(relativePath: unknown, line: unknown, deps: OpenInEditorDeps): Promise<Result<{ app: string }>> {
  if (typeof relativePath !== 'string' || !relativePath) return { ok: false, error: 'No file was given.' }
  const target = deps.resolve(relativePath)
  if (!target) return { ok: false, error: 'That file is not inside the open project.' }
  if (!(await deps.isFile(target))) return { ok: false, error: `${relativePath} is not a file in the project.` }
  const at = cleanLine(line)

  for (const editor of CODE_EDITORS) {
    const url = editorUrl(editor.scheme, target, at)
    let registered = ''
    try {
      registered = deps.appForProtocol(url)
    } catch {
      registered = ''
    }
    if (!registered) continue
    try {
      await deps.openExternal(url)
      return { ok: true, value: { app: editor.name } }
    } catch {
      // Registered but would not open: try the next way.
    }
  }

  if (defaultAppIsSafe(target)) {
    const error = await deps.openPath(target).catch((err: unknown) => (err instanceof Error ? err.message : String(err)))
    if (!error) return { ok: true, value: { app: 'its usual app' } }
  }

  try {
    if (deps.platform === 'win32') {
      await deps.launch('notepad.exe', [target])
      return { ok: true, value: { app: 'Notepad' } }
    }
    if (deps.platform === 'darwin') {
      await deps.launch('open', ['-t', target])
      return { ok: true, value: { app: 'your text editor' } }
    }
  } catch (err) {
    return { ok: false, error: `Could not open a text editor: ${err instanceof Error ? err.message : String(err)}` }
  }
  return { ok: false, error: 'No code editor was found. Install VS Code (free) to open code from here, or use Show in folder.' }
}
