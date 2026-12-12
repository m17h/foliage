import { posix } from 'node:path'

/** Link only exact file paths, never guess dependencies from a substring. */
export function references(source: string, text: string | null, candidates: Set<string>): Set<string> {
  const result = new Set<string>()
  if (!text) return result
  let root: unknown
  try { root = JSON.parse(text) } catch { return result }
  return referencedPaths(source, root, candidates)
}

export function referencedPaths(source: string, root: unknown, candidates: ReadonlySet<string>): Set<string> {
  const result = new Set<string>()
  // Sheet image and Pixel Studio export paths are local to the document.
  const sibling = /\.(?:sprite|pixel)\.json$/i.test(source)
  const stack = [root]
  while (stack.length) {
    const value = stack.pop()
    if (typeof value === 'string') {
      if (value.length > 2000 || !/\.[a-z0-9]{1,12}$/i.test(value)) continue
      const path = sibling ? posix.join(posix.dirname(source), value) : value.replace(/^\.\//, '')
      if (candidates.has(path)) result.add(path)
    } else if (value && typeof value === 'object') {
      for (const child of Object.values(value)) stack.push(child)
    }
  }
  return result
}
