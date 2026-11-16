/**
 * The chunk pack: every chunk file of a map in one text file
 * (`<map>.tilemap/chunks.pack`), so a game loads a map with one request
 * instead of hundreds. The editor rewrites it after a pause in editing and
 * before Play; chunk files stay the source of truth.
 *
 *   foliage.tilemap-pack 1
 *   #3-4.chunk
 *   <the chunk file's text>
 *   #4-4.chunk
 *   ...
 */
export const PACK_NAME = 'chunks.pack'
const HEADER = 'foliage.tilemap-pack 1'

export function encodePack(chunks: ReadonlyMap<string, string>): string {
  const parts = [HEADER]
  for (const [name, text] of [...chunks].sort((a, b) => a[0].localeCompare(b[0]))) parts.push('#' + name, text.endsWith('\n') ? text.slice(0, -1) : text)
  return parts.join('\n') + '\n'
}

/** Chunk file name -> text. Throws when it is not a pack. */
export function decodePack(text: string): Map<string, string> {
  const lines = text.split(/\r?\n/)
  if (lines[0]?.trim() !== HEADER) throw new Error('not a tilemap pack')
  const out = new Map<string, string>()
  let name: string | null = null
  let body: string[] = []
  const flush = () => {
    if (name) out.set(name, body.join('\n') + '\n')
  }
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!
    if (line.startsWith('#')) {
      flush()
      name = line.slice(1).trim()
      body = []
    } else if (name) body.push(line)
  }
  flush()
  for (const [k, v] of out) out.set(k, v.replace(/\n+$/, '\n'))
  return out
}
