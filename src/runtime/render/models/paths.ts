/** Project-relative paths of model files and the files they refer to (same rules as sprite sheets). */

/** Normalizes a project-relative path (forward slashes, no `.` or `..` parts). Null when it leaves the project. */
export function normalizePath(path: string): string | null {
  const out: string[] = []
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (out.length === 0) return null
      out.pop()
    } else out.push(part)
  }
  return out.join('/')
}

/** A path relative to the folder of `from` (a project-relative file path). Null when it leaves the project. */
export function resolveRelative(from: string, relativePath: string): string | null {
  const slash = from.lastIndexOf('/')
  const folder = slash >= 0 ? from.slice(0, slash + 1) : ''
  if (relativePath.startsWith('/')) return normalizePath(relativePath)
  return normalizePath(folder + relativePath)
}

/** "assets/Hero Knight.glb" -> "Hero Knight". */
export function modelNameFromPath(path: string): string {
  const file = path.replace(/\\/g, '/').split('/').pop() ?? path
  return file.replace(/\.(glb|gltf)$/i, '').trim() || 'Model'
}
