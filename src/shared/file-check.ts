/**
 * One place that knows every project file kind the editor reads and checks a
 * file's text the way the editor will. The agent host runs it after the
 * agent writes or edits a file (a PostToolUse hook), so a wrong file is
 * answered right where the agent reads its own tool results, naming the file,
 * the field and what is allowed, instead of only showing in the editor.
 */
import { parseScene, SCENE_FILE_SUFFIX } from './scene'
import { parseSliders, SLIDERS_FILE } from './sliders/format'
import { MATERIAL_FILE_SUFFIX, parseMaterialFile } from './material'
import { EFFECT_FILE_SUFFIX, parseEffect } from './effects/format'
import { OBJECT_FILE_SUFFIX, parseObject } from './objects/format'
import { parseTerrainDoc, TERRAIN_FILE_SUFFIX } from './terrain/format'
import { parseSpriteSheet } from './sprite'
import { parseRig, parseRigAnims, RIG_ANIMS_SUFFIX, RIG_FILE_SUFFIX } from './rig/format'
import { BOARD_SUFFIX, parseBoard } from './board'
import { CONTROLS_FILE, parseControls } from './controls'
import { ANIMATOR_SUFFIX, parseAnimatorFile } from './animator/format'
import { MOTION_SIDECAR_SUFFIX, parseSidecar } from './motion/format'
import { parsePixelDoc, PIXEL_FILE_SUFFIX } from './pixel/format'
import { BAKE_FILE_SUFFIX, parseBakeRecipe } from './bake/recipe'
import { parseSound, SOUND_FILE_SUFFIX } from './sound/format'
import { parseSoundBook, SOUND_BOOK_FILE } from './sound/book'
import { soundNameProblem } from './sound/names'
import { SONG_FILE_SUFFIX } from './music/format'
import { handChanged } from './music/edit'
import { parseAnySong } from './program/song'
import { parseUiDoc, UI_DOC_SUFFIX } from './ui-doc/format'
import { handDropped } from './ui-doc/edit'
import { effectHandDropped } from './effects/edit'
import { FILTER_SUFFIX, parseFilter } from './filters/format'
import { DATA_SUFFIX, INVENTORY_SUFFIX, parseDataTable, parseInventory } from './game-data/format'

type Result = { ok: boolean; error?: string; warnings?: string[] }

interface Kind {
  name: string
  /** Matches a project-relative path (forward slashes, any case). */
  test(path: string): boolean
  parse(text: string): Result
  /** Where to read about it. */
  topic?: string
  /** Problems with a change from the file's text before (what the user set by hand that it dropped). */
  compare?(before: string, after: string): string | null
  /** Listed by name for the person: what a missing or generic name is answered with. */
  named?: 'song' | 'sound'
}

const suffix = (s: string) => (path: string) => path.toLowerCase().endsWith(s)
const rootFile = (name: string) => (path: string) => path.toLowerCase() === name

const KINDS: Kind[] = [
  { name: 'scene', test: suffix(SCENE_FILE_SUFFIX), parse: parseScene },
  { name: 'sliders file', test: rootFile(SLIDERS_FILE), parse: parseSliders, topic: 'sliders' },
  { name: 'material', test: suffix(MATERIAL_FILE_SUFFIX), parse: parseMaterialFile, topic: 'materials' },
  { name: 'effect', test: suffix(EFFECT_FILE_SUFFIX), parse: parseEffect, topic: 'effects', compare: effectHandKept },
  { name: 'reusable object', test: suffix(OBJECT_FILE_SUFFIX), parse: parseObject, topic: 'objects' },
  { name: 'terrain', test: suffix(TERRAIN_FILE_SUFFIX), parse: parseTerrainDoc, topic: 'terrain' },
  { name: 'sprite sheet', test: suffix('.sprite.json'), parse: parseSpriteSheet, topic: 'sprites' },
  { name: 'layered character', test: suffix(RIG_FILE_SUFFIX), parse: parseRig, topic: 'layered-characters' },
  { name: 'animation set', test: suffix(RIG_ANIMS_SUFFIX), parse: parseRigAnims, topic: 'layered-characters' },
  { name: 'board', test: suffix(BOARD_SUFFIX), parse: (text) => parseBoard(text), topic: 'boards' },
  { name: 'controls file', test: rootFile(CONTROLS_FILE), parse: parseControls },
  { name: 'animator file', test: suffix(ANIMATOR_SUFFIX), parse: parseAnimatorFile, topic: 'characters' },
  { name: 'motion sidecar', test: suffix(MOTION_SIDECAR_SUFFIX), parse: parseSidecar, topic: 'models' },
  { name: 'pixel document', test: suffix(PIXEL_FILE_SUFFIX), parse: (text) => parsePixelDoc(text), topic: 'pixel-art' },
  { name: 'bake recipe', test: suffix(BAKE_FILE_SUFFIX), parse: parseBakeRecipe, topic: 'pixel-art-from-3d' },
  { name: 'sound', test: suffix(SOUND_FILE_SUFFIX), parse: parseSound, topic: 'sound', named: 'sound', compare: soundHandKept },
  { name: 'song', test: suffix(SONG_FILE_SUFFIX), parse: readSong, topic: 'music', named: 'song', compare: songHandKept },
  { name: 'sound list', test: rootFile(SOUND_BOOK_FILE), parse: parseSoundBook, topic: 'sound' },
  { name: 'UI document (screen)', test: suffix(UI_DOC_SUFFIX), parse: parseUiDoc, topic: 'ui', compare: uiHandKept },
  { name: 'screen filter', test: suffix(FILTER_SUFFIX), parse: parseFilter, topic: 'filters' },
  { name: 'table (game data)', test: suffix(DATA_SUFFIX), parse: parseDataTable, topic: 'data' },
  { name: 'inventory (game data)', test: suffix(INVENTORY_SUFFIX), parse: parseInventory, topic: 'data' },
]

/**
 * A UI document's fields the user set by hand (`hand`) that a write changed or dropped: the user's
 * work is lost unless they are put back. Null when everything set by hand is as it was.
 */
export function uiHandKept(before: string, after: string): string | null {
  const a = parseUiDoc(before)
  const b = parseUiDoc(after)
  if (!a.ok || !b.ok || !a.doc.hand || !Object.keys(a.doc.hand).length) return null
  const dropped = handDropped(a.doc, b.doc)
  if (!dropped.length) return null
  return `The user set these by hand and this write changed or dropped them: ${dropped.slice(0, 12).join(', ')}. Put them back as they were (and keep their "hand" entries), unless the user asked to change exactly these; ui_screen keeps them for you (force: true only when asked).`
}

/**
 * An effect's fields the user set by hand (`hand`) that a write changed or dropped. Null when
 * everything set by hand is as it was.
 */
export function effectHandKept(before: string, after: string): string | null {
  let a: unknown
  let b: unknown
  try {
    a = JSON.parse(before)
    b = JSON.parse(after)
  } catch {
    return null
  }
  if (!a || typeof a !== 'object' || Array.isArray(a) || !b || typeof b !== 'object' || Array.isArray(b)) return null
  const dropped = effectHandDropped(a as Record<string, unknown>, b as Record<string, unknown>)
  if (!dropped.length) return null
  return `The user set these by hand and this write changed or dropped them: ${dropped.slice(0, 12).join(', ')}. Put them back as they were (and keep the "hand" record), unless the user asked to change exactly these; view_effect set keeps them for you (force: true only when asked).`
}

/** A song, without its note on ignored fields: `checkKind` finds those itself. */
function readSong(text: string): Result {
  const r = parseAnySong(text)
  return r.ok ? { ...r, warnings: r.warnings.filter((w) => !w.startsWith('Not part of')) } : r
}

/** A song's settings the user made by hand (`hand`) that a write changed or dropped. Null when all are as they were. */
export function songHandKept(before: string, after: string): string | null {
  const [a, b] = [parseAnySong(before), parseAnySong(after)]
  if (!a.ok || !b.ok) return null
  return handWords(handChanged(a.doc, b.doc))
}

/** The same for a sound file. */
export function soundHandKept(before: string, after: string): string | null {
  const [a, b] = [parseSound(before), parseSound(after)]
  return a.ok && b.ok ? handWords(handChanged(a.doc, b.doc)) : null
}

function handWords(lost: { at: string; was: unknown }[]): string | null {
  if (!lost.length) return null
  return `The user set these by hand and this write changed or dropped them: ${lost.slice(0, 12).map(({ at, was }) => `${at} (${was === undefined ? 'nothing' : JSON.stringify(was).slice(0, 60)})`).join(', ')}. Put them back as they were (and keep the "hand" list), unless the user asked to change exactly these; compose_song keeps them for you (force: true only when asked).`
}

/** Paths of object fields in `raw` that are gone from what it was read as (at most 8). */
export function droppedFields(raw: unknown, parsed: unknown, path = '', out: string[] = []): string[] {
  if (out.length >= 8 || !raw || typeof raw !== 'object' || !parsed || typeof parsed !== 'object') return out
  if (Array.isArray(raw)) {
    if (Array.isArray(parsed) && parsed.length === raw.length) raw.forEach((item, i) => droppedFields(item, parsed[i], `${path}${path ? '.' : ''}${i}`, out))
    return out
  }
  for (const [key, value] of Object.entries(raw)) {
    const at = `${path}${path ? '.' : ''}${key}`
    if (!Object.hasOwn(parsed, key)) { if (out.length < 8) out.push(at) }
    else droppedFields(value, (parsed as Record<string, unknown>)[key], at, out)
  }
  return out
}

/** Whether a file keeps a record of what the user set by hand (`hand`: effects, UI documents), which a write is compared with. */
export function keepsHandRecord(path: string): boolean {
  const p = path.replaceAll('\\', '/').replace(/^\.\//, '')
  return !!KINDS.find((k) => k.test(p))?.compare
}

/**
 * Whether `text` reads as a valid file of the kind `path` names, for files that keep a `hand`
 * record: only a valid text says what the user set by hand, so a write after a broken one is
 * compared with the last valid one (main/agent/hand-baselines.ts).
 */
export function validHandText(path: string, text: string): boolean {
  const p = path.replaceAll('\\', '/').replace(/^\.\//, '')
  const kind = KINDS.find((k) => k.test(p))
  if (!kind?.compare) return false
  try {
    return kind.parse(text).ok
  } catch {
    return false
  }
}

/** The kind of a project file the editor reads, or null for files it does not check. */
export function projectFileKind(path: string): string | null {
  const p = path.replaceAll('\\', '/').replace(/^\.\//, '')
  return KINDS.find((k) => k.test(p))?.name ?? null
}

/**
 * Checks a project file as the editor reads it. Null when it is fine or not a
 * kind the editor reads; otherwise a message for the agent: which file, what
 * is wrong, that the editor keeps the last good version, and where to read more.
 */
export function checkProjectFile(path: string, text: string, before?: string | null): string | null {
  const p = path.replaceAll('\\', '/').replace(/^\.\//, '')
  const kind = KINDS.find((k) => k.test(p))
  if (!kind) return null
  // What the user set by hand that the write lost comes first: it is their work.
  const lost = before && kind.compare ? kind.compare(before, text) : null
  const checked = checkKind(kind, p, text)
  return lost ? `${p}: ${lost}${checked ? `\n${checked}` : ''}` : checked
}

function checkKind(kind: Kind, p: string, text: string): string | null {
  let result: Result
  try {
    result = kind.parse(text)
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  if (result.ok) {
    // Read, but fields it does not know are dropped and some values were fixed up: say so, or the agent
    // believes a setting it wrote is in effect.
    let raw: unknown = null
    try { raw = JSON.parse(text) } catch { /* parsed already */ }
    const parsed = Object.entries(result).find(([key, value]) => !['ok', 'error', 'warnings'].includes(key) && value && typeof value === 'object')?.[1]
    const ignored = raw && parsed ? droppedFields(raw, parsed) : []
    const unnamed = kind.named ? soundNameProblem((raw as { name?: unknown } | null)?.name, kind.named) : null
    const notes = [...(ignored.length ? [`not part of the format, so ignored: ${ignored.join(', ')}`] : []), ...(result.warnings ?? []).slice(0, 6)]
    const changes = notes.length ? `${p} was read with changes: ${notes.join('; ')}.${kind.topic ? ` Fields: engine_reference("${kind.topic}").` : ''}` : null
    return unnamed ? `${p}: ${unnamed}${changes ? `\n${changes}` : ''}` : changes
  }
  const error = (result.error ?? 'it could not be read').trim()
  return `${p} is not a valid ${kind.name}, so the editor cannot use it (it keeps showing the last good version): ${error}${kind.topic ? ` Fields: engine_reference("${kind.topic}").` : ''}`
}
