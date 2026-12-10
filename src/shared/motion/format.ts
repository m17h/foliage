/**
 * File formats of shared motion.
 *
 * 1. The motion sidecar, `<model>.motion.json` next to a model
 *    (`assets/hero.glb` -> `assets/hero.motion.json`): which animation
 *    libraries the model uses and how its bones map. Set once per model, so
 *    every entity showing the model, the baker and the game get the same
 *    clips.
 *
 *      {
 *        "libraries": ["assets/motion/quaternius-ual1.glb"],
 *        "map": { "upperarm_l": "Arm_L" },          // optional: slot -> this model's bone ("" = leave out)
 *        "retarget": { "feet": "ik", "hands": "fk", "hips": "scale" }   // optional
 *      }
 *
 *    A library is any .glb / .gltf with animations (a mesh in it is
 *    ignored). Its own sidecar may map its bones the same way.
 *
 * 2. Motion packs: big clip collections installed once per computer (in the
 *    app's user data, `motion-packs/<id>/`), never copied whole into
 *    projects. A pack folder has `motion-pack.json` (below), its .glb files,
 *    its license text and an `index.json` of clip facts. The editor browses
 *    and previews packs directly; using a clip copies just that clip into
 *    the project's own library file for the pack, `assets/motion/<id>.glb`
 *    (created or extended, never replacing other files), and adds that file
 *    to the model's sidecar. Projects stay self-contained and exportable.
 */
import { z } from 'zod'
import type { ClipFacts } from './facts'

export const MOTION_SIDECAR_SUFFIX = '.motion.json'

export const RetargetSettingsSchema = z.object({
  feet: z.enum(['ik', 'fk']).optional(),
  hands: z.enum(['ik', 'fk']).optional(),
  hips: z.enum(['scale', 'keep']).optional(),
})

export const MotionSidecarSchema = z.object({
  /** Project-relative library files (.glb / .gltf), in priority order (earlier names win). */
  libraries: z.array(z.string().min(1).max(500)).max(64).default([]),
  /** Humanoid slot -> bone of this model ("" leaves the slot out). Only overrides; the rest is automatic. */
  map: z.record(z.string(), z.string().max(200)).default({}),
  retarget: RetargetSettingsSchema.default({}),
  /** Where gear shows on this model: slot -> bone, offset, turn, fits (shared/gear/model.ts, read leniently there). */
  gear: z.record(z.string(), z.unknown()).optional(),
})
export type MotionSidecar = z.infer<typeof MotionSidecarSchema>

/** `assets/hero.glb` -> `assets/hero.motion.json`. */
export function sidecarPathFor(modelPath: string): string {
  return modelPath.replace(/\.(glb|gltf)$/i, '') + MOTION_SIDECAR_SUFFIX
}

/** Parses sidecar text; plain message on errors. */
export function parseSidecar(text: string): { ok: true; sidecar: MotionSidecar } | { ok: false; error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { ok: false, error: `it is not valid JSON (${error instanceof Error ? error.message : String(error)})` }
  }
  const parsed = MotionSidecarSchema.safeParse(raw)
  if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.') || 'file'}: ${i.message}`).join('; ') }
  return { ok: true, sidecar: parsed.data }
}

/** Sidecar text as the editor writes it (stable key order, 2-space JSON). */
export function sidecarText(sidecar: MotionSidecar): string {
  const out: Record<string, unknown> = { libraries: sidecar.libraries }
  if (Object.keys(sidecar.map).length) out.map = Object.fromEntries(Object.entries(sidecar.map).sort(([a], [b]) => a.localeCompare(b)))
  if (Object.keys(sidecar.retarget).length) out.retarget = sidecar.retarget
  if (sidecar.gear && Object.keys(sidecar.gear).length) out.gear = sidecar.gear
  return `${JSON.stringify(out, null, 2)}\n`
}

// --- packs ------------------------------------------------------------------------------------

export const PACK_MANIFEST = 'motion-pack.json'
export const PACK_INDEX = 'index.json'
export const PACK_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/

export const PackManifestSchema = z.object({
  id: z.string().regex(PACK_ID_PATTERN),
  name: z.string().min(1).max(120),
  author: z.string().max(120).default(''),
  /** The author's own page (credits link to it). */
  authorUrl: z.string().max(500).default(''),
  /** License name as stated by the pack ("CC0 1.0 Universal"). */
  license: z.string().max(200).default(''),
  /** Where the license was read (a file of the pack, or a page). */
  licenseSource: z.string().max(500).default(''),
  /** Page the pack comes from. */
  homepage: z.string().max(500).default(''),
  version: z.string().max(60).default(''),
  /** The pack's animation files (relative to the pack folder, no subfolders). */
  files: z.array(z.string().min(1).max(200)).min(1).max(64),
  /** The library file to use for each id-like group name (optional, display). */
  description: z.string().max(1000).default(''),
})
export type PackManifest = z.infer<typeof PackManifestSchema>

export interface PackIndexClip extends ClipFacts {
  /** Pack file the clip is in. */
  file: string
  /** Index of the animation in that file. */
  index: number
}

export interface PackIndex {
  version: 1
  /** Skeleton naming of the pack's files ("Unreal / Quaternius (the engine convention)"). */
  scheme: string
  clips: PackIndexClip[]
}

/** A pack as the editor lists it. */
export interface MotionPackInfo {
  manifest: PackManifest
  /** Comes with the app (pre-installed, read-only): it can't be removed. */
  bundled?: boolean
  /** Total bytes of its files. */
  bytes: number
  clips: number
  /** Clip facts (empty until indexed). */
  index: PackIndex | null
}

/** A pack file name is a plain file name inside the pack (no folders, no `..`). */
export function safePackFile(name: string): boolean {
  return /^[^\\/:*?"<>|\u0000-\u001f]+$/.test(name) && name !== '.' && name !== '..' && !name.startsWith('.') && /\.(glb|gltf)$/i.test(name)
}

/** Reference to a clip of an installed pack, as tools and the browser pass it around: `pack:<id>/<file>#<clip>`. */
export function packClipRef(id: string, file: string, clip: string): string {
  return `pack:${id}/${file}#${clip}`
}

export function parsePackClipRef(ref: string): { id: string; file: string; clip: string } | null {
  const m = /^pack:([a-z0-9][a-z0-9-]{0,63})\/([^#/\\]+)#(.+)$/.exec(ref)
  if (!m || !safePackFile(m[2]!)) return null
  return { id: m[1]!, file: m[2]!, clip: m[3]! }
}

/** The project's library file for a pack: `assets/motion/<id>.glb`. */
export function projectLibraryFor(packId: string): string {
  return `assets/motion/${packId}.glb`
}

/**
 * Where a pack's clips go in a project: its own library file, or, when a
 * different file already has that name (not made from this pack), the
 * first free `assets/motion/<id> 2.glb`, `... 3.glb`.
 */
export function chooseProjectLibrary(packId: string, existing: (path: string) => 'missing' | 'same-pack' | 'other'): string {
  const base = projectLibraryFor(packId)
  for (let n = 1; n < 100; n++) {
    const path = n === 1 ? base : base.replace(/\.glb$/, ` ${n}.glb`)
    const state = existing(path)
    if (state !== 'other') return path
  }
  throw new Error('Too many files named like the motion library; tidy assets/motion first.')
}

/** Adds a library to a sidecar (once, at the end). Returns the same object when nothing changes. */
export function withLibrary(sidecar: MotionSidecar, library: string): MotionSidecar {
  if (sidecar.libraries.includes(library)) return sidecar
  return { ...sidecar, libraries: [...sidecar.libraries, library] }
}
