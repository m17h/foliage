import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { isRendered } from '@shared/program/any'
import { readSongRender } from './song-cache'

const demos = join(process.cwd(), 'src/demos')

it.each(readdirSync(demos))('%s comes with its music as it is written now (else: npm run demo-music)', async (demo) => {
  const root = join(demos, demo)
  const heard = readdirSync(root, { recursive: true }).map((p) => String(p).replaceAll('\\', '/')).filter((p) => /\.(?:song|sound)\.json$/.test(p) && isRendered(p, JSON.parse(readFileSync(join(root, p), 'utf8'))))
  for (const path of heard) expect(await readSongRender(root, path), path).toMatchObject({ fresh: true })
})
