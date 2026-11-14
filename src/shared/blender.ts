/**
 * Blender: a program on the user's computer that the agent can drive to make
 * 3D models. The engine finds it by itself (nothing to set up), runs it
 * headlessly through one engine tool, and never downloads or installs it.
 *
 * Settings are per user (never in a project): an optional installation the
 * user picked, and whether the agent asks before running Blender (it doesn't
 * by default).
 */
import type { ProgramInstall, ProgramStatus } from './connections'

/**
 * Oldest supported Blender. 4.2 LTS is the first release with everything the
 * helper relies on unchanged since: `--offline-mode`, the 4.1+ mesh smoothing
 * API (no `use_auto_smooth`), bone collections (4.0) and the glTF exporter's
 * per-action clips (`export_animation_mode`). Older versions need code paths
 * nobody tests.
 */
export const BLENDER_MIN_VERSION: readonly [number, number] = [4, 2]
export const BLENDER_MIN_VERSION_LABEL = `${BLENDER_MIN_VERSION[0]}.${BLENDER_MIN_VERSION[1]}`

/** Where an installation was found, in the order detection tries them. */
export type BlenderSource =
  | 'choice' // picked by the user
  | 'registry' // Windows uninstall entries
  | 'program-files' // Windows default install folders
  | 'steam'
  | 'store' // Microsoft Store app alias
  | 'association' // .blend file association
  | 'path'
  | 'applications' // macOS /Applications, ~/Applications
  | 'spotlight' // macOS
  | 'snap'
  | 'flatpak'
  | 'common' // other well-known folders

export interface BlenderInstall extends ProgramInstall {
  source: BlenderSource
}

/** Blender's entry in Connections (see `ProgramStatus`). */
export type BlenderStatus = ProgramStatus

/** Engine tool names (as the agent sees them). */
export const BLENDER_TOOL = 'mcp__engine__run_blender'
export const BLENDER_REFERENCE_TOOL = 'mcp__engine__blender_reference'

export function isBlenderTool(name: string): boolean {
  return name === BLENDER_TOOL
}

/** Scripts live next to what they make: `assets/models/sword.blender.py` makes `assets/models/sword.glb`. */
export const BLENDER_SCRIPT_SUFFIX = '.blender.py'

/** "assets/models/sword.blender.py" -> "sword". */
export function blenderScriptStem(path: string): string {
  const file = path.replace(/\\/g, '/').split('/').pop() ?? path
  return file.toLowerCase().endsWith(BLENDER_SCRIPT_SUFFIX) ? file.slice(0, -BLENDER_SCRIPT_SUFFIX.length) : file.replace(/\.py$/i, '')
}

/** Chat row title: "Blender · Make sword.glb", from the call's purpose or its script. */
export function blenderToolTitle(input: unknown): string {
  const p = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const purpose = typeof p.purpose === 'string' ? p.purpose.trim().replace(/\s+/g, ' ') : ''
  if (purpose) return `Blender · ${purpose.charAt(0).toUpperCase()}${purpose.slice(1)}`.slice(0, 120)
  const script = typeof p.script_path === 'string' ? p.script_path : ''
  return script ? `Blender · Make ${blenderScriptStem(script)}.glb` : 'Blender · Run script'
}

/** `run_blender` input, as the agent sends it. */
export interface BlenderRunParams {
  purpose: string
  script_path: string
  script?: string
  open?: string
  imports?: string[]
  timeout_seconds?: number
  previews?: boolean
}

/**
 * Engine RPC methods (main process): the agent tool's path without an agent,
 * for development automation and tests. `previews` are temporary PNG files.
 */
export interface BlenderRpcMethods {
  'blender.run': {
    params: BlenderRunParams
    result: {
      ok: boolean
      /** Exactly the text the agent gets. */
      text: string
      previews: string[]
      files: { created: string[]; replaced: string[]; removed: string[]; unexpected: string[] }
      timing: { totalMs: number; startupMs: number | null; scriptMs: number | null; previewMs: number | null }
    }
  }
  'blender.status': { params: { check?: boolean }; result: ProgramStatus }
}
