/**
 * Small line diff for rendering agent edits. Uses an LCS table when the input
 * is small enough and falls back to "all removed, then all added" otherwise,
 * so a huge edit can never stall a frame.
 */

export type DiffLine = { type: 'same' | 'add' | 'del'; text: string }

export interface DiffResult {
  lines: DiffLine[]
  added: number
  removed: number
}

/** Above this many LCS cells the diff degrades to a plain replace. */
const MAX_CELLS = 160_000

function splitLines(text: string): string[] {
  if (!text) return []
  const lines = text.split(/\r?\n/)
  // A trailing newline does not make an extra empty line.
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

export function diffLines(before: string, after: string): DiffResult {
  const a = splitLines(before)
  const b = splitLines(after)

  // Trim the common prefix and suffix first; most edits touch a few lines.
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }

  const head: DiffLine[] = a.slice(0, start).map((text) => ({ type: 'same', text }))
  const tail: DiffLine[] = a.slice(endA).map((text) => ({ type: 'same', text }))
  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const middle: DiffLine[] = []

  const n = midA.length
  const m = midB.length
  if (n * m <= MAX_CELLS) {
    // lcs[i][j] = LCS length of midA[i:] and midB[j:]
    const width = m + 1
    const lcs = new Uint32Array((n + 1) * width)
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * width + j] =
          midA[i] === midB[j]
            ? lcs[(i + 1) * width + j + 1]! + 1
            : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!)
      }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        middle.push({ type: 'same', text: midA[i]! })
        i++
        j++
      } else if (lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!) {
        middle.push({ type: 'del', text: midA[i++]! })
      } else {
        middle.push({ type: 'add', text: midB[j++]! })
      }
    }
    while (i < n) middle.push({ type: 'del', text: midA[i++]! })
    while (j < m) middle.push({ type: 'add', text: midB[j++]! })
  } else {
    for (const text of midA) middle.push({ type: 'del', text })
    for (const text of midB) middle.push({ type: 'add', text })
  }

  const lines = [...head, ...middle, ...tail]
  let added = 0
  let removed = 0
  for (const line of lines) {
    if (line.type === 'add') added++
    else if (line.type === 'del') removed++
  }
  return { lines, added, removed }
}

export type DiffRow = DiffLine | { type: 'gap'; count: number }

/** Collapses long unchanged runs, keeping `context` lines around each change. */
export function withContext(lines: DiffLine[], context = 3): DiffRow[] {
  const keep = new Uint8Array(lines.length)
  lines.forEach((line, index) => {
    if (line.type === 'same') return
    for (let k = Math.max(0, index - context); k <= Math.min(lines.length - 1, index + context); k++) keep[k] = 1
  })
  const rows: DiffRow[] = []
  let skipped = 0
  lines.forEach((line, index) => {
    if (keep[index]) {
      if (skipped) rows.push({ type: 'gap', count: skipped })
      skipped = 0
      rows.push(line)
    } else {
      skipped++
    }
  })
  if (skipped) rows.push({ type: 'gap', count: skipped })
  return rows
}
