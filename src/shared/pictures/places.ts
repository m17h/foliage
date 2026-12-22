/** Where a draw script may mean by a path: from the project's folder, or beside the script (`base`: its folder). Outside the project: nothing. */
export function placesOf(path: string, base: string): string[] {
  const clean = path.replaceAll('\\', '/')
  const near = join(base, clean)
  const from = join('', clean.replace(/^\/+/, ''))
  const places = clean.startsWith('/') ? [from] : /^\.\.?\//.test(clean) ? [near, from] : [from, near]
  return [...new Set(places.filter((p): p is string => !!p))]
}

function join(base: string, path: string): string | null {
  const out: string[] = base.split('/').filter(Boolean)
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!out.length) return null
      out.pop()
    } else if (part && part !== '.') out.push(part)
  }
  return out.join('/')
}
