/** What the sheet editor's panels can read and do. Built once per render by `SheetEditor`. */
import type { FrameRect } from '@shared/sprite'
import type { AlphaMask } from '../sheet-analysis'
import type { SheetDraft } from '../sheet-model'
import type { LoadedImage } from '../sprite-assets'

export interface EditorApi {
  draft: SheetDraft
  image: LoadedImage
  mask: AlphaMask | null
  frames: FrameRect[]
  empty: boolean[] | null
  columns: number
  rows: number
  sheetPath: string
  imagePath: string
  /** One undo step. */
  edit(label: string, update: (draft: SheetDraft) => SheetDraft): void
  /** A continuous edit (dragging, scrubbing): `begin`, any number of `live`, then `end`. */
  begin(): void
  live(update: (draft: SheetDraft) => SheetDraft): void
  end(label: string): void
  activeAnimation: string | null
  setActiveAnimation(name: string | null): void
  selection: readonly number[]
  setSelection(indices: number[]): void
  recording: boolean
  setRecording(on: boolean): void
}
