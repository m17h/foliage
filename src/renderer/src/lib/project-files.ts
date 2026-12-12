/**
 * Read access to files of the open project from the editor UI.
 *
 * The main process serves the open project's files (read only) at
 * `age-game://game/project/<relative path>`; the same URLs the running game
 * uses. They work in `<img>`, `fetch`, and three.js loaders (responses allow
 * cross-origin use). Nothing is served when no project is open.
 */
import { GAME_ORIGIN } from '@shared/play'

/**
 * URL of a project file. Responses are never cached by the browser, but
 * loaders that cache by URL (three.js, `<img>`) need a different URL to pick
 * up a changed file: pass a `version` that changes when the file does.
 */
export function projectFileUrl(relativePath: string, version?: string | number): string {
  const path = relativePath
    .replaceAll('\\', '/')
    .split('/')
    .filter((part) => part && part !== '.')
    .map(encodeURIComponent)
    .join('/')
  return `${GAME_ORIGIN}/project/${path}${version === undefined ? '' : `?v=${encodeURIComponent(String(version))}`}`
}

/** Probe candidate file names without opening a download for each collision. */
export async function projectFileExists(relativePath: string): Promise<boolean> {
  try {
    return (await fetch(projectFileUrl(relativePath), { method: 'HEAD', cache: 'no-store' })).ok
  } catch {
    return false
  }
}

/** Text of a project file, or null when it does not exist or cannot be read. */
export async function readProjectText(relativePath: string): Promise<string | null> {
  try {
    const response = await fetch(projectFileUrl(relativePath), { cache: 'no-store' })
    if (response.ok) return await response.text()
    // A missing optional file can still have a response body. Leaving it
    // unread keeps Chromium's fetch and data pipe alive across project swaps.
    await response.body?.cancel()
    return null
  } catch {
    return null
  }
}
