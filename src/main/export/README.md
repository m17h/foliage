# Export game

Makes a standalone copy of the open project that runs on another computer
without Foliage: File › Export game… (also in the Play menu and Find), or the
agent's `export_game` tool (engine method `game.export`).

## What an export is

    <folder>/                        default: Documents/Foliage Exports/<Game Name>
      <Game Name>/                   Windows/Linux: Electron + the game
        <Game Name>.exe              Electron's executable, renamed
        resources/app/               main.js (shell/main.ts compiled), package.json,
                                     game.json (title, window size, icon), files.json
                                     (everything the game may load), icon.png
          game/                      index.html, game.js (minified, no source map),
                                     project/<files>, engine/decoders/*,
                                     engine/motion-packs/<id>/<file>
        README.txt
      <Game Name>.app                macOS instead (game in Contents/Resources/app)
      <Game Name> (Windows).zip      the same, to send
      web/                           optional game folder for a static host
      <Game Name> (Web).zip          web files with index.html at the root
      README.txt, .foliage-export    marker: only folders with it are ever replaced
      CREDITS.txt                    who recorded the instruments in the music; also beside the
                                     program and in web/. Only when a song plays recordings

Use **Web only** (`webOnly: true`) to build directly into `web/` without finding, copying
or signing a desktop runtime. This defaults to a separate `<Game Name> (Web)` folder.
**Both** (`web: true`) uses the same bundle for both targets. The agent can set
`zip: false` to omit both archives. Web results include unpacked and compressed bytes.

**Web checks** (`web-checks.ts`) compare references with the exact, case-sensitive file
list that goes into the web folder. The export dialog and `export_game` report missing
files and suggest matching names, flag paths outside the project, and suggest trimming
individual files of 16 MiB or more. The size threshold is advisory.
The completed web folder also gets a check against itch.io’s default file
count, path length, total unpacked size and individual file size limits.
See [Check an exported Web ZIP](../../../docs/WEB-EXPORT.md) for the limits
and the opt-in browser tests of direct and embedded play.

Checks cover scenes and linked objects, sprite sheets and rigs, tilesets, terrain,
materials, effects, sounds, UI, animation libraries and external buffers and images in
text glTF models. For bundled scripts the checker parses direct `game.url`,
`game.loadScene`, `game.screens.open` and selected sound and music calls. It never
executes the code or fetches a reference. It flags dynamic paths it recognizes and
reports incomplete checks when a file cannot be parsed or exceeds the scan budget
(8 MiB per text file, 96 MiB total, 50,000 references and the editor's script scan
limit). Use the preview to try each level, menu and sound, especially for names built
at runtime, custom game data, indirect calls or binary models.

**Preview web game** opens the last exported web folder under a nested URL in a sandboxed
in-memory Chromium session. The session intercepts requests locally. No server or publishing
is involved. Only the files included in the build can load. Saves survive reloads in that
window and are discarded on close. The UI scenario
"Web only exports a tile map" checks this with `src/test-projects/top-down-map`.

The game boots exactly as in Play mode (the runtime reads `controls.json`,
`sliders.json`, scenes and object files from `project/`; with no editor
around, `Host` sends nothing and the game uses the saved files). An embedded
export ignores editor messages and keeps its logs local. The desktop shell
serves `age-game://game/` like `src/main/game/protocol.ts`, with the same CSP,
cancels every request that is not the game's own origin, data: or blob:, and
has no preload, Node or IPC in the page. F11 / Alt+Enter: full screen.

Saved progress (runtime/save.ts) is the page's localStorage under
`foliage.save:id:<game id>`. Older games used `foliage.save:<project name>`.
An embedding site can have separate storage from the direct game URL.
The shell points Electron's user data at
`<appData>/<dataFolder>` (%APPDATA%<Game Name> on Windows), so a save stays with
the player between runs; the web build keeps it in the browser for its site.
Closing the window saves (pagehide). The README tells players where only when
the game saves (`gameSavesProgress`: GameRules with a title screen or "Always",
or code calling `game.save`).

Which project files go (plan.ts): everything except dot folders, node_modules,
boards, source code, the manifest and agent files; editor work files
(.pixel.json, .bake.json, art-program files, notes, build folders) only when a
scene or the code names them. Links that lead out of the project are never
followed. Motion packs: every `pack:<id>/<file>` named in the game's JSON or
code, plus the hero's packs when `builtin:hero` is used, with the pack's
license. Decoders: when the project has .glb/.gltf/.ktx2/.basis files or packs.

## Where Electron comes from (runtime-files.ts)

1. `FOLIAGE_EXPORT_RUNTIME` (a folder laid out like Electron's `dist`).
2. Packaged editor: `<resources>/game-runtime/` — **ship a pristine copy of
   Electron's dist there** (electron-builder `extraResources`). The editor's own
   executable may carry fuses (`OnlyLoadAppFromAsar`, asar integrity) that would
   stop it from loading `resources/app/`, and it has Foliage's icon and version
   info.
3. Development: `node_modules/electron/dist`.
4. Fallback: the running editor's own files (its executable and the Electron
   files beside it, without `resources/`, other `.exe`s or most locales). Works
   for an unfused packaged editor; the game then shows Foliage's file icon.

## Icon and name

The project's `icon.png` (or `assets/icon.png`, .jpg, .webp; the middle square
of a non-square picture), else a neutral built-in icon (icons.ts), becomes:
- Windows: the .exe's icon (a .ico with 16, 32, 48 and 256 px PNGs) and version
  info (ProductName, FileDescription, InternalName, OriginalFilename = the game;
  version 1.0.0; Electron's CompanyName, LegalCopyright, SquirrelAwareVersion
  removed), written with resedit (exe-resources.ts);
- macOS: `Contents/Resources/icon.icns` (16 to 512 px), named in Info.plist;
- the window icon (`resources/app/icon.png`).

## Checking an export

`FOLIAGE_GAME_CHECK=<folder>` (and `FOLIAGE_GAME_CHECK_MS`, default 8000) makes
an exported game write `screenshot.png`, `console.log` and `check.json`, then
quit. `FOLIAGE_EXPORT_E2E=<folder> npx vitest run src/main/export/export.e2e.test.ts`
exports all demos (and one whose code tries the network) and runs them that way.
Check mode uses a separate profile under the output folder so it cannot change a
player’s progress. On Windows the opt-in test extracts both ZIPs with the system
reader, compares the web entry, script and scene to the original bytes and runs
the program from the extracted desktop ZIP.

### Windows save and relaunch test

To check a real quit and restart, point `FOLIAGE_WINDOWS_E2E` at a local
Playwright module. The game supplies Electron, so no browser download is
needed. Use a new folder for output. This suite replaces its per-demo folders.

```powershell
$tools = Join-Path $env:TEMP ("foliage-tools-" + [guid]::NewGuid())
npm install --prefix $tools --no-audit --no-fund playwright
$env:FOLIAGE_WINDOWS_E2E = Join-Path $tools 'node_modules\playwright'
$env:FOLIAGE_EXPORT_E2E = Join-Path $env:TEMP ("foliage-proof-" + [guid]::NewGuid())
npx vitest run --maxWorkers=1 src/main/export/export.e2e.test.ts
```

To retain the exact ZIPs for a playtest, also set
`$env:FOLIAGE_KEEP_TESTED_ZIPS = '1'` before the Windows test. Each demo that
passes the relaunch check leaves its two original ZIPs under the output
folder for that game. Use a fresh output folder on every run. Share only
the ZIPs you chose. The nearby QA files include local paths and player data.

The test drives the extracted executable with keyboard input. It closes
the game normally, waits for the process to exit, relaunches with the same
profile, then tries a second blank profile. Each demo's `relaunch` folder
contains screenshots and a `proof.json` with the process IDs and HUD text.

- What the Water Kept brings a keepsake aboard and keeps it on deck.
- A Slight Chance of Me grants the turnips' wish and keeps it granted.
- Kitepost delivers a letter and keeps its stamp.
- Tidechime rings the Sun bell and keeps its marker.
- The small games in `src/test-projects`: Lantern platformer collects a gem and checks that it
  stays taken. The top-down map takes a crate and keeps it taken.
  Capsule rings has no Continue feature. Its score should reset.

This checks isolated profiles on the current PC. Still ask another person
to extract the ZIP on a clean Windows machine and try it without guidance.

## Limits

- Desktop programs target the system Foliage runs on. Test web builds on the intended browser and host.
- Windows: not code-signed, so SmartScreen may warn (README says how).
- macOS (untested here): Info.plist gets the game's name; the app is signed ad hoc
  with `codesign`, zipped with `ditto`. Not notarized, so Gatekeeper asks the
  first time (README explains Open / Open Anyway).
- No ZIP64: a game over 4 GB cannot be zipped.
