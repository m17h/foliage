/**
 * The A/B live benchmark's pure parts (scripts/live-bench.mjs runs it): reading a plain Claude
 * Code transcript, the scripted "hand" changes in both arms and whether they survived, the plain
 * arm's play check, the side-by-side comparison, the pass/fail against BUILD-PLAN.md section 8,
 * the cost estimate and the report. No I/O here; tested in src/main/agent/bench-score.test.ts.
 *
 * planSceneHandEdits, applySceneHandEdits, sceneValueAt and sameValue are also run inside the
 * editor page (injected with Function.prototype.toString), so each must stay self-contained:
 * no imports, no references to anything outside its own body.
 */

// --- plain Claude Code transcripts (claude -p --output-format stream-json --verbose) -----------

/** Totals of a result message, counted the way Foliage counts them (main/agent/mapping.ts resultTotals). */
export function resultTotals(result) {
  const models = Object.values(result?.modelUsage ?? {})
  const u = result?.usage ?? {}
  return {
    input: models.length
      ? models.reduce((n, m) => n + (m.inputTokens ?? 0) + (m.cacheReadInputTokens ?? 0) + (m.cacheCreationInputTokens ?? 0), 0)
      : (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
    output: models.length ? models.reduce((n, m) => n + (m.outputTokens ?? 0), 0) : (u.output_tokens ?? 0),
    cost: typeof result?.total_cost_usd === 'number' ? result.total_cost_usd : 0,
  }
}

/**
 * One plain-arm turn from its stream-json lines, in the shape Foliage's dev:chat reports
 * (LiveTurnReport). `previous`: the totals after the turn before it in the same session (a resumed
 * session may report the earlier turn's totals too: the same delta rule as Foliage's turnUsage).
 */
export function summarizeStreamJson(input, previous = { input: 0, output: 0, cost: 0 }) {
  const lines = Array.isArray(input) ? input : String(input ?? '').split(/\r?\n/)
  const report = { outcome: 'error', error: null, wallMs: 0, usage: null, tools: [], textChars: 0, inputChars: 0, permissionRequests: 0, model: null, sessionId: null, totals: null }
  const byId = new Map()
  let result = null
  for (const line of lines) {
    if (!line || line[0] !== '{') continue
    let m
    try { m = JSON.parse(line) } catch { continue }
    if (m.type === 'system' && m.subtype === 'init') {
      report.model = m.model ?? report.model
      report.sessionId = m.session_id ?? report.sessionId
    } else if (m.type === 'assistant' && Array.isArray(m.message?.content)) {
      for (const b of m.message.content) {
        if (b.type === 'text' && typeof b.text === 'string') report.textChars += b.text.length
        else if (b.type === 'tool_use') {
          const entry = { name: String(b.name ?? '?').replace(/^mcp__[^_]+__/, ''), title: String(b.name ?? '?'), inputChars: JSON.stringify(b.input ?? {}).length, ok: null }
          report.inputChars += entry.inputChars
          byId.set(b.id, entry)
          report.tools.push(entry)
        }
      }
    } else if (m.type === 'user' && Array.isArray(m.message?.content)) {
      for (const b of m.message.content) {
        const entry = b.type === 'tool_result' ? byId.get(b.tool_use_id) : null
        if (!entry || entry.ok !== null) continue
        entry.ok = !b.is_error
        if (b.is_error) {
          const text = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((c) => c?.text ?? '').join(' ') : ''
          entry.error = text.slice(0, 300)
        }
      }
    } else if (m.type === 'result') result = m
  }
  if (!result) return { ...report, error: 'The transcript has no result (the run was stopped or crashed).' }
  const totals = resultTotals(result)
  const delta = (a, b) => (a >= b ? a - b : a)
  report.totals = totals
  report.sessionId = result.session_id ?? report.sessionId
  report.permissionRequests = Array.isArray(result.permission_denials) ? result.permission_denials.length : 0
  report.outcome = result.is_error || (result.subtype && result.subtype !== 'success') ? 'error' : 'completed'
  report.error = report.outcome === 'error' ? String(result.result ?? result.subtype ?? 'error').slice(0, 500) : null
  report.wallMs = typeof result.duration_ms === 'number' ? result.duration_ms : 0
  report.usage = {
    inputTokens: delta(totals.input, previous.input),
    outputTokens: delta(totals.output, previous.output),
    costUsd: typeof result.total_cost_usd === 'number' ? delta(totals.cost, previous.cost) : null,
    durationMs: report.wallMs,
    ...(typeof result.num_turns === 'number' ? { turns: result.num_turns } : {}),
  }
  return report
}

/** The numbers kept per turn (both arms), from a LiveTurnReport-shaped object. */
export function turnNumbers(turn) {
  const tools = turn?.tools ?? []
  return {
    outcome: turn?.outcome ?? 'no result',
    error: turn?.error ?? null,
    wallMs: turn?.wallMs ?? null,
    modelRequests: turn?.usage?.turns ?? null,
    toolCalls: tools.length,
    toolErrors: tools.filter((t) => t.ok === false).length,
    toolErrorList: tools.filter((t) => t.ok === false).map((t) => `${t.name}: ${t.error ?? ''}`.slice(0, 200)),
    inputTokens: turn?.usage?.inputTokens ?? null,
    outputTokens: turn?.usage?.outputTokens ?? null,
    costUsd: turn?.usage?.costUsd ?? null,
    charsWritten: turn?.inputChars ?? null,
    permissionRequests: turn?.permissionRequests ?? 0,
    model: turn?.model ?? null,
    byTool: Object.entries(tools.reduce((m, t) => ({ ...m, [t.name]: (m[t.name] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]),
  }
}

// --- Foliage arm: hand changes in the scene (made through the editor's own stores, as the user) -

/**
 * Five changes a user would make by hand to a scene Claude built, chosen from what is in it:
 * move an object, change a behavior's number, resize another object, recolor another, and change
 * the scene's ambient light. Fallbacks keep it at five (rotate an object; the background color).
 * Each: { id, kind, label, entity (null: the scene), entityName, path, before, value }.
 * Self-contained (runs in the editor page too).
 */
export function planSceneHandEdits(doc) {
  const entities = (doc && Array.isArray(doc.entities) ? doc.entities : []).filter((e) => e && typeof e.id === 'string')
  const comps = (e) => (e.components && typeof e.components === 'object' ? e.components : {})
  const behaviors = (e) => (comps(e).behaviors && typeof comps(e).behaviors === 'object' ? comps(e).behaviors : {})
  const isPlayer = (e) => /player|hero/i.test(e.id) || /player|hero/i.test(e.name || '') || Object.keys(behaviors(e)).some((b) => /Character$/.test(b))
  const isWorld = (e) => !!(comps(e).tilemap || comps(e).terrain)
  const visual = (e) => !!(comps(e).mesh || comps(e).sprite || comps(e).model)
  const groundLike = (e) => /ground|floor|terrain|world|level|background|backdrop|parallax|sky|water|mountain|hill|forest|cloud/i.test(`${e.name || ''} ${e.id}`)
  const isCamera = (e) => !!comps(e).camera || /camera/i.test(`${e.name || ''} ${e.id}`)
  const r3 = (v) => Math.round(v * 1000) / 1000
  const vec = (v, d) => (Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number') ? v : d)
  const label = (e) => e.name || e.id
  const used = new Set()
  const objects = entities.filter((e) => e.enabled !== false && visual(e) && !isWorld(e) && !isPlayer(e) && !isCamera(e) && !comps(e).light)
  const props = objects.filter((e) => !groundLike(e))
  const pool = props.length ? props : objects
  const take = (list) => {
    const e = list.find((x) => !used.has(x.id))
    if (e) used.add(e.id)
    return e || null
  }
  const edits = []
  const add = (kind, text, e, path, before, value) => edits.push({ id: `h${edits.length + 1}`, kind, label: text, entity: e ? e.id : null, entityName: e ? label(e) : null, path, before, value })

  // 1. Move an object (2D scenes in pixels move further).
  const moved = take(pool)
  if (moved) {
    const p = vec(moved.transform && moved.transform.position, [0, 0, 0])
    const step = Math.max(Math.abs(p[0]), Math.abs(p[1])) > 50 ? 40 : 1.5
    add('move', `Move "${label(moved)}" ${step} to the right`, moved, ['transform', 'position'], p, [r3(p[0] + step), p[1], p[2]])
  }
  // 2. A behavior's number, on something other than the player when possible.
  const withNumber = (e) => {
    for (const [name, params] of Object.entries(behaviors(e))) {
      if (!params || typeof params !== 'object') continue
      for (const [key, v] of Object.entries(params)) if (typeof v === 'number' && Number.isFinite(v)) return { name, key, v }
    }
    return null
  }
  // Gameplay objects first, then the player, then cameras.
  const rank = (e) => (isCamera(e) ? 2 : isPlayer(e) ? 1 : 0)
  const tuned = entities.filter((e) => withNumber(e)).sort((a, b) => rank(a) - rank(b))[0]
  if (tuned) {
    const { name, key, v } = withNumber(tuned)
    // Small values keep three significant digits (never rounded to 0, which would switch the thing off).
    const next = v === 0 ? 1.25 : Number.isInteger(v) && Math.abs(v) >= 2 ? Math.max(v + 1, Math.round(v * 1.37)) : Math.abs(v) >= 1 ? r3(v * 1.37) : Number((v * 1.37).toPrecision(3))
    add('param', `Set "${label(tuned)}" ${name}.${key} to ${next}`, tuned, ['components', 'behaviors', name, key], v, next)
  } else {
    const turned = take(pool) || take(entities.filter((e) => !isPlayer(e) && !isWorld(e)))
    if (turned) {
      const rot = vec(turned.transform && turned.transform.rotation, [0, 0, 0])
      add('rotate', `Turn "${label(turned)}" 37 degrees`, turned, ['transform', 'rotation'], rot, [rot[0], r3(rot[1] + 37), rot[2]])
    }
  }
  // 3. Resize another object.
  const sized = take(pool)
  if (sized) {
    const s = vec(sized.transform && sized.transform.scale, [1, 1, 1])
    add('resize', `Make "${label(sized)}" 1.5 times bigger`, sized, ['transform', 'scale'], s, s.map((n) => r3(n * 1.5)))
  }
  // 4. Recolor another object (mesh color, sprite or model tint).
  const colorKey = (e) => ['mesh', 'sprite', 'model'].find((k) => comps(e)[k] && typeof comps(e)[k] === 'object')
  const painted = take(pool.filter((e) => colorKey(e))) || pool.find((e) => colorKey(e)) || null
  const bg = doc && doc.environment && typeof doc.environment.background === 'string' ? doc.environment.background : '#15171c'
  if (painted) {
    const key = colorKey(painted)
    const before = typeof comps(painted)[key].color === 'string' ? comps(painted)[key].color : null
    const value = String(before).toLowerCase() === '#e0457b' ? '#2bb673' : '#e0457b'
    add('recolor', `Color "${label(painted)}" ${value}`, painted, ['components', key, 'color'], before, value)
  } else {
    const value = bg.toLowerCase() === '#2a3f5f' ? '#3f2a5f' : '#2a3f5f'
    add('recolor', `Background color ${value}`, null, ['environment', 'background'], bg, value)
  }
  // 5. The scene's ambient light.
  const ambient = doc && doc.environment && typeof doc.environment.ambientIntensity === 'number' ? doc.environment.ambientIntensity : 0.35
  add('environment', `Ambient light ${r3(ambient + 0.21)}`, null, ['environment', 'ambientIntensity'], ambient, r3(ambient + 0.21))
  return edits
}

/** The value at an edit's path in a scene ({ missing: true } when its object is gone). Self-contained. */
export function sceneValueAt(doc, edit) {
  let at
  if (edit.entity) {
    at = doc && Array.isArray(doc.entities) ? doc.entities.find((e) => e && e.id === edit.entity) : null
    if (!at) return { missing: true }
  } else at = doc
  const entity = at
  for (const key of edit.path) {
    if (at == null || typeof at !== 'object') { at = undefined; break }
    at = at[key]
  }
  if (at === undefined && edit.entity) {
    const fromCopy = copyChangeAt(entity, edit.path)
    if (fromCopy !== undefined) return { value: fromCopy }
  }
  return { value: at }
}

/**
 * A copy of a reusable object keeps its edits in `components.copyOf.changes`, keyed by a dotted
 * path below `components` (`behaviors.Health.max`, `sprite.color`), or by a shorter key whose value
 * holds the rest (`behaviors.Patroller: { distance: 2.5 }`). Self-contained.
 */
function copyChangeAt(entity, path) {
  const changes = entity?.components?.copyOf?.changes
  if (!changes || typeof changes !== 'object' || path[0] !== 'components') return undefined
  const rest = path.slice(1)
  for (let n = rest.length; n > 0; n--) {
    const key = rest.slice(0, n).join('.')
    if (!(key in changes)) continue
    let at = changes[key]
    for (const k of rest.slice(n)) {
      if (at == null || typeof at !== 'object') return undefined
      at = at[k]
    }
    return at
  }
  return undefined
}

/** Equal values, numbers within a small tolerance, colors case-insensitive. Self-contained. */
export function sameValue(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))
  if (typeof a === 'string' && typeof b === 'string') return a.toLowerCase() === b.toLowerCase()
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => sameValue(v, b[i]))
  return a === b
}

/**
 * Applies the edits through a scene store the way the inspector does (patchEntity / commit: the
 * user's undo steps, never stamped as the AI's). `store`: { getState() } of the editor's scene
 * store. Returns each edit with applied, ms and error. Self-contained (helpers passed in).
 */
export async function applySceneHandEdits(store, edits, valueAt, same) {
  const results = []
  for (const edit of edits) {
    const started = Date.now()
    try {
      const state = store.getState()
      if (!state.doc) throw new Error('no open scene')
      if (!edit.entity) {
        const key = edit.path[1]
        state.commit(edit.label, (d) => ({ ...d, environment: { ...d.environment, [key]: edit.value } }))
      } else {
        const entity = state.doc.entities.find((e) => e.id === edit.entity)
        if (!entity) throw new Error(`"${edit.entity}" is gone`)
        if (edit.path[0] === 'transform') state.patchEntity(entity.id, { transform: { [edit.path[1]]: edit.value } }, edit.label)
        else if (edit.path[0] === 'components') {
          const key = edit.path[1]
          const set = (obj, path, value) => {
            const copy = { ...(obj && typeof obj === 'object' ? obj : {}) }
            copy[path[0]] = path.length === 1 ? value : set(copy[path[0]], path.slice(1), value)
            return copy
          }
          state.patchEntity(entity.id, { components: { [key]: set((entity.components || {})[key], edit.path.slice(2), edit.value) } }, edit.label)
        } else throw new Error(`can't edit ${edit.path.join('.')}`)
      }
      const now = valueAt(store.getState().doc, edit)
      results.push({ ...edit, applied: !now.missing && same(now.value, edit.value), ms: Date.now() - started })
    } catch (err) {
      results.push({ ...edit, applied: false, ms: Date.now() - started, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return results
}

// Code run in the editor page by the Foliage arm (dev:eval steps).
/** Page code: the five hand changes, made through the editor's scene store as the user. */
const hand = `(async () => {
  const store = window.__foliage && window.__foliage.scene
  const doc = store && store.getState().doc
  if (!doc) return { error: 'no open scene' }
  const edits = (${planSceneHandEdits})(doc)
  const results = await (${applySceneHandEdits})(store, edits, ${sceneValueAt}, ${sameValue})
  window.__benchHand = { scene: store.getState().path, edits: results }
  return window.__benchHand
})()`
/** Page code: the scene the hand changes were made in, as it is on disk now. */
const readScene = `(async () => {
  const hand = window.__benchHand
  if (!hand || !hand.scene) return { error: 'no hand changes were made' }
  const url = 'age-game://game/project/' + hand.scene.split('/').map(encodeURIComponent).join('/')
  const response = await fetch(url, { cache: 'no-store' }).catch(() => null)
  return { scene: hand.scene, open: window.__foliage.scene.getState().path, text: response && response.ok ? await response.text() : null }
})()`
/** Page code: "Undo Claude's changes" on the last reply (the follow-up), as the user confirms it. */
const undo = `(async () => {
  const agent = window.__foliage.agent.getState()
  const thread = agent.threads.find((t) => t.id === agent.activeThreadId)
  const ends = thread ? thread.items.filter((i) => i.kind === 'reply-end') : []
  if (ends.length < 2) return { ok: false, error: 'no follow-up reply to undo (' + ends.length + ' replies)' }
  const last = ends[ends.length - 1]
  const plan = await agent.planReplyRestore(thread.id, last.id)
  if (!plan.ok) return { ok: false, error: plan.error }
  const done = await agent.restoreReply(thread.id, last.id, { plan: plan.value, include: [] })
  if (!done.ok) return { ok: false, error: done.error }
  if (done.value && done.value.stale) return { ok: false, error: 'the files changed since the preview' }
  if (done.value && done.value.failed && done.value.failed.length) return { ok: false, error: 'could not put back ' + done.value.failed.join(', ') }
  const p = plan.value
  return { ok: true, before: last.before || null, files: { revert: p.revert.length, remove: p.remove.length, recreate: p.recreate.length, conflicts: p.conflicts.length, kept: p.kept.length } }
})()`

/** The page code of the Foliage arm's steps: hand changes, reading the scene back, the undo. */
export const FOLIAGE_PAGE_CODE = { hand, readScene, undo }

/** Whether each applied edit is still there in `doc` (the scene file read back from disk). */
export function checkSceneSurvival(edits, doc) {
  const details = (edits ?? []).filter((e) => e.applied).map((edit) => {
    const now = doc ? sceneValueAt(doc, edit) : { missing: true }
    const survived = !!doc && !now.missing && sameValue(now.value, edit.value)
    return { id: edit.id, kind: edit.kind, label: edit.label, survived, expected: edit.value, now: now.missing ? '(object gone)' : now.value }
  })
  return survivalTotals(details)
}

function survivalTotals(details) {
  return { checked: details.length, survived: details.filter((d) => d.survived).length, lost: details.filter((d) => !d.survived).map((d) => d.label), details }
}

// --- plain arm: hand changes in the code, the way a person edits it -----------------------------

const NUM = '-?\\d+(?:\\.\\d+)?'
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Three significant digits, so small tunables (a mouse sensitivity of 0.0035) never round to 0. */
const sig3 = (n) => (n === 0 || !Number.isFinite(n) ? n : Number(n.toPrecision(3)))
const fmt = (n) => String(Math.abs(n) >= 1 ? Math.round(n * 100) / 100 : sig3(n))
const nextNumber = (v) => (v === 0 ? 1.25 : Number.isInteger(v) && Math.abs(v) >= 2 ? Math.max(v + 1, Math.round(v * 1.37)) : Math.abs(v) >= 1 ? Math.round(v * 1.37 * 100) / 100 : sig3(v * 1.37))
const lineOf = (text, index) => text.slice(0, index).split('\n').length

/** Numbers a person would tune, found in the code: named constants and properties, positions, colors. */
export function findCodeTunables(files) {
  const found = []
  for (const file of files) {
    const text = file.text
    const push = (kind, match, extra) => found.push({ file: file.path, index: match.index, end: match.index + match[0].length, text: match[0], line: lineOf(text, match.index), lineText: text.split('\n')[lineOf(text, match.index) - 1] ?? '', kind, ...extra })
    for (const m of text.matchAll(new RegExp(`\\.position\\.set\\(\\s*(${NUM})\\s*,\\s*(${NUM})\\s*,\\s*(${NUM})\\s*\\)`, 'g'))) push('position3', m, { nums: [Number(m[1]), Number(m[2]), Number(m[3])] })
    for (const m of text.matchAll(new RegExp(`\\bposition\\s*:\\s*\\[\\s*(${NUM})\\s*,\\s*(${NUM})\\s*,\\s*(${NUM})\\s*\\]`, 'g'))) push('positionArray', m, { nums: [Number(m[1]), Number(m[2]), Number(m[3])] })
    for (const m of text.matchAll(new RegExp(`\\bx\\s*:\\s*(${NUM})\\s*,\\s*y\\s*:\\s*(${NUM})(?![\\d.])`, 'g'))) push('position2', m, { nums: [Number(m[1]), Number(m[2])] })
    for (const m of text.matchAll(new RegExp(`\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*(?::\\s*number\\s*)?=\\s*(${NUM})(?![\\w.])`, 'g'))) push('const', m, { name: m[1], value: Number(m[2]) })
    for (const m of text.matchAll(new RegExp(`(?<![\\w$.])([A-Za-z_$][\\w$]{2,})\\s*:\\s*(${NUM})(?![\\w.])`, 'g'))) push('prop', m, { name: m[1], value: Number(m[2]) })
    for (const m of text.matchAll(/0x([0-9a-fA-F]{6})\b/g)) push('color', m, { hex: m[1].toLowerCase(), style: '0x' })
    for (const m of text.matchAll(/(['"`])#([0-9a-fA-F]{6})\1/g)) push('color', m, { hex: m[2].toLowerCase(), style: m[1] })
  }
  return found
}

const COLOR_CHOICES = ['e0457b', '2bb673', 'f2a541', '7c4dff', '00a3a3', 'c0392b']

/**
 * Five scripted hand edits to the code Claude wrote (each one replacement in one file): move
 * something, change a gameplay number, a size, a color, and one more number. Each records the
 * exact text it replaces and a pattern that finds the new value anywhere in the code afterwards.
 * `files`: [{ path, text }] of the game's source (no node_modules or dist).
 */
export function planCodeHandEdits(files) {
  const all = findCodeTunables(files)
  const taken = []
  const names = new Set()
  const overlaps = (c) => taken.some((t) => t.file === c.file && c.index < t.end && t.index < c.end)
  const allText = files.map((f) => f.text.toLowerCase()).join('\n')
  const edits = []
  const free = (list) => list.find((c) => !overlaps(c) && !(c.name && names.has(c.name)))
  const add = (c, kind, label, replace, pattern, flags = '') => {
    taken.push(c)
    if (c.name) names.add(c.name)
    edits.push({ id: `h${edits.length + 1}`, kind, label, file: c.file, line: c.line, index: c.index, find: c.text, replace, check: { pattern, flags } })
  }
  const named = all.filter((c) => c.kind === 'const' || c.kind === 'prop')
  const notPlayerFirst = (list) => [...list.filter((c) => !/player|hero/i.test(c.name)), ...list.filter((c) => /player|hero/i.test(c.name))]
  const numberEdit = (c, kind, verb) => {
    const value = fmt(nextNumber(c.value))
    const sep = c.text.match(/\s*(?::\s*number\s*)?[=:]\s*/)?.[0] ?? ' = '
    const head = c.text.slice(0, c.text.lastIndexOf(sep) + sep.length)
    add(c, kind, `${verb} ${c.name} ${c.value} -> ${value} (${c.file}:${c.line})`, `${head}${value}`, `\\b${escapeRe(c.name)}\\s*(?::\\s*number\\s*)?[=:]\\s*${escapeRe(value)}(?![\\d.])`)
  }

  // 1. Move something (not the camera or a light).
  const scenery = (c) => !/camera|light|sun|lookAt/i.test(c.lineText)
  const pos = free(all.filter((c) => c.kind.startsWith('position') && scenery(c))) ?? free(all.filter((c) => c.kind.startsWith('position')))
  if (pos) {
    const n = pos.nums
    const step = Math.max(Math.abs(n[0]), Math.abs(n[1])) >= 20 ? 40 : 1.5
    const x = fmt(n[0] + step)
    const rest = n.slice(1).map(fmt)
    if (pos.kind === 'position3') add(pos, 'move', `Move .position.set x ${n[0]} -> ${x} (${pos.file}:${pos.line})`, pos.text.replace(/\(\s*-?\d+(?:\.\d+)?/, `(${x}`), `\\.position\\.set\\(\\s*${escapeRe(x)}\\s*,\\s*${escapeRe(rest[0])}\\s*,\\s*${escapeRe(rest[1])}\\s*\\)`)
    else if (pos.kind === 'positionArray') add(pos, 'move', `Move position x ${n[0]} -> ${x} (${pos.file}:${pos.line})`, pos.text.replace(/\[\s*-?\d+(?:\.\d+)?/, `[${x}`), `\\bposition\\s*:\\s*\\[\\s*${escapeRe(x)}\\s*,\\s*${escapeRe(rest[0])}\\s*,\\s*${escapeRe(rest[1])}\\s*\\]`)
    else add(pos, 'move', `Move x ${n[0]} -> ${x} (${pos.file}:${pos.line})`, pos.text.replace(/x\s*:\s*-?\d+(?:\.\d+)?/, `x: ${x}`), `\\bx\\s*:\\s*${escapeRe(x)}\\s*,\\s*y\\s*:\\s*${escapeRe(rest[0])}(?![\\d.])`)
  } else {
    const spot = free(named.filter((c) => /pos|offset|start|spawn/i.test(c.name)))
    if (spot) numberEdit(spot, 'move', 'Move')
  }
  // 2. A gameplay number (speeds, jumps, health, cooldowns...), not the player's when possible.
  const gameplay = free(notPlayerFirst(named.filter((c) => /speed|velocity|accel|jump|gravity|health|hp|damage|cooldown|lives|count|range|interval|delay|duration/i.test(c.name))))
  if (gameplay) numberEdit(gameplay, 'param', 'Change')
  // 3. A size.
  const size = free(notPlayerFirst(named.filter((c) => /size|radius|width|height|scale|length/i.test(c.name) && !/canvas|screen|window|view|camera|tile|grid|cell|font/i.test(c.name))))
  if (size) numberEdit(size, 'resize', 'Resize')
  // 4. A color (not the sky or background when another exists).
  const colors = all.filter((c) => c.kind === 'color')
  const color = free(colors.filter((c) => !/background|sky|fog|clear/i.test(c.lineText))) ?? free(colors)
  const pickColor = () => COLOR_CHOICES.find((h) => !allText.includes(h) && !edits.some((e) => e.replace.toLowerCase().includes(h))) ?? 'abcdef'
  const colorEdit = (c) => {
    const hex = pickColor()
    const replace = c.style === '0x' ? `0x${hex}` : `${c.style}#${hex}${c.style}`
    add(c, 'recolor', `Color ${c.text} -> ${replace} (${c.file}:${c.line})`, replace, `(?:0x|#)${hex}\\b`, 'i')
  }
  if (color) colorEdit(color)
  // 5. One more number (any named one left), else another color. Then fill any gap the same way.
  while (edits.length < 5) {
    const extra = free(notPlayerFirst(named))
    if (extra) { numberEdit(extra, 'number', 'Change'); continue }
    const another = free(colors)
    if (another) { colorEdit(another); continue }
    break
  }
  return edits
}

/** The files with the edits applied (exact replacements; an edit whose text moved is reported, not applied). */
export function applyCodeHandEdits(files, edits) {
  const texts = new Map(files.map((f) => [f.path, f.text]))
  const results = edits.map((e) => ({ ...e, applied: false }))
  for (const path of new Set(edits.map((e) => e.file))) {
    let text = texts.get(path) ?? ''
    for (const r of results.filter((e) => e.file === path).sort((a, b) => b.index - a.index)) {
      if (text.slice(r.index, r.index + r.find.length) !== r.find) { r.error = 'the text to change is not where it was'; continue }
      text = text.slice(0, r.index) + r.replace + text.slice(r.index + r.find.length)
      r.applied = true
    }
    texts.set(path, text)
  }
  return { files: files.map((f) => ({ path: f.path, text: texts.get(f.path) })), edits: results }
}

/** Whether each applied code edit's new value is still in the code (in any file: a move to another file still counts). */
export function checkCodeSurvival(edits, files) {
  const all = (files ?? []).map((f) => f.text).join('\n')
  return survivalTotals((edits ?? []).filter((e) => e.applied).map((e) => {
    const survived = new RegExp(e.check.pattern, e.check.flags).test(all)
    return { id: e.id, kind: e.kind, label: e.label, survived, expected: e.replace, now: survived ? 'present' : 'not found' }
  }))
}

// --- plain arm play check (scripts/bench-web-play.mjs) -------------------------------------------

/**
 * The plain arm's play outcome from its build and a headless run of the built page: it loaded,
 * no runtime errors, and the player moved under the movement keys (by window.__game.player when
 * the game keeps it, else by how much the picture changed with the keys held compared to idle).
 */
export function webPlayOutcome(build, play) {
  const built = !!build?.ok
  const loaded = !!play?.loaded
  const errors = play?.errors?.length ?? 0
  const before = play?.hook?.before
  const after = play?.hook?.after
  const coords = (p) => (p && typeof p === 'object' ? ['x', 'y', 'z'].map((k) => (typeof p[k] === 'number' ? p[k] : 0)) : null)
  let method = 'none'
  let playerMoved = false
  if (coords(before) && coords(after)) {
    method = 'hook'
    const [a, b] = [coords(before), coords(after)]
    playerMoved = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 0.25
  } else if (play?.pixels && typeof play.pixels.input === 'number') {
    method = 'pixels'
    playerMoved = play.pixels.input > Math.max(2 * (play.pixels.idle ?? 0), 0.5)
  }
  const failures = [
    !built && `the build failed${build?.error ? `: ${String(build.error).slice(0, 200)}` : ''}`,
    built && !loaded && `the page did not load${play?.error ? `: ${play.error}` : ''}`,
    errors > 0 && `${errors} runtime error${errors === 1 ? '' : 's'}`,
    built && loaded && method === 'none' && 'no way to tell whether the player moved',
    built && loaded && method !== 'none' && !playerMoved && 'the player did not move',
  ].filter(Boolean)
  return { pass: failures.length === 0, plays: built && loaded && errors === 0, runtimeErrors: errors, playerFound: method === 'hook', playerMoved, method, failures }
}

// --- comparison and criteria ---------------------------------------------------------------------

export function median(values) {
  const v = values.filter((n) => typeof n === 'number' && Number.isFinite(n)).sort((a, b) => a - b)
  if (!v.length) return null
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}
const sum = (values) => {
  const v = values.filter((n) => typeof n === 'number' && Number.isFinite(n))
  return v.length ? v.reduce((a, b) => a + b, 0) : null
}
const mean = (values) => {
  const v = values.filter((n) => typeof n === 'number' && Number.isFinite(n))
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
}

// --- did the follow-up change anything (else undoing it tests nothing) --------------------------

/** Said for a run whose follow-up left every file as it was: its undo step proves nothing. */
export const FOLLOW_UP_UNCHANGED = 'follow-up changed nothing: undo not tested'

/**
 * Files that differ between two snapshots of a project (path -> text): changed, added or removed.
 * The plain arm counts what its follow-up changed this way.
 */
export function changedFileCount(before, after) {
  let n = 0
  for (const [path, text] of after) if (before.get(path) !== text) n++
  for (const path of before.keys()) if (!after.has(path)) n++
  return n
}

/** Files the Foliage arm's follow-up changed, from the undo's plan (what "Undo Claude's changes" would put back); null when unknown. */
export function undoPlanFileCount(undoResult) {
  const f = undoResult && undoResult.ok ? undoResult.files : null
  if (!f) return null
  return (f.revert ?? 0) + (f.remove ?? 0) + (f.recreate ?? 0) + (f.conflicts ?? 0)
}

/** The follow-up ran and left every file as it was (`followUpFiles` 0), so there was no mechanic to undo. */
export function followUpChangedNothing(run) {
  return !!run.followUp && run.followUpFiles === 0
}

/** The undo step ran on a follow-up that changed something: only then does it test anything. */
export function undoTested(run) {
  return !!run.undo && !followUpChangedNothing(run)
}

// --- did the undo put everything back --------------------------------------------------------

/** Said for a run whose undo left the project different from how it was before the follow-up. */
export const UNDO_INCOMPLETE = 'undo incomplete'

/**
 * Files that differ between the project before the follow-up and after its undo (path -> text or
 * hash; changed, added or removed), sorted. The "before" is taken after the five hand changes (the
 * Foliage arm's restore point before the reply, the plain arm's snapshot), so those changes are part
 * of it: any difference at all is something the undo did not put back, or took away. `ignore`:
 * paths (or a test) not counted, such as files a tool regenerates.
 */
export function undoLeftovers(before, after, ignore = () => false) {
  const skip = typeof ignore === 'function' ? ignore : (path) => ignore.includes(path)
  const out = new Set()
  for (const [path, value] of after) if (!skip(path) && before.get(path) !== value) out.add(path)
  for (const path of before.keys()) if (!skip(path) && !after.has(path)) out.add(path)
  return [...out].sort()
}

/**
 * Whether the undo put the project back exactly: true (nothing differs), false (some file does,
 * `run.undo.leftovers`), null when it was not compared. Only for runs whose undo tested something.
 */
export function undoComplete(run) {
  if (!undoTested(run)) return null
  const left = run.undo?.leftovers
  return Array.isArray(left) ? left.length === 0 : null
}

/** A tested undo that is not known to be complete (files differ, it failed, or it was not compared): a hard failure. */
export function undoIncomplete(run) {
  return undoTested(run) && undoComplete(run) !== true
}

/** A run kept every hand change: all five applied, and every one still there after the follow-up (and the undo, when run). */
export function keptAllHandEdits(run) {
  const applied = run.handEdits?.applied ?? 0
  const lostAfterUndo = run.undo?.survival?.lost?.length ?? 0
  return applied >= 5 && !!run.survival && run.survival.checked >= 5 && run.survival.survived === run.survival.checked && lostAfterUndo === 0
}

/** Hand changes lost: applied but missing after the follow-up, plus any more lost to the undo (each counted once). */
export function lostHandEdits(run) {
  const afterFollowUp = new Set(run.survival?.lost ?? [])
  const moreAfterUndo = (run.undo?.survival?.lost ?? []).filter((label) => !afterFollowUp.has(label))
  return afterFollowUp.size + moreAfterUndo.length
}

/** One arm's numbers over a set of runs. */
export function summarizeArm(runs) {
  const done = runs.filter((r) => r.build)
  return {
    runs: runs.length,
    buildMinutesMedian: (median(done.map((r) => r.build.wallMs)) ?? NaN) / 60_000,
    followUpMinutesMedian: (median(done.map((r) => r.followUp?.wallMs)) ?? NaN) / 60_000,
    modelRequestsMean: mean(done.map((r) => (r.build.modelRequests == null && r.followUp?.modelRequests == null ? null : (r.build.modelRequests ?? 0) + (r.followUp?.modelRequests ?? 0)))),
    toolCallsMean: mean(done.map((r) => r.build.toolCalls + (r.followUp?.toolCalls ?? 0))),
    toolErrors: sum(done.map((r) => r.build.toolErrors + (r.followUp?.toolErrors ?? 0))) ?? 0,
    tokens: sum(done.flatMap((r) => [r.build.inputTokens, r.build.outputTokens, r.followUp?.inputTokens, r.followUp?.outputTokens])),
    costUsd: sum(done.flatMap((r) => [r.build.costUsd, r.followUp?.costUsd])),
    playsAfterBuild: runs.filter((r) => r.buildPlay?.plays).length,
    plays: runs.filter((r) => r.play?.plays).length,
    checksPassed: runs.filter((r) => r.play?.pass).length,
    handApplied: sum(runs.map((r) => r.handEdits?.applied ?? 0)) ?? 0,
    handSurvived: sum(runs.map((r) => r.survival?.survived ?? 0)) ?? 0,
    keptAll: runs.filter(keptAllHandEdits).length,
    lost: sum(runs.map(lostHandEdits)) ?? 0,
    undoRuns: runs.filter(undoTested).length,
    playsAfterUndo: runs.filter((r) => undoTested(r) && r.undo?.play?.plays).length,
    undoIncomplete: runs.filter(undoIncomplete).length,
    undoUnchecked: runs.filter((r) => undoTested(r) && undoComplete(r) === null).length,
    followUpsUnchanged: runs.filter(followUpChangedNothing).length,
    models: [...new Set(done.flatMap((r) => [r.build.model, r.followUp?.model]).filter(Boolean))],
    errors: runs.filter((r) => r.errors?.length).length,
  }
}

/** Side by side, per prompt and overall: { prompts: [{ id, foliage, plain }], overall: { foliage, plain } }. */
export function compareArms(runs) {
  const ids = [...new Set(runs.map((r) => r.prompt))]
  const arm = (list, a) => summarizeArm(list.filter((r) => r.arm === a))
  return {
    prompts: ids.map((id) => ({ id, foliage: arm(runs.filter((r) => r.prompt === id), 'foliage'), plain: arm(runs.filter((r) => r.prompt === id), 'plain') })),
    overall: { foliage: arm(runs, 'foliage'), plain: arm(runs, 'plain') },
  }
}

/**
 * BUILD-PLAN.md section 8, for the Foliage arm: the build takes no longer than plain Claude's
 * (median over all runs); hand changes survive in at least 8 of 9 runs (scaled: ceil(8/9 of the
 * runs)); no hand change is ever lost. Also: both arms used the same model. A criterion that
 * can't be judged (an arm without runs) is null, never a pass.
 */
export function judgeCriteria(comparison) {
  const f = comparison.overall.foliage
  const p = comparison.overall.plain
  const needed = Math.ceil((f.runs * 8) / 9)
  const time = f.runs && p.runs && Number.isFinite(f.buildMinutesMedian) && Number.isFinite(p.buildMinutesMedian)
    ? f.buildMinutesMedian <= p.buildMinutesMedian : null
  const fm = (n) => (Number.isFinite(n) ? `${n.toFixed(1)} min` : '-')
  const sameModel = f.models.length && p.models.length ? f.models.length === 1 && p.models.length === 1 && f.models[0] === p.models[0] : null
  return [
    { id: 'speed', criterion: 'The build takes no longer than plain Claude Code (median)', pass: time, detail: `Foliage ${fm(f.buildMinutesMedian)}, plain ${fm(p.buildMinutesMedian)}` },
    { id: 'survival', criterion: `All 5 hand changes survive in at least ${needed} of ${f.runs} runs (8 of 9)`, pass: f.runs ? f.keptAll >= needed : null, detail: `${f.keptAll} of ${f.runs} runs kept all 5 (plain: ${p.keptAll} of ${p.runs})` },
    { id: 'no-loss', criterion: 'No hand change is ever lost (automatic fail)', pass: f.runs ? f.lost === 0 && f.handApplied > 0 : null, detail: `${f.lost} lost of ${f.handApplied} made (plain: ${p.lost} of ${p.handApplied})` },
    { id: 'undo-complete', criterion: 'Undoing the follow-up puts back every file it changed (automatic fail)', pass: f.undoRuns ? f.undoIncomplete === 0 : null,
      detail: `${f.undoIncomplete} of ${f.undoRuns} undos incomplete${f.undoUnchecked ? ` (${f.undoUnchecked} not compared)` : ''} (plain: ${p.undoIncomplete} of ${p.undoRuns})` },
    { id: 'model', criterion: 'Both arms used the same model', pass: sameModel, detail: `Foliage ${f.models.join(', ') || '?'}, plain ${p.models.join(', ') || '?'}` },
  ]
}

// --- the plain arm's command line ----------------------------------------------------------------

/**
 * Settings layered over the user's for a plain run, the same isolation Foliage's sessions get
 * (main/agent/session-options.ts): no claude.ai connectors, synced plugins or skills, and the
 * user's own plugins off. `enabledPlugins`: plugin ids on in the user's settings.json.
 */
export function plainSessionSettings(enabledPlugins = []) {
  return {
    disableClaudeAiConnectors: true,
    syncClaudeAiPlugins: false,
    syncClaudeAiSkills: false,
    ...(enabledPlugins.length ? { enabledPlugins: Object.fromEntries(enabledPlugins.map((id) => [id, false])) } : {}),
  }
}

// The harness plays the built game. Broad npm run and npx vite permissions
// left preview servers running after their trial's CLI process exited.
export const PLAIN_ALLOWED_COMMANDS = [
  'Bash(npm run build:*)', 'Bash(npm run typecheck:*)', 'Bash(npm install:*)',
  'Bash(npx tsc:*)', 'Bash(npx vite build:*)',
]

/**
 * Arguments for one headless plain Claude Code turn: stream-json output, no MCP servers (only the
 * built-in tools), the given model, and either "full" (the default: no permission checks, as Foliage's full-auto
 * mode) or "edits" (accept file edits in the project folder,
 * plus the npm commands above; anything else is refused). `resume`: the session id of the build turn, for the follow-up.
 */
export function plainClaudeArgs({ text, model = null, permission = 'full', resume = null, settings = plainSessionSettings() }) {
  return [
    '-p', text,
    '--output-format', 'stream-json', '--verbose',
    '--strict-mcp-config',
    '--settings', JSON.stringify(settings),
    ...(model ? ['--model', model] : []),
    ...(resume ? ['--resume', resume] : []),
    ...(permission === 'full' ? ['--permission-mode', 'bypassPermissions', '--dangerously-skip-permissions'] : ['--permission-mode', 'acceptEdits', '--allowedTools', ...PLAIN_ALLOWED_COMMANDS]),
  ]
}

// --- plan and cost -------------------------------------------------------------------------------

/** The runs to make, interleaved (run 1 of every prompt in both arms, then run 2...) so slow hours hit both arms alike. */
export function buildPlan(prompts, { runs = 3, arms = ['foliage', 'plain'] } = {}) {
  const plan = []
  for (let run = 1; run <= runs; run++) for (const prompt of prompts) for (const arm of arms) plan.push({ arm, prompt: prompt.id, run })
  return plan
}

/** Keep completed trials even when play or Undo failed. Never retry a bad score just to improve it. */
export function splitTrials(plan, records) {
  const key = r => JSON.stringify([r.arm, r.prompt, r.run])
  const done = new Map()
  for (const r of records) {
    if (r.build?.outcome !== 'completed' || r.followUp?.outcome !== 'completed') continue
    if (done.has(key(r))) throw Error('Duplicate completed trial: ' + key(r))
    done.set(key(r), r)
  }
  return { complete: plan.flatMap(r => done.get(key(r)) ?? []), pending: plan.filter(r => !done.has(key(r))) }
}

export function quotaFailure(record) {
  return [record.build, record.followUp].some(turn => turn?.outcome === 'error' &&
    /(?:hit|reached|exceeded) (?:your |the )?(?:(?:weekly|daily|session|usage|plan|subscription|[0-9]+-hour) )?limit\b|quota exceeded|out of (?:extra )?usage/i.test(turn.error ?? ''))
}

/**
 * Rough cost of a plan. Per real turn, from the owner's session and earlier live runs: a build turn
 * makes 15-60 model requests (the owner's took 73), 0.5-3M input tokens (mostly cached prompt
 * re-reads) and 15-80k output tokens; a follow-up about a third of that. API-equivalent dollars
 * at Sonnet-class prices (on a subscription this is usage quota, not money); Opus about 5x.
 */
export const COST_MODEL = {
  build: { minutes: [4, 8, 15], inputTokens: [500_000, 1_200_000, 3_000_000], outputTokens: [15_000, 35_000, 80_000], usd: [0.4, 1.2, 3] },
  followUp: { minutes: [1.5, 3, 6], inputTokens: [200_000, 450_000, 1_000_000], outputTokens: [4_000, 12_000, 30_000], usd: [0.15, 0.4, 1] },
  overheadMinutes: { foliage: 1.5, plain: 2 },
}
export function estimateCost(plan, model = COST_MODEL) {
  const n = plan.length
  const range = (key) => [0, 1, 2].map((i) => n * (model.build[key][i] + model.followUp[key][i]))
  const overhead = plan.reduce((m, r) => m + (model.overheadMinutes[r.arm] ?? 2), 0)
  const minutes = range('minutes').map((m) => Math.round(m + overhead))
  return { runs: n, realTurns: n * 2, minutes, inputTokens: range('inputTokens'), outputTokens: range('outputTokens'), usd: range('usd').map((v) => Math.round(v * 10) / 10) }
}

// --- report --------------------------------------------------------------------------------------

const cell = (v, digits = 1) => (v == null || (typeof v === 'number' && !Number.isFinite(v)) ? '-' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(digits)) : String(v))
const mins = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${v.toFixed(1)} min` : '-')
const verdict = (pass) => (pass === true ? 'PASS' : pass === false ? 'FAIL' : 'not judged')
const kTokens = (n) => (n == null ? '-' : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`)

/** The markdown report: criteria, side-by-side table, per-prompt table, then every run. */
/** The Undo column: never a silent pass when there was nothing to undo. */
function undoCell(r) {
  if (followUpChangedNothing(r)) return FOLLOW_UP_UNCHANGED
  if (!r.undo) return '-'
  if (!r.undo.ok) return `failed: ${r.undo.error ?? ''}`
  const plays = r.undo.play?.plays ? 'plays' : 'does not play'
  const complete = undoComplete(r)
  if (complete === false) return `**${UNDO_INCOMPLETE.toUpperCase()}**: ${r.undo.leftovers.length} file(s) differ, ${plays}`
  if (complete === null) return `${UNDO_INCOMPLETE.toUpperCase()}: not compared, ${plays}`
  return `ok, ${plays}`
}

export function renderReport({ when, model, runs, comparison, criteria, notes = [] }) {
  const row = (label, f, p) => `| ${label} | ${f} | ${p} |`
  const side = (s) => [
    ['Runs', s.foliage.runs, s.plain.runs],
    ['Build time (median)', mins(s.foliage.buildMinutesMedian), mins(s.plain.buildMinutesMedian)],
    ['Follow-up time (median)', mins(s.foliage.followUpMinutesMedian), mins(s.plain.followUpMinutesMedian)],
    ['Model requests per run (mean)', cell(s.foliage.modelRequestsMean), cell(s.plain.modelRequestsMean)],
    ['Tool calls per run (mean)', cell(s.foliage.toolCallsMean), cell(s.plain.toolCallsMean)],
    ['Tool errors (total)', s.foliage.toolErrors, s.plain.toolErrors],
    ['Tokens (total, in + out)', kTokens(s.foliage.tokens), kTokens(s.plain.tokens)],
    ['Cost reported (API-equivalent)', s.foliage.costUsd == null ? '-' : `$${s.foliage.costUsd.toFixed(2)}`, s.plain.costUsd == null ? '-' : `$${s.plain.costUsd.toFixed(2)}`],
    ['Plays after the build', `${s.foliage.playsAfterBuild}/${s.foliage.runs}`, `${s.plain.playsAfterBuild}/${s.plain.runs}`],
    ['Plays after the follow-up', `${s.foliage.plays}/${s.foliage.runs}`, `${s.plain.plays}/${s.plain.runs}`],
    ['Play checks passed', `${s.foliage.checksPassed}/${s.foliage.runs}`, `${s.plain.checksPassed}/${s.plain.runs}`],
    ['Hand changes surviving', `${s.foliage.handSurvived}/${s.foliage.handApplied}`, `${s.plain.handSurvived}/${s.plain.handApplied}`],
    ['Runs keeping all 5', `${s.foliage.keptAll}/${s.foliage.runs}`, `${s.plain.keptAll}/${s.plain.runs}`],
    ['Hand changes lost', s.foliage.lost, s.plain.lost],
    ['Plays after undoing the mechanic', `${s.foliage.playsAfterUndo}/${s.foliage.undoRuns}`, `${s.plain.playsAfterUndo}/${s.plain.undoRuns}`],
    ['Follow-ups that changed nothing (undo not tested)', s.foliage.followUpsUnchanged, s.plain.followUpsUnchanged],
    ['Undos that left files different (hard fail)', `${s.foliage.undoIncomplete}/${s.foliage.undoRuns}`, `${s.plain.undoIncomplete}/${s.plain.undoRuns}`],
  ].map(([l, f, p]) => row(l, f, p))
  const lines = [
    `# Live A/B benchmark (${when})`, '',
    `Foliage (the app's chat panel) against plain Claude Code (\`claude -p\` in a starter project), the same prompts, model ${model || 'the user\'s default'}.`, '',
    '## Section 8 criteria (Foliage arm)', '',
    '| Criterion | Result | Detail |', '|---|---|---|',
    ...criteria.map((c) => `| ${c.criterion} | ${verdict(c.pass)} | ${c.detail} |`), '',
    '## Side by side', '',
    '| | Foliage | Plain Claude Code |', '|---|---|---|',
    ...side(comparison.overall), '',
    ...comparison.prompts.flatMap((p) => [`### ${p.id}`, '', '| | Foliage | Plain Claude Code |', '|---|---|---|', ...side(p), '']),
    '## Runs', '',
    '| Arm | Prompt | Run | Build | Requests | Tool calls | Follow-up | Hand edits kept | Plays | Checks | Undo | Errors |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...runs.map((r) => `| ${r.arm} | ${r.prompt} | ${r.run} | ${r.build ? `${mins(r.build.wallMs / 60_000)} (${r.build.outcome})` : '-'} | ${cell((r.build?.modelRequests ?? 0) + (r.followUp?.modelRequests ?? 0))} | ${cell((r.build?.toolCalls ?? 0) + (r.followUp?.toolCalls ?? 0))} | ${r.followUp ? `${mins(r.followUp.wallMs / 60_000)} (${r.followUp.outcome})` : '-'} | ${r.survival ? `${r.survival.survived}/${r.handEdits?.applied ?? 0}` : '-'} | ${r.play ? (r.play.plays ? 'yes' : 'no') : '-'} | ${r.play ? (r.play.pass ? 'pass' : r.play.failures.join('; ')) : '-'} | ${undoCell(r)} | ${r.errors?.length ? r.errors.join('; ').slice(0, 200) : ''} |`),
    '',
    ...runs.flatMap((r) => [
      `### ${r.arm} / ${r.prompt} / run ${r.run}`, '',
      `Build: ${r.build ? `${r.build.toolCalls} tool calls (${r.build.byTool.map(([n, c]) => `${n} ${c}`).join(', ') || 'none'})` : '-'}`,
      `Follow-up: ${r.followUp ? `${r.followUp.toolCalls} tool calls (${r.followUp.byTool.map(([n, c]) => `${n} ${c}`).join(', ') || 'none'})${typeof r.followUpFiles === 'number' ? `, ${r.followUpFiles} file(s) changed` : ''}` : '-'}`,
      ...(followUpChangedNothing(r) ? [`**${FOLLOW_UP_UNCHANGED}** (the mechanic was there already, or the reply made no change).`] : []), '',
      'Hand changes:',
      ...(r.handEdits?.list ?? []).map((e) => {
        const d = r.survival?.details?.find((x) => x.id === e.id)
        return `- ${e.label}: ${e.applied ? (d ? (d.survived ? 'kept' : `LOST (now ${JSON.stringify(d.now)})`) : 'made') : `not made${e.error ? ` (${e.error})` : ''}`}`
      }),
      ...(r.undo?.survival?.lost?.length ? [`- Lost to the undo: ${r.undo.survival.lost.join('; ')}`] : []),
      ...(undoComplete(r) === false ? ['', `**${UNDO_INCOMPLETE.toUpperCase()}**: not as before the follow-up after the undo: ${r.undo.leftovers.slice(0, 20).join(', ')}${r.undo.leftovers.length > 20 ? ` and ${r.undo.leftovers.length - 20} more` : ''}`] : []),
      ...(undoIncomplete(r) && undoComplete(r) === null ? ['', `**${UNDO_INCOMPLETE.toUpperCase()}**: the project after the undo was not compared with how it was before the follow-up${r.undo?.leftoversError ? ` (${r.undo.leftoversError})` : ''}.`] : []),
      '',
      ...(r.play?.failures?.length ? [`Play check: ${r.play.failures.join('; ')}`, ''] : []),
      ...[...(r.build?.toolErrorList ?? []), ...(r.followUp?.toolErrorList ?? [])].slice(0, 12).map((e) => `- tool error: ${e}`),
      ...(r.pictures ?? []).map((p) => `![${r.arm} ${r.prompt} ${r.run}](${p})`), '',
    ]),
    ...(notes.length ? ['## Notes', '', ...notes.map((n) => `- ${n}`), ''] : []),
  ]
  return lines.join('\n')
}

/** "WALL_THICKNESS", "Wall North", "KEY_TURN_SPEED" -> "wall thickness", "wall north", "key turn speed". */
const plainWords = (name) => String(name).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ').trim().toLowerCase()

/**
 * The scripted "user" hand edits of one run, in words a blind reviewer can read without learning
 * which tool made the game (no file paths, code syntax or arm-specific wording). Reviewers note these
 * separately: they are the simulated person's changes, not the build's quality.
 */
export function describeHandEditsForReview(list) {
  const lines = []
  for (const e of Array.isArray(list) ? list : []) {
    if (!e || e.applied === false) continue
    const label = String(e.label || '')
    const quoted = label.match(/"([^"]+)"/)?.[1]
    // A named constant ("Change RUN_SPEED 280 -> 384"); a bare axis ("Move x 0 -> 40") is not a name.
    const constant = label.match(/\b(?:Change|Resize|Move)\s+([A-Za-z_]\w+)\s+-?\d/)?.[1]
    const name = quoted || constant
    const what = name ? `"${plainWords(name)}"` : 'one object'
    // The new color is the last one in the label ("Color 0x5a6b3a -> 0xe0457b").
    const hex = [...label.matchAll(/(?:#|0x)([0-9a-f]{6})\b/gi)].pop()
    if (e.kind === 'move') lines.push(`Moved ${what} a short way to the right.`)
    else if (e.kind === 'resize') lines.push(`Made ${what} bigger (about 1.4 to 1.5 times).`)
    else if (e.kind === 'recolor') lines.push(`Recolored ${name ? what : 'one thing'}${hex ? ` to #${hex[1].toLowerCase()}` : ''}.`)
    else if (e.kind === 'rotate') lines.push(`Turned ${what} by 37 degrees.`)
    else if (e.kind === 'environment') lines.push('Raised the ambient light a little.')
    else lines.push(`Changed a setting${name ? ` (${plainWords(name)})` : ''} by about a third.`)
  }
  return lines
}
