/**
 * Text files an export writes (pure): the game page, the shell's settings and
 * file list, the macOS Info.plist changes and the README for the person who
 * receives the game.
 */
import { GAME_PAGE_CSP } from '../game/protocol'
import { PLAYER_VIEW } from '@shared/player-view'
import type { ExportPlatform } from '@shared/export'
import type { ShellConfig } from './shell/main'

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/**
 * The game page. The desktop build also sends the CSP as a header; the meta
 * tag keeps the web version just as locked down on hosts that send none.
 * Exports play the main scene unless the URL selects another with `?scene`.
 */
export function exportIndexHtml(title: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${escapeHtml(GAME_PAGE_CSP)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
<style>html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: #11151a }
#foliage-loading { position: absolute; inset: 0; z-index: 2147483647; display: grid; align-content: center; justify-items: center; gap: 1rem; text-align: center; color: white; background: #11151a; font: 16px system-ui, sans-serif }
#foliage-loading progress { accent-color: #91c78d }
#foliage-loading small { visibility: hidden; animation: help 0s 15s forwards; max-width: 32em; padding: 0 1rem; line-height: 1.5 }
@keyframes help { to { visibility: visible } }
</style>
</head>
<body>
<div id="foliage-loading" role="status">
  <strong>${escapeHtml(title)}</strong>
  <progress aria-label="Loading"></progress>
  <span>Loading…</span>
  <small>Still waiting? Check that the game files are together. For the web version, use a site or Foliage’s web preview instead of opening this file directly.</small>
</div>
<script type="module" src="game.js"></script>
</body>
</html>
`
}

/** A name safe as a folder for saved data and as a package name. */
export function dataFolderName(name: string): string {
  const cleaned = name.normalize('NFKD').replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, ' ')
  return cleaned || 'Foliage Game'
}

export function packageSlug(name: string): string {
  return dataFolderName(name).toLowerCase().replace(/[ _]+/g, '-').replace(/^-+|-+$/g, '') || 'foliage-game'
}

export function shellPackageJson(name: string, version = '1.0.0'): string {
  return `${JSON.stringify({ name: packageSlug(name), productName: name, version, private: true, main: 'main.js' }, null, 2)}\n`
}

export const DEFAULT_WINDOW = PLAYER_VIEW

export function shellConfig(name: string, icon: string | null): ShellConfig {
  return { title: name, width: DEFAULT_WINDOW.width, height: DEFAULT_WINDOW.height, icon, gameDir: 'game', dataFolder: dataFolderName(name) }
}

/** The game-relative files the shell serves (forward slashes), sorted. */
export function servedFileList(paths: Iterable<string>): string {
  return `${JSON.stringify([...new Set(paths)].sort(), null, 0)}\n`
}

const xmlEscape = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)

/**
 * Electron's Info.plist with the game's name and identifier. The executable
 * keeps its name: Chromium finds its helper apps by it.
 */
export function patchInfoPlist(plist: string, options: { name: string; bundleId: string; iconFile?: string | null }): string {
  const set = (text: string, key: string, value: string) => {
    const pattern = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`)
    if (pattern.test(text)) return text.replace(pattern, `$1${xmlEscape(value)}$2`)
    return text.replace(/<dict>/, `<dict>\n\t<key>${key}</key>\n\t<string>${xmlEscape(value)}</string>`)
  }
  let out = set(plist, 'CFBundleName', options.name.slice(0, 15))
  out = set(out, 'CFBundleDisplayName', options.name)
  out = set(out, 'CFBundleIdentifier', options.bundleId)
  if (options.iconFile) out = set(out, 'CFBundleIconFile', options.iconFile)
  return out
}

export function bundleId(name: string): string {
  return `com.foliage.game.${packageSlug(name).replace(/[^a-z0-9-]/g, '') || 'game'}`
}

/**
 * Whether the game keeps the player's progress (runtime/save.ts), read from the project's
 * scenes and code: a GameRules with "Save progress" on (or Automatic with its title screen),
 * or code that saves (`game.save.write`, `set`, `continue`).
 */
export function gameSavesProgress(corpus: string): boolean {
  if (/\bsave\s*\.\s*(write|set|continue)\s*\(/.test(corpus)) return true
  for (const m of corpus.matchAll(/"GameRules"\s*:\s*\{([^{}]*)\}/g)) {
    const params = m[1]!
    const save = /"save"\s*:\s*"(\w+)"/.exec(params)?.[1] ?? 'auto'
    if (save === 'on') return true
    if (save !== 'off' && /"title"\s*:\s*true/.test(params)) return true
  }
  return false
}

/** Where an exported game's saved progress lives for the player (the shell sets the app data folder to `dataFolder`). */
export function savesFolder(name: string, platform: ExportPlatform): string {
  const folder = dataFolderName(name)
  if (platform === 'win32') return `%APPDATA%\\${folder}`
  if (platform === 'darwin') return `~/Library/Application Support/${folder}`
  return `~/.config/${folder}`
}

/** Plain-language instructions that travel with the game. `saves`: the game keeps progress (gameSavesProgress). */
export function exportReadme(name: string, platform: ExportPlatform, options: { web?: boolean; webOnly?: boolean; zip?: boolean; saves?: boolean } = {}): string {
  const lines = [`${name}`, '='.repeat(Math.min(60, name.length)), '', 'Made with Foliage.', '']
  if (!options.webOnly) {
    if (platform === 'win32') {
      lines.push(
        'How to play',
        `  Open the "${name}" folder and double-click "${name}.exe".`,
        '  If Windows says "Windows protected your PC", click "More info", then "Run anyway".',
        '  (Windows shows this for programs it has not seen before.)',
      )
    } else if (platform === 'darwin') {
      lines.push(
        'How to play',
        `  Double-click "${name}.app". You can drag it to your Applications folder first.`,
        '  The first time, macOS may say it cannot check the app for malicious software.',
        `  Then right-click (or Control-click) "${name}.app", choose Open, and click Open again.`,
        '  On newer macOS: open System Settings > Privacy & Security and click "Open Anyway".',
      )
    } else {
      lines.push('How to play', `  Run "${name}" in the "${name}" folder (you may need to mark it as executable).`)
    }
    lines.push(
      '',
      'Controls',
      '  Press F11 (or Alt+Enter) to switch full screen on and off.',
    )
    if (options.saves) {
      lines.push(
        '',
        'Saved progress',
        '  The game remembers how far you got (Continue on its title screen). It is kept on this',
        `  computer for your user only, in ${savesFolder(name, platform)}. Deleting that folder starts over.`,
      )
    }
    lines.push('', 'The game does not use the internet.')
  }
  if (options.web || options.webOnly) {
    lines.push(
      '',
      'Web version',
      ...(options.zip === false ? [] : [`  For itch.io, upload "${name} (Web).zip" as an HTML game. Leave it zipped.`]),
      '  For a static web host, upload the contents of "web" together and open index.html there.',
      '  It does not work by double-clicking index.html: browsers only run it from a web address.',
      ...(options.saves ? [
        '  The browser keeps the saved progress when site storage is allowed. Clearing site data starts over.',
        '  Playing inside an embedded page can use a separate save from opening the game directly.',
      ] : []),
    )
  }
  lines.push('')
  return lines.join(platform === 'win32' ? '\r\n' : '\n')
}
