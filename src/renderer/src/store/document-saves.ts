/**
 * Files the editor writes when it saves a document in the background, after
 * the steps that changed it: a tile map's chunks and pack, a terrain's tiles,
 * the image a pixel file exports. Those writes carry no stamp (no AI call is
 * running then), so the savers say which document each file belongs to, and
 * the file counts as changed by whoever changed the document
 * (store/turn-edits.ts: "Undo Claude's changes" then restores the document and
 * these files together).
 */

import { documentOfFile } from '@shared/document-files'

type Listener = (document: string, file: string) => void

const listeners = new Set<Listener>()

/** `file` is being written as part of saving `document` (project-relative paths). */
export function noteDocumentSave(document: string, file: string): void {
  for (const listener of listeners) {
    try { listener(document, file) } catch { /* never in the way of a save */ }
  }
}

/** A file of a tile map's or terrain's data folder is being written (shared/document-files.ts): it is its document's. */
export function noteDataFileSave(file: string): void {
  const document = documentOfFile(file)
  if (document) noteDocumentSave(document, file)
}

/** Calls `listener` for every such file. Returns a function that stops it. */
export function observeDocumentSaves(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
