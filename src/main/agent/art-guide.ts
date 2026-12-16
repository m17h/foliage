/** Project data for this turn, including when an experiment runs off-screen.
 * Never inherit the guide from the open editor or a previous conversation. */
import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'
import { GUIDE_FILE, parseGuide, worldColors, type ArtGuide } from '../../shared/art-guide'
import { PALETTE_FILE, parsePalette } from '../../shared/kit2d/palette'

export type GuideContext = ArtGuide & { worldColors?: Record<string, string> }

/** Both known files are direct children of art/. Bound the read, check file
 * identity after opening and skip links and other special files. */
export async function readSmall(path: string, limit = 32 * 1024): Promise<string | null> {
  const info = await lstat(path)
  if (!info.isFile() || info.size > limit) return null
  const file = await open(path, 'r')
  try {
    const now = await file.stat()
    if (!now.isFile() || now.ino !== info.ino || now.dev !== info.dev || now.size !== info.size) return null
    const bytes = Buffer.alloc(info.size + 1)
    const { bytesRead } = await file.read(bytes)
    return bytesRead === info.size ? bytes.subarray(0, bytesRead).toString('utf8') : null
  } finally {
    await file.close()
  }
}

export async function readGuideContext(project: string): Promise<GuideContext | undefined> {
  try {
    if (!(await lstat(join(project, 'art'))).isDirectory()) return
    const guide = parseGuide(await readSmall(join(project, GUIDE_FILE)))
    if (!Object.keys(guide).length) return
    const text = await readSmall(join(project, PALETTE_FILE)).catch(() => null)
    if (text) {
      try {
        const palette = parsePalette(JSON.parse(text)).doc
        if (palette) return { ...guide, worldColors: worldColors(palette) }
      } catch { /* A damaged palette should not hide the guide. */ }
    }
    return guide
  } catch { return undefined }
}
