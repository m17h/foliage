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

## Updates

**Windows:** Foliage looks for a new version each time it opens and tells you when
there is one. Nothing is downloaded or installed until you choose to:

1. Open **Help › Check for updates** (or **Settings › Updates**).
2. Click **Download update**. You can keep working. Only the parts that changed are
   downloaded when possible.
3. Click **Restart and install**. Foliage saves your work, closes, installs the new
   version in the same folder and opens again, in about a minute.

Your projects, settings and shortcuts stay as they are. The "Windows protected your
PC" message belongs to an installer you download yourself, so updating this way
normally doesn't show it. You can also download the newest installer from
[the releases page](https://github.com/m17h/foliage/releases) and run it over the
version you have.

**macOS:** Foliage tells you about a new version and opens its download page. Quit
Foliage, then drag the new one into **Applications** and choose **Replace**.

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
| `npm run release -- --notes <file>` | Publishes the version in `package.json` on GitHub (see below) |
| `npm run dist:dir` | Just the unpacked app, for a quick look |
| `node scripts/check-installed.mjs` | Windows: installs the built installer into a temp folder, uses the app (new project, Pixel Studio, demo, Play, export, runs the exported game), uninstalls, and checks projects were not touched. Screenshots in `.shots/installed/` |
| `node scripts/check-update.mjs` | Windows: updates an installed app for real (see below). Screenshots in `.shots/update/` |

Output goes to `release/<version>/`. The version comes from `package.json`.
The setup is in `electron-builder.yml`; `scripts/dist-check.mjs` runs after
packing and stops the build if anything the app needs at runtime is missing.

### Releasing a version

Installed copies read the latest release of `github.com/m17h/foliage`. Once a
version is published there, everyone is offered it.

1. Raise `version` in `package.json` (three numbers, such as `0.4.0`), then commit and
   push to `main`.
2. Write what is new in a Markdown file outside the repository.
3. Try it without uploading: `npm run release -- --notes <file> --dry-run`.
4. Publish: `npm run release -- --notes <file>`. Add `--use-built` to take the installer
   that is already in `release/<version>/`, for example after checking it with
   `check-installed.mjs`. It must be built from the same commit.

The script needs the GitHub program `gh`, signed in. It refuses when something is not
committed or pushed, or the version is not new. It uploads to a draft that nobody
sees, checks that every file arrived complete, and only then publishes. If it stops
halfway, it says how to remove the draft.

A release needs three files, all made by `npm run dist`: the installer, its
`.blockmap` (lets an update download only what changed) and `latest.yml` (version,
size and checksum; a download that doesn't match is refused). Never replace a file
of a published release: publish a higher version instead. `npm run dist` itself never
uploads anything.

For macOS, add the disk images to the release afterwards, or Macs are not told about
it: `gh release upload v<version> release/<version>/Foliage-<version>-arm64.dmg`.

After publishing, `node scripts/check-release.mjs` (about 3 minutes) installs an old build and
updates it to the release on GitHub, as a user would.

**Testing updates:** `node scripts/check-update.mjs` (about 5 minutes) builds
versions 0.0.1 and 0.0.2 that look for updates on this computer, installs the old one
in a temp folder and updates it with its own buttons. It also tries a cancelled and a
damaged download, an installer that is missing or refused by Windows, and an edit
that is still being typed. It needs Foliage closed and not installed. Your settings
folder is set aside meanwhile and put back afterwards. Run it when something in
`src/main/updates`, `electron-builder.yml` or the installer changes.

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
