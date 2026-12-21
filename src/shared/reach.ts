/**
 * What a person can't change by hand yet, and the shortest way to fix it
 * (docs/design/2026-12-21-editability.md). The running game reports what it
 * sees (runtime/reach.ts), the editor adds the scene and the number tables
 * in the project's code, and this words the findings: once for the person
 * (the Objects panel), once for the agent (play_game's report).
 *
 * A false alarm is worse than a miss: every rule needs evidence from the
 * game itself, and anything unsure stays quiet.
 */
import type { SpawnOrigin } from './play'

/** A design game code draws that no object accounts for. */
export interface ReachThing {
  origin: SpawnOrigin
  count: number
  /** Drawn parts of the biggest one. */
  parts: number
  /** Names the code gave them, when it did. */
  names: string[]
  /** The object it is attached to; null: loose in the scene (and moving). */
  on: { id: string; name: string; camera: boolean } | null
}

/** UI a person can't take apart: texts painted on a canvas, or a whole page built by code. */
export interface ReachUi {
  kind: 'canvas' | 'page'
  by: string | null
  file: string | null
  pieces: number
  texts: string[]
}

/** What the running game tells. `places`: where things made by code first stood. */
export interface ReachFacts {
  things: ReachThing[]
  ui: ReachUi[]
  places: { file: string; at: [number, number, number] }[]
}

/** A list of positions written in code (main/live-numbers/tables.ts). */
export interface NumberTable {
  file: string
  line: number
  name: string
  rows: number[][]
}

/** A scene object whose one model holds many separate things. */
export interface ReachLevel {
  entityId: string
  name: string
  file: string
  things: number
}

export type ReachKind = 'level' | 'things' | 'held' | 'ui' | 'places'

export interface ReachFinding {
  /** Stays the same while the problem does. */
  key: string
  kind: ReachKind
  /** What the person can't do, in plain words. */
  title: string
  /** One more plain sentence: why. */
  why: string
  /** File and line, or null. */
  where: string | null
  /** The object it is about (or that makes it), when there is one. */
  entityId: string | null
  /** The most direct fix, for an agent. */
  fix: string
  /** The request a person can send to the AI. */
  ask: string
}

const quoted = (texts: readonly string[], most = 3) => texts.slice(0, most).map((t) => `“${t.length > 24 ? `${t.slice(0, 23)}…` : t}”`).join(', ')
const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : `${n} ${many}`)

/** Rows of a table that are where something stood: [x, z], [x, y] or [x, y, z], with the second axis either way round. */
export function matchedRows(rows: readonly number[][], places: readonly (readonly [number, number, number])[]): number {
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.3
  let most = 0
  const readings: ((r: number[], p: readonly [number, number, number]) => boolean)[] = [
    (r, p) => near(r[0]!, p[0]) && near(r[1]!, p[2]),
    (r, p) => near(r[0]!, p[0]) && near(r[1]!, p[1]),
    (r, p) => near(r[0]!, p[0]) && near(-r[1]!, p[2]),
    (r, p) => r.length > 2 && near(r[0]!, p[0]) && near(r[1]!, p[1]) && near(r[2]!, p[2]),
    // [x, z, turn or size] reads as [x, z] above; [x, height, z] here.
    (r, p) => r.length > 2 && near(r[0]!, p[0]) && near(r[2]!, p[2]),
  ]
  for (const reads of readings) {
    const free = places.map(() => true)
    let n = 0
    for (const row of rows) {
      const at = places.findIndex((p, i) => free[i] && reads(row, p))
      if (at < 0) continue
      free[at] = false
      n++
    }
    most = Math.max(most, n)
  }
  return most
}

/** The table really is where things were put: spread out like a level, and several of its rows were used. */
function isPlaces(table: NumberTable, places: readonly (readonly [number, number, number])[]): boolean {
  const { rows } = table
  if (rows.length < 4 || new Set(rows.map((r) => r.join())).size < rows.length * 0.8) return false
  // Small whole numbers from the origin are shapes and grids, not places.
  if (Math.max(...rows.flat().map(Math.abs)) < 5) return false
  const used = matchedRows(rows, places)
  return used >= 3 && (used >= rows.length * 0.5 || used >= 6)
}

export interface ReachEvidence {
  facts: ReachFacts | null
  levels: readonly ReachLevel[]
  tables: readonly NumberTable[]
  /** Where each thing's code is ("behaviors/Strike.ts:45"), in the order of `facts.things`. */
  code: readonly (string | null)[]
}

/** The findings, the most limiting first. */
export function reachFindings({ facts, levels, tables, code }: ReachEvidence): ReachFinding[] {
  const out: ReachFinding[] = []
  for (const l of levels) {
    out.push({
      key: `level:${l.entityId}:${l.file}`,
      kind: 'level',
      title: `You can’t move the separate things in “${l.name}”`,
      why: `About ${l.things} things that stand apart are one single model.`,
      where: l.file,
      entityId: l.entityId,
      fix: `place_objects {"arrange": {"ids": ["${l.entityId}"], "do": "split"}} makes each one an object where it stands (one undo step); then name the ones that matter`,
      ask: `Split “${l.name}” into separate objects so I can move, change or remove each thing by hand, and give them clear names. It should look and play the same.`,
    })
  }

  // One finding per maker (and per object it builds on): the same code reached by two paths is one thing to fix.
  const made = new Map<string, { thing: ReachThing; code: string | null }>()
  facts?.things.forEach((thing, i) => {
    const key = `${thing.origin.by?.source ?? ''}|${thing.on?.id ?? ''}`
    const same = made.get(key)
    if (same) {
      same.thing = { ...same.thing, count: same.thing.count + thing.count, parts: Math.max(same.thing.parts, thing.parts), names: [...new Set([...same.thing.names, ...thing.names])] }
    } else made.set(key, { thing, code: code[i] ?? null })
  })
  for (const [key, { thing, code: at }] of made) {
    const by = thing.origin.by
    const maker = by ? `the ${by.behavior} behavior` : 'the game’s code'
    const names = thing.names.length ? ` (${quoted(thing.names)})` : ''
    if (thing.on) {
      const place = thing.on.camera ? 'what the camera holds' : `what is attached to “${thing.on.name}”`
      out.push({
        key: `held:${key}`,
        kind: 'held',
        title: `You can’t select or change ${place}${names}`,
        why: `It is drawn piece by piece in the code of ${maker} while the game runs.`,
        where: at,
        entityId: thing.on.id,
        fix: `make it a model or an object under "${thing.on.id}" in the scene, and let the code move and show that`,
        ask: `Make ${place} real objects I can select and change by hand, instead of drawing it in code. It should look and play the same.`,
      })
      continue
    }
    out.push({
      key: `things:${key}`,
      kind: 'things',
      title: thing.count === 1 ? `You can’t select or change a moving thing${names}` : `You can’t select or change ${thing.count} moving things${names}`,
      why: `${thing.count === 1 ? 'It is' : 'They are'} built in the code of ${maker} while the game runs.`,
      where: at,
      entityId: by?.entityId ?? null,
      fix: `make the design a reusable object (assets/objects/<name>.object.json: Shapes, a model, or a behavior that builds the look under entity.object3D, with its stats as parameters) and game.spawn that file instead of scene.add`,
      ask: `The moving things that ${maker} builds in code${names}: make them reusable objects, so I can select them, change how they look and their numbers, and place more by hand. They should look and play the same.`,
    })
  }

  for (const ui of facts?.ui ?? []) {
    const texts = ui.texts.length ? ` (${quoted(ui.texts)})` : ''
    out.push({
      key: `ui:${ui.kind}:${ui.file ?? ''}`,
      kind: 'ui',
      title: `You can’t change the texts and bars on the screen one by one${texts}`,
      why: ui.kind === 'canvas' ? 'They are painted as one picture by code.' : 'They are one block made by code.',
      where: ui.file,
      entityId: null,
      fix: `move them into a UI file (ui/<name>.ui.json, engine_reference("ui")) and let the code only set their values; a canvas is right for what a UI file can't draw (a radar, a crosshair)`,
      ask: `Move the texts and bars on the screen into a UI file, so I can click each one and change its place, size, color and words. It should look and work the same.`,
    })
  }

  const byFile = new Map<string, [number, number, number][]>()
  for (const p of facts?.places ?? []) byFile.set(p.file, [...(byFile.get(p.file) ?? []), p.at])
  const all = [...byFile.values()].flat()
  for (const table of tables) {
    if (!isPlaces(table, byFile.get(table.file) ?? all)) continue
    out.push({
      key: `places:${table.file}:${table.name}`,
      kind: 'places',
      title: `You can’t move the ${plural(table.rows.length, 'place', 'places')} where things appear`,
      why: `They are a list of numbers in the code (${table.name}).`,
      where: `${table.file}:${table.line}`,
      entityId: null,
      fix: `put an object at each place (a Spawner, or empty objects with one tag that the code reads with game.findByTag)`,
      ask: `Put the places where things appear (the list ${table.name} in ${table.file}) into the scene as objects I can drag around. The game should play the same.`,
    })
  }
  return out.slice(0, 8)
}

/** The findings as an agent reads them in play_game's report; null when there is nothing to say. */
export function reachText(findings: readonly Pick<ReachFinding, 'title' | 'why' | 'where' | 'fix'>[]): string | null {
  if (!findings.length) return null
  return [
    "out of the person's reach (it plays fine; fix what they would want to change by hand, leave what code should own):",
    ...findings.map((f) => `  ${f.title.replace(/^You can’t/, 'They can’t')}. ${f.why}${f.where ? ` [${f.where}]` : ''} Fix: ${f.fix}.`),
  ].join('\n')
}
