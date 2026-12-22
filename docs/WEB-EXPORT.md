# Check an exported Web ZIP

Choose **File → Export game → Web only**. Open **Preview web game** for a quick
local check. Run the browser tests below before a release. They build fresh ZIPs
with the production exporter, read the archives through a separate ZIP reader
and serve their contents from memory on loopback. No upload or login is involved.

## Upload checks

Foliage checks the finished site, including generated scripts, decoders and
motion packs, against [itch.io’s HTML game ZIP requirements](https://itch.io/docs/creators/html5#zip-file-requirements).
As checked on 2026-12-12, the defaults are up to 1,000 files, 240 characters
per complete relative path, 500 MB unpacked overall and 200 MB unpacked per
file. The host expects UTF-8 names with exact capitalization. Foliage uses
decimal MB for these warnings and counts files without folder entries.
The limits are advisory so you can still export for a different host.

The ZIP needs `index.html` at its root. For an itch.io HTML game, keep the
**(Web).zip** intact. On a static host, put the contents of **web/** together
in the same directory. Check the host serves `.js` as JavaScript and `.wasm`
as `application/wasm`. A fallback that serves HTML for missing files can hide
broken paths. Double-clicking `index.html` skips the web server and may leave
the loading screen waiting indefinitely.

## Reproduce on Windows

With repository dependencies installed, run these PowerShell commands from
the repository root in a fresh terminal. Playwright is an optional test tool
installed outside the checkout. Its browser downloads stay in that same
temporary folder. These commands assume Chrome and Edge are already installed.

```powershell
$tools = Join-Path $env:TEMP ('foliage-web-tools-' + [guid]::NewGuid().ToString('N'))
npm.cmd install --prefix $tools --ignore-scripts --no-audit --no-fund playwright@1.64.1
$env:FOLIAGE_WEB_E2E = Join-Path $tools 'node_modules\playwright'
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $tools 'browsers'
$env:FOLIAGE_WEB_BROWSERS = 'chrome,msedge,firefox'
node "$env:FOLIAGE_WEB_E2E\cli.js" install firefox
node_modules\.bin\vitest.cmd run --maxWorkers=1 src/main/export/web.e2e.test.ts
```

For machines without either installed browser, install `chromium firefox`
in the Playwright command and set `FOLIAGE_WEB_BROWSERS` to
`chromium,firefox`. Append `-t kitepost` to the Vitest command to run one game.
Each case uses a new browser context. Test projects, archives and saves are
discarded when the test finishes. Remove the test tools folder printed by
`Write-Output $tools` once you finish, and close the terminal to clear the
test environment variables.

## What the test proves

The [browser test](../src/main/export/web.e2e.test.ts) runs every demo and the
tile map project in `src/test-projects/top-down-map`, directly and in a sandboxed iframe.
The [test host](../scripts/check-web-zip.mjs)
serves the game under `/sites/My%20Games/v1/` with case-sensitive paths.
The embedding page uses `localhost` and the game uses `127.0.0.1` on a
different port. The iframe includes `?editor=1` to catch accidental editor
connections. No editor messages should reach the host. The browser test
blocks off-site HTTP requests and fails on game errors or HTTP error responses.
Even optional settings, animation files and terrain or tile packs should only
be requested when the ZIP contains them.

On a cold load the test delays the entry script for two seconds, checks the
visible progress indicator and waits for it to clear. It checks a real art
request, focuses the game with a pointer click and uses
[keyboard input](../scripts/demo-checkpoints.mjs) to reach each checkpoint.
It looks for a running audio context with output above −80 dB, a save under
`foliage.save:id:<game id>` and the expected world or objective after reload
and **Continue**. This measures the game’s audio signal before system volume.

| Game | Action | Expected after Continue |
| --- | --- | --- |
| What the Water Kept | Steer down to the gramophone, grip it and bring it aboard | One keepsake stands on deck |
| A Slight Chance of Me | Drift to the turnip bed and rain on it | The turnips' wish stays granted |
| Kitepost | Collect a stamp and jump to the Orchard delivery | First stamp collected, Windmill next |
| Tidechime | Walk west across the bridge and ring the Sun bell | The Sun star stays lit |
| Top-down map | Walk to the first crate and take it | The crate stays taken, 1 of 3 counted |

On 2026-12-12, all 18 combinations (Kitepost, Tidechime and a top-down demo since
removed) passed on Windows with Chrome
159.0.8154.58, Edge 159.0.4402.55 and Playwright Firefox 157.0.
A second pass against the actual web ZIPs kept by the
[Windows relaunch test](../src/main/export/README.md#windows-save-and-relaunch-test)
passed the same 18 combinations after the gameplay changes. Kitepost
contained 49 files (8,048,689 bytes unpacked) and Tidechime 38 (14,399,641 bytes).
The longest path was 53 characters and the largest file was 7,890,444 bytes. Recheck the archives for each release.

## Still check on the intended host

Once the creator has uploaded a private build, test the actual URL with a
fresh browser profile. Check the host’s embed controls, fullscreen resizing,
slow first load and storage policy. Click inside the game and verify audible
sound, keyboard focus, a checkpoint and **Continue** after reloading the
host page. Repeat after updating the same game. Storage can be partitioned
by the embedding site or disabled, so a direct visit may have a different
save. The loopback tests cannot establish CDN behavior, upload acceptance,
physical audio playback or how a new player understands the game.

### Check an existing upload against a tested ZIP

With the same Playwright setup as above, pass the game directory as a third argument.
Use its HTTPS URL ending in a slash, without credentials, a query or a fragment.
HTTP works only on loopback. For example, after uploading Kitepost yourself, run

```powershell
node scripts/check-web-zip.mjs kitepost "C:\Games\Kitepost (Web).zip" "https://games.example.org/kitepost/"
```

This reads the deployed build. It uploads nothing. The check compares the downloaded
game script and selected art byte for byte with the ZIP. It blocks service workers
and third-party requests, plays directly and in a cross-site test frame, and checks
audio output, input and saved progress after reload. Redirects to a CDN, modified
assets and policies that forbid embedding may fail this test. Inspect those failures
on the intended host. The frame here is a test page, so also check the host's own
player. Both modes passed in Chrome against an independently served nested local
directory containing the extracted Kitepost archive on 2026-12-12.
