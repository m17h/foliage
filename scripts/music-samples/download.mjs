/** Fetches the recordings named in sources.mjs into a folder: node scripts/music-samples/download.mjs <folder> */
import fs from 'node:fs/promises'
import path from 'node:path'
import { SETS } from './sources.mjs'

const [folder] = process.argv.slice(2)
if (!folder) throw new Error('Say which folder to download to.')
/** Only the start of long files is needed (a piano note rings for half a minute). */
const MOST = 4_500_000

const jobs = new Map()
for (const { zones } of Object.values(SETS)) for (const zone of zones) jobs.set(`${zone.repo}/${zone.path}`, zone)
const queue = [...jobs.values()]
let failed = 0
async function work() {
  for (let zone = queue.shift(); zone; zone = queue.shift()) {
    const file = path.join(folder, zone.repo, zone.path)
    if (await fs.stat(file).catch(() => null)) continue
    const url = `https://raw.githubusercontent.com/sgossner/${zone.repo}/master/${zone.path.split('/').map(encodeURIComponent).join('/')}`
    let data = null
    for (let attempt = 0; attempt < 4 && !data; attempt++) {
      const answer = await fetch(url, { headers: { Range: `bytes=0-${MOST - 1}` } }).catch(() => null)
      if (answer?.ok) data = Buffer.from(await answer.arrayBuffer().catch(() => new ArrayBuffer(0)))
      if (!data?.length) {
        data = null
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
      }
    }
    if (!data || data.toString('latin1', 0, 4) !== 'RIFF') {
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
