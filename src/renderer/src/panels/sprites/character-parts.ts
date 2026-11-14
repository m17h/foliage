/**
 * Which images are the parts of a layered character: the files the character
 * editor writes for it, in `<name>-parts/` (or `<name>/`) beside
 * `<name>.rig.json`. Pickers fold them under the character instead of
 * listing every part as an image of its own.
 */
const RIG = /\.rig\.json$/i

/** Map from part image path to the layered character it belongs to. */
export function characterParts(paths: readonly string[]): Map<string, string> {
  const folders = new Map<string, string>()
  for (const path of paths) {
    if (!RIG.test(path)) continue
    const stem = path.replace(RIG, '')
    folders.set(`${stem}-parts/`, path)
    folders.set(`${stem}/`, path)
  }
  const out = new Map<string, string>()
  if (!folders.size) return out
  for (const path of paths) {
    if (RIG.test(path)) continue
    const slash = path.lastIndexOf('/')
    const folder = path.slice(0, slash + 1)
    const rig = folders.get(folder)
    if (rig) out.set(path, rig)
  }
  return out
}
