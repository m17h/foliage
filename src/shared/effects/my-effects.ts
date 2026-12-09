/**
 * My effects between the editor and the main process (src/main/my-effects):
 * the person's own effects, kept in the app's data and offered in every
 * project's effect picker. Requests and answers of the `myEffects:*` IPC
 * channels; the saved effects themselves are effect packages
 * (./package.ts).
 */
import type { MyEffectInfo } from './package'

export type { MyEffectInfo } from './package'

/** Another saved effect has the same name: ask (answer with it), replace it, or keep both ("<name> 2"). */
export type MyEffectClash = 'ask' | 'replace' | 'keep-both'

export interface MyEffectSaveRequest {
  /** `builtin:<id>` or a project `*.effect.json`. */
  ref: string
  /** A still of it (PNG as base64 or a data URL). */
  thumbnail?: string | null
  onClash?: MyEffectClash
}

export type MyEffectSaveResult =
  | { saved: MyEffectInfo; replaced: boolean; /** Files it names that could not be read (left out). */ missing: string[] }
  | { clash: MyEffectInfo }

export interface MyEffectUseResult {
  /** The effect's path in the project now. */
  path: string
  /** It was in the project already (the same effect, used before). */
  reused: boolean
  name: string
}

export interface MyEffectExportRequest {
  /** A project effect or a built-in... */
  ref?: string
  /** ...or one of my effects. */
  id?: string
  thumbnail?: string | null
  /** Automation only: write here without asking. */
  to?: string
}

export interface MyEffectImportRequest {
  /** The `.effect` file (none: the person picks one). */
  path?: string | null
  into: 'mine' | 'project'
  onClash?: MyEffectClash
}

export type MyEffectImportResult =
  | { into: 'project'; path: string; reused: boolean; name: string; file: string }
  | { into: 'mine'; saved: MyEffectInfo; replaced: boolean; file: string }
  | { into: 'mine'; clash: MyEffectInfo; file: string }

export interface MyEffectPreview {
  effect: Record<string, unknown>
  files: { path: string; bytes: Uint8Array }[]
}
