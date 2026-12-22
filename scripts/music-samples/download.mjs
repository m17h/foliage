/** Fetches the recordings named in sources.mjs into a folder: node scripts/music-samples/download.mjs <folder> */
import fs from 'node:fs/promises'
import path from 'node:path'
import { REPOS, SETS } from './sources.mjs'

const [folder] = process.argv.slice(2)
if (!folder) throw new Error('Say which folder to download to.')
/** Only the start of long files is needed (a piano note rings for half a minute). */
const MOST = 4_500_000

const jobs = new Map()
const only = process.argv[3]?.split(",")
for (const [name, { zones }] of Object.entries(SETS)) if (!only || only.includes(name)) for (const zone of zones) for (const { path: file } of [zone, ...(zone.mics ?? [])]) jobs.set(`${zone.repo}/${file}`, { repo: zone.repo, path: file })
const queue = [...jobs.values()]
let failed = 0
async function work() {
  for (let zone = queue.shift(); zone; zone = queue.shift()) {
    const file = path.join(folder, zone.repo, zone.path)
    if (await fs.stat(file).catch(() => null)) continue
    const url = `https://raw.githubusercontent.com/${REPOS[zone.repo]}/${zone.path.split('/').map(encodeURIComponent).join('/')}`
    let data = null
    for (let attempt = 0; attempt < 4 && !data; attempt++) {
      const answer = await fetch(url, zone.path.endsWith('.flac') ? {} : { headers: { Range: `bytes=0-${MOST - 1}` } }).catch(() => null)
      if (answer?.ok) data = Buffer.from(await answer.arrayBuffer().catch(() => new ArrayBuffer(0)))
      if (!data?.length) {
        data = null
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
      }
    }
    if (!data || !['RIFF', 'fLaC'].includes(data.toString('latin1', 0, 4))) {
      failed++
      console.log('failed:', url)
      continue
    }
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, data)
  }
}
await Promise.all(Array.from({ length: 8 }, work))
console.log(`${jobs.size - failed} of ${jobs.size} recordings are in ${folder}`)
process.exitCode = failed ? 1 : 0
