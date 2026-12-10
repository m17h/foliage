/**
 * Pictures of characters wearing gear, every facing and animation (for judging by eye, not a check):
 *
 *   node scripts/make-gear-demo.mjs <project> --ranger
 *   GEAR_BENCH=<project> npx vitest run src/shared/gear/gear-bench.test.ts
 *
 * writes .shots/gear-bench/<character>-<animation>.png (rows: facings; columns: frames).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, it } from 'vitest'
import { RigComposer } from '../rig/compose'
import { contactSheet, type ContactFrame } from '../rig/contact'
import { loadRig } from '../rig/load'
import { decodePng, encodePng } from '../pixel/png'
import { animationForView, mirrorImage, rigForView, rigViews, viewSource } from '../rig/views'
import { rigOrigin, type RigSource, type RigView } from '../rig/format'
import { colorSwaps, loadLook } from './look'
import { wearGear, type WornItem } from './wear'

const project = process.env.GEAR_BENCH ? resolve(process.env.GEAR_BENCH) : ''
const out = resolve(__dirname, '../../../.shots/gear-bench')

const io = {
  readText: async (p: string) => readFileSync(join(project, p), 'utf8'),
  readImage: async (p: string) => decodePng(readFileSync(join(project, p))),
}

async function bench(character: string, gear: Record<string, string>, hints: Record<string, string>, mounts?: Record<string, unknown>) {
  const loaded = await loadRig(character, io)
  const rig = mounts ? { ...loaded.rig, gear: { ...(loaded.rig.gear ?? {}), ...(mounts as NonNullable<typeof loaded.rig.gear>) } } : loaded.rig
  const tables = Object.fromEntries(['weapons', 'armor'].map((t) => [t, JSON.parse(readFileSync(join(project, 'data', `${t}.data.json`), 'utf8'))]))
  const worn: WornItem[] = []
  for (const [slot, ref] of Object.entries(gear)) {
    const [table, id] = ref.split('/')
    const row = tables[table!].rows.find((r: { id: string }) => r.id === id)
    worn.push({ slot, item: ref, look: await loadLook(row.worn || row.picture, io, colorSwaps(row.wornColors)), hint: hints[slot] ?? slot })
  }
  const dressed = wearGear(rig, worn, loaded.lookup)
  const lookup = (s: RigSource) => (typeof s === 'string' ? dressed.images.get(s) : undefined) ?? loaded.lookup(s)
  const composer = new RigComposer(lookup)
  const overrides = { hidden: dressed.hidden }
  const views: (RigView | null)[] = rigViews(rig).length ? rigViews(rig) : [null]
  const name = character.split('/').pop()!.replace('.rig.json', '')
  mkdirSync(out, { recursive: true })
  for (const anim of Object.keys(loaded.animations).filter((n) => !n.includes('@'))) {
    const frames: ContactFrame[] = []
    let columns = 1
    for (const view of views) {
      const vr = view ? rigForView(dressed.rig, view) : dressed.rig
      const a = view ? animationForView(dressed.rig, loaded.animations, anim, view) : loaded.animations[anim]
      if (!a) continue
      const ticks = composer.animationTicks(vr, a, loaded.animations, overrides, { view })
      columns = Math.max(columns, ticks.poses.length)
      ticks.poses.forEach((pose, i) => {
        const c = composer.compose(vr, pose, { normals: false, overrides })
        const flip = view && viewSource(rig, view).mirrored
        frames.push({ image: flip ? mirrorImage(c.color, rigOrigin(rig)[0]) : c.color, label: `${view ?? 'side'} ${i}` })
      })
      // Pad the row.
      while (frames.length % columns) frames.push({ image: frames[0]!.image, label: '' })
    }
    const sheet = contactSheet(frames, { columns, scale: 5, title: `${name} ${anim}: ${Object.values(gear).join(', ')}` })
    writeFileSync(join(out, `${name}-${anim}.png`), encodePng(sheet))
  }
  console.log(name, JSON.stringify(dressed.report, (k, v) => (k === 'mount' ? undefined : v)))
}

describe.skipIf(!project)('gear bench', () => {
  it('draws characters wearing gear', async () => {
    await bench('assets/characters/hero.rig.json', { head: 'armor/iron-helmet', body: 'armor/chain-mail', feet: 'armor/iron-boots', 'main-hand': 'weapons/iron-sword' }, { 'main-hand': 'main-hand' }, { 'main-hand': { on: ['item'], hides: ['item'] } })
    await bench('assets/ranger/ranger.rig.json', { head: 'armor/ranger-helm', body: 'armor/ranger-mail', feet: 'armor/ranger-boots', 'main-hand': 'weapons/great-axe', 'off-hand': 'weapons/round-shield' }, {}, { 'main-hand': { on: ['armFront'], at: [1.5, 6], hides: ['sword', 'swordLeftHand'] }, 'off-hand': { on: ['armBack'], at: [1.5, 5] } })
  }, 120_000)
})
