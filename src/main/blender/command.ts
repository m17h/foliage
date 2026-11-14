/**
 * How Blender is started for a run: arguments and a clean, predictable
 * environment. Pure, so the exact command is unit-tested.
 *
 * - `--background`: no window. `--factory-startup`: no user preferences,
 *   startup file or enabled add-ons. `--offline-mode`: Blender's own online
 *   features off. `--disable-autoexec`: scripts inside opened .blend files
 *   don't run. `-noaudio`.
 * - The user's Blender configuration is never read or written: the
 *   `BLENDER_USER_*` folders point at an empty profile the engine owns, so the
 *   user's own add-ons, startup scripts and settings can't interfere and
 *   nothing the run does reaches them.
 * - Python ignores PYTHONPATH and friends (Blender's default) and user site
 *   packages; temporary files go to the run's folder.
 */
import { join } from 'node:path'

export interface RunPaths {
  /** This run's folder (bootstrap, config, report, previews, temp). */
  runDir: string
  /** The engine's empty Blender profile, shared by runs. */
  profileDir: string
  bootstrap: string
  config: string
}

export function blenderArgs(paths: RunPaths): string[] {
  return [
    '--background',
    '--factory-startup',
    '--offline-mode',
    '--disable-autoexec',
    '-noaudio',
    '--python-exit-code', '3',
    '--python', paths.bootstrap,
    '--', paths.config,
  ]
}

/** Host variables that must not leak into Blender's Python or change how it starts. */
const DROP = /^(PYTHON\w*|ELECTRON_\w*|NODE_OPTIONS|NODE_INSPECT_RESUME_ON_START|CLAUDECODE|BLENDER_\w*|OCIO|VIRTUAL_ENV|CONDA_\w*)$/i

export function blenderEnv(base: NodeJS.ProcessEnv, paths: RunPaths): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(base)) if (value !== undefined && !DROP.test(key)) env[key] = value
  const tmp = join(paths.runDir, 'tmp')
  Object.assign(env, {
    BLENDER_USER_CONFIG: join(paths.profileDir, 'config'),
    BLENDER_USER_SCRIPTS: join(paths.profileDir, 'scripts'),
    BLENDER_USER_DATAFILES: join(paths.profileDir, 'datafiles'),
    BLENDER_USER_EXTENSIONS: join(paths.profileDir, 'extensions'),
    BLENDER_USER_RESOURCES: join(paths.profileDir, 'resources'),
    PYTHONNOUSERSITE: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONIOENCODING: 'utf-8',
    PYTHONUNBUFFERED: '1',
    TEMP: tmp,
    TMP: tmp,
    TMPDIR: tmp,
  })
  return env
}
