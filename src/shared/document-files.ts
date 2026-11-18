/**
 * Documents kept in more than one file. A tile map is `level.tilemap.json`
 * plus its cells in the folder beside it (`level.tilemap/0-0.chunk`,
 * `chunks.pack`); a terrain is `island.terrain.json` plus its tiles in
 * `island.terrain/`. The editor saves the folder in the background, after the
 * step that changed it, so a file there belongs to whoever changed the
 * document: "Undo Claude's changes" restores (or leaves) the document and its
 * folder together (main/agent/reply-ledger.ts, store/turn-edits.ts).
 */

const DATA_FOLDER = /^(.+\.(?:tilemap|terrain))\/[^/].*$/i

/** The document a file of a data folder belongs to (`a/x.tilemap/1-0.chunk` -> `a/x.tilemap.json`); null for any other file. */
export function documentOfFile(path: string): string | null {
  const match = DATA_FOLDER.exec(path.replaceAll('\\', '/'))
  return match ? `${match[1]}.json` : null
}
