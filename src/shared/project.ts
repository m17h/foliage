/**
 * Project model shared by the main process and the renderer.
 *
 * A project is a plain folder. It is identified by a manifest file at its
 * root; everything else (scenes, assets, game code in any language) lives
 * alongside it as ordinary files that agents can read and edit.
 */
import { z } from 'zod'
import { formatField, LEGACY } from './naming'
import type { SceneDoc } from './scene'

export const PROJECT_FORMAT = 'foliage.project'
export const PROJECT_VERSION = 1
export const PROJECT_MANIFEST_FILE = 'foliage.project.json'
/** The engine's own folder in a project: the engine reference, Blender run records. Not part of the game. */
export const PROJECT_DATA_DIR = '.foliage'
/** Manifest names a project folder is recognized by, the current one first (projects made before the rename to Foliage have the second until opened). */
export const PROJECT_MANIFEST_FILES = [PROJECT_MANIFEST_FILE, LEGACY.manifestFile] as const
/** Engine folder names, the current one first. */
export const PROJECT_DATA_DIRS = [PROJECT_DATA_DIR, LEGACY.projectDataDir] as const

export const ProjectManifestSchema = z.object({
  format: formatField(PROJECT_FORMAT),
  version: z.literal(PROJECT_VERSION).default(PROJECT_VERSION),
  name: z.string().min(1),
  /** Project-relative path (forward slashes) of the scene opened by default. */
  mainScene: z.string().min(1).default('scenes/main.scene.json'),
  /** The game's own id, made at its first export: exported games keep their saved progress under it (main/export/game-id.ts). */
  gameId: z.string().regex(/^[a-z0-9-]{6,64}$/).optional().catch(undefined),
  /** How many project upgrades it has had (shared/project-upgrades.ts; missing: made before them). */
  upgrades: z.number().int().min(0).optional().catch(undefined),
})
export type ProjectManifest = z.infer<typeof ProjectManifestSchema>
/** What a game id looks like ("g-" and 32 hex digits when made by Foliage). */
export const GAME_ID_PATTERN = /^[a-z0-9-]{6,64}$/

export interface ProjectInfo {
  /** Absolute path of the project folder. */
  path: string
  name: string
  manifest: ProjectManifest
  /** Said to the person once as it opens (an older game kept as it was: main/project/upgrade.ts). */
  notice?: string
}

export interface RecentProject {
  path: string
  name: string
  /** Epoch milliseconds. */
  lastOpened: number
  /** False when the folder (or its manifest) no longer exists. */
  exists: boolean
}

/** Bare starting points for a new game: the project set up for a 3D or a 2D game, with no content yet. */
export const PROJECT_TEMPLATES = ['3d', '2d'] as const
export type ProjectTemplate = (typeof PROJECT_TEMPLATES)[number]

export interface CreateProjectOptions {
  name: string
  /** Absolute path of the folder the project folder is created in. */
  parentDir: string
  template: ProjectTemplate
}

export interface FileNode {
  name: string
  /** Project-relative path with forward slashes. */
  path: string
  kind: 'file' | 'directory'
  /** Lower-case extension without the dot ("png"); empty for directories. */
  ext: string
  /** Bytes; 0 for directories. */
  size: number
  /** Present for directories. Directories first, then files, both A-Z. */
  children?: FileNode[]
}

export type SceneReadResult =
  /** `text` is the exact file content the document was parsed from. */
  | { ok: true; doc: SceneDoc; text: string }
  /** `text` is null when the file could not be read at all. */
  | { ok: false; error: string; text: string | null }

export interface FileChangeEvent {
  /** Project-relative path with forward slashes. */
  path: string
  kind: 'added' | 'changed' | 'removed'
  isDirectory: boolean
}

/** How much one import (Import…, or files dragged in from the file manager) may bring in. */
export const IMPORT_LIMITS = {
  maxFiles: 200,
  /** One file. */
  maxFileBytes: 200 * 1024 * 1024,
  /** All files of one import together. */
  maxTotalBytes: 1024 * 1024 * 1024,
} as const

/** What happened to one file of an import. */
export type ImportFileResult =
  /** `path`: project-relative path of the copy (or of the file itself when it was already in the project). */
  | { source: string; name: string; ok: true; path: string; alreadyInProject?: boolean }
  | { source: string; name: string; ok: false; error: string }

export interface ImportResult {
  /** Project-relative folder the files were copied into. */
  folder: string
  /** One entry per requested file, in order. */
  files: ImportFileResult[]
}

/** Result type for operations that can fail with a user-presentable message. */
/** A file to make in the project: its text, its bytes, or a copy of another project file. */
export interface NewProjectFile {
  path: string
  from?: string
  text?: string
  base64?: string
}

/** What was made: the files, and the folders that were not there before (project-relative). */
export interface MadeFiles {
  files: string[]
  folders: string[]
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

/** An existing text file as it was when the editor opened it. */
export interface FileVersion {
  projectPath: string
  text: string
}

export type FileWriteResult = Result<null> & { conflict?: true }
