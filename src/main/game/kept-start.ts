/**
 * A check of game code for `check_game_code` (BUILD-PLAN 4g, "Rough edges, round 2"): behaviors that
 * keep where their object is for later (a home, a base height, a center to drift around) but have
 * no `edited` hook. In the paused game the person moves things by hand; such a behavior pulls its
 * object back to the old place. The engine catches that and restarts it (runtime/hand-moves.ts,
 * `SceneWorld.restartInstance`), which works but resets its state; `edited` keeps the state and is
 * what Claude should write. The check is a plain reading of the source (comments and strings left
 * out), so it can be wrong both ways; its words say "looks like".
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** One behavior file that looks like it keeps a start without `edited`. */
export interface KeptStart {
  file: string
  /** 1-based line of the first place it keeps one. */
  line: number
  /** What it reads there, e.g. `entity.position.clone()`. */
  read: string
}

const HOOK_BODY = /\b(?:update|fixedUpdate|lateUpdate)\s*(?::\s*(?:function\s*)?)?(?:\([^)]*\))\s*(?::\s*[\w<>[\]|\s]+)?(?:=>\s*)?\{/g
/** Its own object's place: `entity.position.clone()`, `this.entity.object3D.position.y`, `entity.getWorldPosition(…)`. */
const READ = /\b(?:entity|object3D)(?:\.object3D)?\.(?:(?:position|quaternion|rotation|scale)\s*\.\s*(?:clone\s*\(\s*\)|[xyz]\b)|getWorld(?:Position|Quaternion)\s*\()/g
/** `something.copy(entity.position)` keeps it too. */
const COPY = /\.copy\s*\(\s*(?:this\.)?(?:entity|object3D)(?:\.object3D)?\.(?:position|quaternion|rotation|scale)\s*\)/g

/** The source with comments and string contents blanked (same length, same line breaks). */
export function blankCommentsAndStrings(source: string): string {
  let out = ''
  let i = 0
  const n = source.length
  const blank = (text: string) => text.replace(/[^\n]/g, ' ')
  while (i < n) {
    const c = source[i]!
    const next = source[i + 1]
    if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i)
      const stop = end < 0 ? n : end
      out += blank(source.slice(i, stop))
      i = stop
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      const stop = end < 0 ? n : end + 2
      out += blank(source.slice(i, stop))
      i = stop
    } else if (c === '"' || c === "'" || c === '`') {
      out += c
      let j = i + 1
      while (j < n && source[j] !== c) {
        if (source[j] === '\\') {
          out += blank(source.slice(j, j + 2))
          j += 2
        } else if (c === '`' && source[j] === '$' && source[j + 1] === '{') {
          // Template expressions are code: kept (a nested template's backticks are rare in behaviors).
          const start = j
          let depth = 0
          for (; j < n; j++) {
            if (source[j] === '{') depth++
            else if (source[j] === '}' && --depth === 0) break
          }
          out += source.slice(start, Math.min(j + 1, n))
          j++
        } else {
          out += source[j] === '\n' ? '\n' : ' '
          j++
        }
      }
      if (j < n) out += c
      i = j + 1
    } else {
      out += c
      i++
    }
  }
  return out
}

/** Ranges of the bodies of `update`, `fixedUpdate` and `lateUpdate` (per frame code). */
function frameBodies(code: string): [number, number][] {
  const out: [number, number][] = []
  for (const match of code.matchAll(HOOK_BODY)) {
    const open = match.index + match[0].length - 1
    let depth = 0
    let i = open
    for (; i < code.length; i++) {
      if (code[i] === '{') depth++
      else if (code[i] === '}' && --depth === 0) break
    }
    out.push([open, i])
  }
  return out
}

/** The statement a read sits in: from the last `;`, `{`, `}` or line start before it. */
function statementBefore(code: string, at: number): string {
  let i = at - 1
  while (i >= 0 && !';{}\n'.includes(code[i]!)) i--
  return code.slice(i + 1, at)
}

/** Names declared with const / let / var inside a range. */
function localNames(code: string, [start, end]: [number, number]): Set<string> {
  const names = new Set<string>()
  for (const m of code.slice(start, end).matchAll(/\b(?:const|let|var)\s+(\w+)/g)) names.add(m[1]!)
  return names
}

/**
 * Where a behavior file keeps its object's place for later without an `edited` hook (null: it
 * doesn't, it has `edited`, or it is not a behavior). Kept means: assigned to a variable or a field
 * in setup / start (`const home = entity.position.clone()`), or assigned in a per-frame hook to
 * something that outlives the frame (`home ??= entity.position.clone()`, `this.base = …`).
 */
export function findKeptStart(file: string, source: string): KeptStart | null {
  if (!/\bdefineBehavior\s*\(/.test(source)) return null
  const code = blankCommentsAndStrings(source)
  // It hears hand moves: nothing to say.
  if (/\bedited\s*(?:\(|:|=)/.test(code)) return null
  const bodies = frameBodies(code)
  const inFrame = (at: number) => bodies.find(([a, b]) => at > a && at < b) ?? null
  const hits: { at: number; read: string }[] = []
  for (const m of code.matchAll(READ)) hits.push({ at: m.index, read: m[0].replace(/\s+/g, '').replace(/\($/, '(…)') })
  for (const m of code.matchAll(COPY)) hits.push({ at: m.index, read: m[0].replace(/\s+/g, '').replace(/^\./, '') })
  hits.sort((a, b) => a.at - b.at)
  for (const hit of hits) {
    const before = statementBefore(code, hit.at)
    const isCopy = hit.read.startsWith('copy(')
    const assigned = /(?:^|[\s(,])(?:(?:const|let|var)\s+)?((?:this\.)?[\w.]+)\s*(?::[^=]*)?(?:\?\?|\|\|)?=(?!=)/.exec(before)?.[1] ?? ''
    // `home.copy(entity.position)` keeps it in `home`; `new Vector3().copy(…)` in what it is assigned to.
    const copied = isCopy ? (/(?:^|[^\w.)])((?:this\.)?\w+)(?:\.\w+)*\s*$/.exec(code.slice(Math.max(0, hit.at - 80), hit.at))?.[1] ?? '') : ''
    const target = copied || assigned
    const declared = !copied && /^\s*(?:const|let|var)\s/.test(before)
    // A field of an object kept in a variable (`const state = { home: entity.position.clone() }`) is kept too.
    const field = !isCopy && /\b(?:const|let|var)\s+\w+\s*(?::[^=]*)?=\s*\{[^{}]*?\b\w+\s*:\s*$/.test(code.slice(Math.max(0, hit.at - 160), hit.at))
    if (!target && !field) continue
    const frame = inFrame(hit.at)
    if (frame) {
      // Per frame: kept only when it is taken once (`home ??= …`, `if (!home) home = …`) into something
      // that outlives the frame; per-frame math (`dir.x = entity.position.x - …`) is not.
      if (declared || field) continue
      const name = target.replace(/^this\./, '').split('.')[0] ?? ''
      if (!name || (!target.startsWith('this.') && localNames(code, frame).has(name))) continue
      const lead = code.slice(Math.max(frame[0], hit.at - 160), hit.at)
      const guard = new RegExp(String.raw`if\s*\(\s*(?:!\s*(?:this\.)?${name}\b|(?:this\.)?${name}\s*===?\s*(?:undefined|null))`)
      const once = /(?:\?\?|\|\|)=\s*$/.test(before) || guard.test(lead) || /if\s*\(\s*!\s*(?:this\.)?\w*(?:start|init|ready|home|base|origin)\w*\s*\)/i.test(lead)
      if (!once) continue
    }
    const line = source.slice(0, hit.at).split('\n').length
    return { file, line, read: hit.read }
  }
  return null
}

/** The note Claude reads in `check_game_code` for one such behavior. */
export function keptStartNote(k: KeptStart): string {
  return `${k.file}:${k.line}: this behavior looks like it keeps where its object is for later (${k.read}) but has no edited() hook. When the user moves the object by hand in the paused game, it would pull it back; the engine then restarts the behavior (its state resets). Add edited({ transform }) { … } that moves what it kept to where the object is now (engine_reference("pause")).`
}

/** Notes for `check_game_code`: the project's behavior files (project-relative) that keep a start without `edited` (at most `max`). */
export async function keptStartNotes(projectRoot: string, behaviorFiles: readonly string[], max = 5): Promise<string[]> {
  const notes: string[] = []
  for (const file of behaviorFiles) {
    if (notes.length >= max) break
    const text = await readFile(join(projectRoot, file), 'utf8').catch(() => null)
    if (text === null || text.length > 400_000) continue
    const found = findKeptStart(file, text)
    if (found) notes.push(keptStartNote(found))
  }
  return notes
}
