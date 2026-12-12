/** Read-only comparisons. No absolute paths, source documents or restore tokens cross the bridge. */
import type { Transform } from './scene'
import type { AgentRestoreConflict } from './agent'
import type { MergePart, PartChange, PartGroup } from './experiments/merge'

export interface ReplyField {
  /** Exact values for a reversible property. Display strings may be clipped. */
  choice?: import('./reply-choices').ReplyChoice
  label: string
  before: string
  after: string
  /** Only present when this field changed again. */
  current?: string
}

export interface ReplyPart extends Pick<MergePart, 'kind' | 'key' | 'title' | 'change' | 'words'> {
  later: boolean
  fields: ReplyField[]
  /** Root-to-object chain for marking a removed object's former position. */
  former?: Transform[]
  omitted: number
}

export interface ReplyFile {
  loadedInPlay?: boolean
  path: string
  group: PartGroup
  change: PartChange
  /** null when the current version cannot be read safely. */
  later: boolean | null
  conflict?: AgentRestoreConflict['reason']
  parts: ReplyPart[]
  omitted: number
  /** Why only a summary is available for this file. */
  note?: string
  /** SHA-256 of the current scene at review time. */
  revision?: string
  /** Exact project paths found in JSON values of other changed files. */
  links?: { path: string; incoming: boolean; when: 'before' | 'after' | 'both' }[]
  /** Small raster previews, encoded as data URLs. */
  views?: { before: string; after: string }
  images?: { before?: string; after?: string; current?: string }
}

export interface ReplyReview {
  files: ReplyFile[]
  /** Number of additional files beyond the review limit. */
  omitted: number
}
