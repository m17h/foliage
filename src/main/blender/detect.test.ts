import { describe, expect, it } from 'vitest'
import { candidates, detect, macExecutable, parseRegQuery, resolveChoice, type DetectSystem } from './detect'
import { compareVersions, isSupportedVersion, parseBlenderVersion, pickBest } from './version'

interface FakeOptions {
  platform: NodeJS.Platform
  files: Record<string, string | null> // executable -> `--version` output (null: doesn't start)
  dirs?: Record<string, string[]>
  texts?: Record<string, string>
  reg?: Record<string, string> // "key args" -> reg.exe output
  env?: Record<string, string>
  run?: Record<string, string> // other commands' output (mdfind)
  links?: Record<string, string>
}

function fake(o: FakeOptions): DetectSystem & { ran: string[] } {
  const ran: string[] = []
  return {
    ran,
    platform: o.platform,
    env: o.env ?? {},
    home: o.platform === 'win32' ? 'C:\\Users\\me' : o.platform === 'darwin' ? '/Users/me' : '/home/me',
    isFile: async (p) => p in o.files,
    listDir: async (p) => o.dirs?.[p] ?? [],
    readText: async (p) => o.texts?.[p] ?? null,
    realpath: async (p) => o.links?.[p] ?? p,
    run: async (path, args) => {
      if (/reg\.exe$/i.test(path)) {
        const out = o.reg?.[args.slice(1).join(' ')]
        return out ? { ok: true, stdout: out, stderr: '' } : { ok: false, stdout: '', stderr: 'not found', error: 'exit 1' }
      }
      if (o.run?.[path] !== undefined) return { ok: true, stdout: o.run[path]!, stderr: '' }
      ran.push(path)
      const out = o.files[path]
      if (out === undefined) return { ok: false, stdout: '', stderr: '', error: 'ENOENT' }
      if (out === null) return { ok: false, stdout: '', stderr: 'The application was unable to start correctly (0xc000007b).', error: 'exit 3221225595' }
      return { ok: true, stdout: out, stderr: '' }
    },
  }
}

const v = (label: string) => `Blender ${label}\n\tbuild date: 2025-09-09\n`

describe('version parsing and choice', () => {
  it('reads release, LTS, alpha and old formats', () => {
    expect(parseBlenderVersion(v('4.5.3 LTS'))).toEqual({ label: '4.5.3 LTS', parts: [4, 5, 3], stable: true })
    expect(parseBlenderVersion('Blender 5.1.0 Alpha\n')).toMatchObject({ parts: [5, 1, 0], stable: false })
    expect(parseBlenderVersion('Blender 2.93.1 (sub 0)\n')).toMatchObject({ label: '2.93.1', parts: [2, 93, 1] })
    expect(parseBlenderVersion('Blender 4.2\n')?.parts).toEqual([4, 2, 0])
    expect(parseBlenderVersion('Error: something else')).toBeNull()
    // Output can start with warnings before the version line.
    expect(parseBlenderVersion('Color management: warning\nBlender 4.4.1\n')?.parts).toEqual([4, 4, 1])
  })
  it('compares and enforces the minimum (4.2)', () => {
    expect(compareVersions([4, 10, 0], [4, 9, 9])).toBeGreaterThan(0)
    expect(isSupportedVersion([4, 2, 0])).toBe(true)
    expect(isSupportedVersion([4, 1, 1])).toBe(false)
    expect(isSupportedVersion([3, 6, 9])).toBe(false)
  })
  it('picks the newest release, an alpha only without releases', () => {
    const a = { parts: [4, 2, 3] as [number, number, number], stable: true, id: 'a' }
    const b = { parts: [4, 5, 3] as [number, number, number], stable: true, id: 'b' }
    const c = { parts: [5, 1, 0] as [number, number, number], stable: false, id: 'c' }
    const old = { parts: [3, 6, 0] as [number, number, number], stable: true, id: 'old' }
    expect(pickBest([a, c, b, old])?.id).toBe('b')
    expect(pickBest([c, old])?.id).toBe('c')
    expect(pickBest([old])).toBeNull()
  })
})

describe('Windows registry output', () => {
  it('parses keys and values, including defaults and empty values', () => {
    const out = `\r\nHKEY_LOCAL_MACHINE\\Software\\X\\{ABC}\r\n    DisplayName    REG_SZ    Blender\r\n    InstallLocation    REG_SZ    C:\\Program Files\\Blender Foundation\\Blender 4.5\\\r\n    NoModify    REG_DWORD    0x1\r\n\r\nHKEY_CLASSES_ROOT\\.blend\r\n    (Default)    REG_SZ    blender.4.5\r\n    Empty    REG_SZ\r\n`
    const keys = parseRegQuery(out)
    expect(keys.get('HKEY_LOCAL_MACHINE\\Software\\X\\{ABC}')).toMatchObject({ DisplayName: 'Blender', InstallLocation: 'C:\\Program Files\\Blender Foundation\\Blender 4.5\\' })
    expect(keys.get('HKEY_CLASSES_ROOT\\.blend')).toMatchObject({ '': 'blender.4.5', Empty: '' })
  })
})

describe('detection on Windows', () => {
  const pf = 'C:\\Program Files'
  const base = {
    platform: 'win32' as const,
    env: { ProgramFiles: pf, 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', SystemRoot: 'C:\\Windows', PATH: 'C:\\Windows;C:\\Tools\\blender' },
  }
  it('finds registry, Program Files, Steam, Store, association and PATH installs, newest wins, no duplicates', async () => {
    const sys = fake({
      ...base,
      files: {
        [`${pf}\\Blender Foundation\\Blender 4.5\\blender.exe`]: v('4.5.3 LTS'),
        [`${pf}\\Blender Foundation\\Blender 4.2\\blender.exe`]: v('4.2.9 LTS'),
        [`${pf}\\Blender Foundation\\Blender 3.6\\blender.exe`]: v('3.6.5'),
        'D:\\SteamLibrary\\steamapps\\common\\Blender\\blender.exe': v('4.4.0'),
        'C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\blender.exe': v('4.3.2'),
        'C:\\Tools\\blender\\blender.exe': v('5.0.0 Alpha'),
      },
      dirs: { [`${pf}\\Blender Foundation`]: ['Blender 4.5', 'Blender 4.2', 'Blender 3.6', 'Readme.txt'] },
      texts: { 'C:\\Steam\\steamapps\\libraryfolders.vdf': '"libraryfolders" { "1" { "path" "D:\\\\SteamLibrary" } }' },
      reg: {
        'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall /s': `HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{X}\r\n    DisplayName    REG_SZ    Blender\r\n    InstallLocation    REG_SZ    ${pf}\\Blender Foundation\\Blender 4.5\\\r\n`,
        'HKCU\\Software\\Valve\\Steam /v SteamPath': 'HKEY_CURRENT_USER\\Software\\Valve\\Steam\r\n    SteamPath    REG_SZ    c:/steam\r\n',
        'HKCR\\.blend /ve': 'HKEY_CLASSES_ROOT\\.blend\r\n    (Default)    REG_SZ    blender.4.5\r\n',
        'HKCR\\blender.4.5\\shell\\open\\command /ve': `HKEY_CLASSES_ROOT\\blender.4.5\\shell\\open\\command\r\n    (Default)    REG_SZ    "${pf}\\Blender Foundation\\Blender 4.5\\blender-launcher.exe" "%1"\r\n`,
      },
      // Steam's registry path is lower-case; the real path resolves it.
      links: {},
    })
    // The vdf is read from the registry's Steam path.
    sys.readText = async (p) => (/steam\\steamapps\\libraryfolders\.vdf$/i.test(p) ? '"path" "D:\\\\SteamLibrary"' : null)
    const found = await detect(sys)
    expect(found.best).toMatchObject({ version: '4.5.3 LTS', source: 'registry', path: `${pf}\\Blender Foundation\\Blender 4.5\\blender.exe` })
    const sources = found.checked.map((c) => `${c.source}:${c.version?.label}`)
    expect(sources).toEqual(['registry:4.5.3 LTS', 'program-files:4.2.9 LTS', 'program-files:3.6.5', 'steam:4.4.0', 'store:4.3.2', 'path:5.0.0 Alpha'])
    expect(found.checked.find((c) => c.version?.label === '3.6.5')).toMatchObject({ usable: false, problem: expect.stringMatching(/older than 4\.2/) })
    // The association pointed at the same Blender as the registry: verified once.
    expect(sys.ran.filter((p) => p.includes('Blender 4.5'))).toHaveLength(1)
  })
  it('reports installations that do not start', async () => {
    const sys = fake({ ...base, files: { [`${pf}\\Blender Foundation\\Blender 4.5\\blender.exe`]: null }, dirs: { [`${pf}\\Blender Foundation`]: ['Blender 4.5'] } })
    const found = await detect(sys)
    expect(found.best).toBeNull()
    expect(found.checked[0]).toMatchObject({ usable: false, problem: expect.stringMatching(/did not start/) })
  })
  it('finds nothing on a clean machine', async () => {
    expect(await candidates(fake({ ...base, files: {} }))).toEqual([])
  })
  it('accepts a picked folder or launcher for the user choice', async () => {
    const exe = `${pf}\\Blender Foundation\\Blender 4.5\\blender.exe`
    const sys = fake({ ...base, files: { [exe]: v('4.5.3') } })
    expect(await resolveChoice(sys, `${pf}\\Blender Foundation\\Blender 4.5`)).toBe(exe)
    expect(await resolveChoice(sys, `${pf}\\Blender Foundation\\Blender 4.5\\blender-launcher.exe`)).toBe(exe)
  })
})

describe('detection on macOS (fake)', () => {
  it('finds /Applications, ~/Applications, Spotlight and Steam bundles', async () => {
    const sys = fake({
      platform: 'darwin',
      env: { PATH: '/usr/bin:/opt/homebrew/bin' },
      files: {
        '/Applications/Blender.app/Contents/MacOS/Blender': v('4.5.3 LTS'),
        '/Users/me/Applications/Blender 4.2.app/Contents/MacOS/Blender': v('4.2.1 LTS'),
        '/Volumes/Work/Blender 5.0.app/Contents/MacOS/Blender': v('5.0.1'),
        '/opt/homebrew/bin/blender': v('4.5.3 LTS'),
      },
      dirs: { '/Applications': ['Blender.app', 'Safari.app'], '/Users/me/Applications': ['Blender 4.2.app'] },
      run: { '/usr/bin/mdfind': '/Applications/Blender.app\n/Volumes/Work/Blender 5.0.app\n' },
      // Homebrew's link points into the app bundle.
      links: { '/opt/homebrew/bin/blender': '/Applications/Blender.app/Contents/MacOS/Blender' },
    })
    const found = await detect(sys)
    expect(found.checked.map((c) => c.source)).toEqual(['applications', 'applications', 'spotlight'])
    expect(found.best).toMatchObject({ version: '5.0.1', source: 'spotlight' })
    expect(macExecutable('/Applications/Blender.app')).toBe('/Applications/Blender.app/Contents/MacOS/Blender')
  })
})

describe('detection on Linux (fake)', () => {
  it('finds PATH, snap, flatpak and extracted archives', async () => {
    const sys = fake({
      platform: 'linux',
      env: { PATH: '/usr/local/bin:/usr/bin' },
      files: {
        '/snap/bin/blender': v('4.5.3 LTS'),
        '/home/me/.local/share/flatpak/exports/bin/org.blender.Blender': v('4.4.3'),
        '/opt/blender-4.2.9-linux-x64/blender': v('4.2.9 LTS'),
        '/usr/bin/blender': v('3.4.1'),
      },
      dirs: { '/opt': ['blender-4.2.9-linux-x64', 'google'] },
    })
    const found = await detect(sys)
    expect(found.checked.map((c) => c.source)).toEqual(['snap', 'flatpak', 'common', 'common'])
    expect(found.best).toMatchObject({ path: '/snap/bin/blender', version: '4.5.3 LTS' })
  })
})
