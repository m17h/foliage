# Installing Foliage

## Windows

1. Download `Foliage-Setup-<version>.exe` and open it.
2. **If Windows says "Windows protected your PC":** click **More info**, then
   **Run anyway**. Windows shows this for programs that are not signed with a paid
   certificate yet. Foliage is safe to run; signing is planned.
3. Pick a folder (the suggested one is fine) and click **Next**.
4. On the last page, choose whether to start Foliage now and whether to add a
   desktop shortcut, then click **Finish**.

Foliage installs for you only, so it never asks for an administrator password.
It goes to `AppData\Local\Programs\Foliage` and adds Foliage to the Start menu.

## macOS

1. Open `Foliage-<version>-arm64.dmg` (Apple silicon) or `-x64.dmg` (Intel).
2. Drag **Foliage** into **Applications**.
3. The first time, macOS may say Foliage "cannot be opened" because it is not
   notarized yet. Open **System Settings › Privacy & Security**, scroll down, and
   click **Open Anyway** next to Foliage. You only need to do this once.

The macOS build has not been tested on a Mac yet.

## The first start

Foliage works without an internet connection: you can make projects, build
worlds by hand, play, draw pixel art and export games offline.

The AI side uses **your own Claude Code** (and your own Claude subscription).
Foliage never asks for your password or keys. If Claude Code is missing, the AI
panel says so and shows what to do:

1. Install Claude Code. In PowerShell (Windows):
   `irm https://claude.ai/install.ps1 | iex`
   In Terminal (macOS): `curl -fsSL https://claude.ai/install.sh | bash`
   (Full guide: <https://code.claude.com/docs/en/setup>.)
2. Run `claude` once and sign in.
3. Back in Foliage, click **Check again** in the AI panel.

## Where your things are

| What | Where |
| --- | --- |
| Your projects | `Documents\Foliage Projects` (each project is a normal folder) |
| Games you export | `Documents\Foliage Exports` |
| Foliage's settings (window layout, recent projects) | `%APPDATA%\Foliage` on Windows, `~/Library/Application Support/Foliage` on macOS |

## Uninstalling

Windows: **Settings › Apps › Installed apps › Foliage › Uninstall**. This removes
the program and its shortcuts. **Your projects and exported games are never
touched.** Your settings stay too, so a reinstall picks up where you left off; to
remove them as well, delete the `%APPDATA%\Foliage` folder.

macOS: drag Foliage from Applications to the Trash. Projects stay in Documents.

---

## For maintainers: building the installers

| Command | What it makes |
| --- | --- |
| `npm run dist` | The installer for this system: Windows `.exe` (NSIS) or macOS `.dmg` |
| `npm run dist:mac` | The macOS `.dmg` for this Mac's chip (run on a Mac) |
| `npm run dist:dir` | Just the unpacked app, for a quick look |
| `node scripts/check-installed.mjs` | Windows: installs the built installer into a temp folder, uses the app (new project, Pixel Studio, demo, Play, export, runs the exported game), uninstalls, and checks projects were not touched. Screenshots in `.shots/installed/` |

Output goes to `release/<version>/`. The version comes from `package.json`.
The setup is in `electron-builder.yml`; `scripts/dist-check.mjs` runs after
packing and stops the build if anything the app needs at runtime is missing.

**Both Mac chips:** a `.dmg` needs esbuild's program for its chip. On Apple
silicon, `npm run dist:mac -- --x64` first needs
`npm install --no-save --force @esbuild/darwin-x64@<the esbuild version>`
(the check says so if it is missing). Building each chip on its own kind of Mac
is simplest.

**Code signing (not set up yet):**

- *Windows:* buy a code-signing certificate (OV or EV) or use Azure Trusted
  Signing, then add `signtoolOptions` (certificate file via `CSC_LINK` and
  `CSC_KEY_PASSWORD`) or `azureSignOptions` to the `win` section of
  `electron-builder.yml`. Signed builds stop the SmartScreen warning (EV right
  away; OV once the certificate has built up reputation).
- *macOS:* an Apple Developer account ($99/year). Set `CSC_LINK` and
  `CSC_KEY_PASSWORD` to a "Developer ID Application" certificate, and
  `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` for
  notarization, then set `notarize: true` in the `mac` section. Without these the
  app is signed "ad hoc": it runs on the Mac that built it, and other Macs need
  the "Open Anyway" step above.

**Do not turn on Electron fuses** (such as `OnlyLoadAppFromAsar`) without also
shipping a separate copy of Electron for exported games: exported games reuse the
installed app's Electron files (see `electron-builder.yml`).
