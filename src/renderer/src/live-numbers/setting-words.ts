/**
 * Words on the screen that come from settings of the game's objects: a
 * villager's lines, a wish on a list, a gun's name. Found from what is on the
 * screen like the words of the code (words.ts), and changed where they belong:
 * on the object, or in a reusable object's own file when the game makes it
 * while playing.
 */
import type { BehaviorInfo, ParamSpec } from '@shared/behavior'
import { humanizeName } from '@shared/live-numbers/format'
import type { Entity, SceneDoc } from '@shared/scene'
import { commitEntities, entityById } from '@/panels/inspector/edit'
import { usePlayStore } from '@/store/play'
import { sceneStore } from '@/store/scene'
import { projectObjects } from '@/world/library'
import { isOriginalId, originalDoc, useOriginals } from '@/world/originals'
import { swapWordsOnScreen } from './store'

export interface SettingWords {
  setting: true
  id: string
  value: string
  /** The object, or a part of a reusable object's file (world/originals.ts). */
  entity: string
  /** Its name. */
  owner: string
  behavior: string
  /** The parameter, then the place in its list. */
  path: readonly (string | number)[]
  /** "Lines 3", "Wish". */
  label: string
}

/** Settings looked through at most (a very large scene). */
const MOST = 4000

/** Every text in a value the parameter's spec says is written by a person. */
function textsIn(spec: ParamSpec, value: unknown, path: (string | number)[], label: string, add: (path: (string | number)[], text: string, label: string) => void): void {
  if (spec.type === 'string') {
    if (typeof value === 'string' && /\p{L}/u.test(value)) add(path, value, label)
    return
  }
  if (spec.type !== 'list' || !Array.isArray(value)) return
  value.forEach((item, i) => {
    const at = `${spec.itemLabel ?? label} ${i + 1}`
    if (spec.fields && item && typeof item === 'object') {
      for (const [key, field] of Object.entries(spec.fields)) textsIn(field as ParamSpec, (item as Record<string, unknown>)[key], [...path, i, key], `${at}, ${(field.label ?? humanizeName(key)).toLowerCase()}`, add)
    } else if (spec.item) textsIn(spec.item as ParamSpec, item, [...path, i], at, add)
  })
}

export function wordsOfEntities(entities: readonly Entity[], infos: readonly BehaviorInfo[], out: SettingWords[] = []): SettingWords[] {
  const byName = new Map(infos.map((b) => [b.name, b]))
  for (const e of entities) {
    for (const [behavior, values] of Object.entries((e.components.behaviors ?? {}) as Record<string, Record<string, unknown>>)) {
      const specs = byName.get(behavior)?.params
      if (!specs) continue
      for (const [key, spec] of Object.entries(specs)) {
        if (out.length >= MOST) return out
        textsIn(spec, values?.[key] ?? spec.default, [key], spec.label ?? humanizeName(key), (path, value, label) => {
          out.push({ setting: true, id: `setting:${JSON.stringify([e.id, behavior, ...path])}`, value, entity: e.id, owner: e.name, behavior, path, label })
        })
      }
    }
  }
  return out
}

/** The texts in the settings of the open scene's objects, then of the project's reusable objects. */
export function settingWords(doc: SceneDoc | null, infos: readonly BehaviorInfo[]): SettingWords[] {
  const out = doc ? wordsOfEntities(doc.entities, infos) : []
  for (const { path } of projectObjects()) wordsOfEntities(originalDoc(path)?.entities ?? [], infos, out)
  return out
}

/** The same setting as it is now (null: it is gone). */
export function settingNow(id: string, infos: readonly BehaviorInfo[]): SettingWords | null {
  if (!id.startsWith('setting:')) return null
  const [entity] = JSON.parse(id.slice('setting:'.length)) as [string]
  const e = entityById(sceneStore.getState().doc, entity)
  return e ? (wordsOfEntities([e], infos).find((w) => w.id === id) ?? null) : null
}

const withText = (value: unknown, path: readonly (string | number)[], text: string): unknown => {
  if (!path.length) return text
  const [at, ...rest] = path
  if (Array.isArray(value)) return value.map((v, i) => (i === at ? withText(v, rest, text) : v))
  const record = (value ?? {}) as Record<string, unknown>
  return { ...record, [at!]: withText(record[at!], rest, text) }
}

/** Changes the words where they are set (one undo step); the ones on the screen now change too. */
export function commitSettingWords(words: SettingWords, text: string, infos: readonly BehaviorInfo[]): void {
  if (text === words.value) return
  const spec = infos.find((b) => b.name === words.behavior)?.params[String(words.path[0])]
  commitEntities(`Retype “${words.value.length > 30 ? `${words.value.slice(0, 29)}…` : words.value}”`, [words.entity], (e) => {
    const behaviors = (e.components.behaviors ?? {}) as Record<string, Record<string, unknown>>
    const own = behaviors[words.behavior]
    if (!own) return null
    // A list the object does not set itself starts from the behavior's own.
    const [key, ...rest] = words.path
    const from = own[key!] ?? spec?.default
    return { components: { behaviors: { ...behaviors, [words.behavior]: { ...own, [key!]: withText(from, rest, text) } } } as Entity['components'] }
  })
  follow(words.id, words.value, infos)
}

/** What each changed setting says on the screen now: undo and redo change it there too. */
let shown = new Map<string, string>()
let stop: (() => void) | null = null

function follow(id: string, before: string, infos: readonly BehaviorInfo[]): void {
  if (!shown.has(id)) shown.set(id, before)
  const sync = () => {
    for (const [key, said] of shown) {
      const now = settingNow(key, infos)?.value
      if (now === undefined || now === said) continue
      shown.set(key, now)
      if (!swapWordsOnScreen(said, now)) forgetShownSettings()
    }
  }
  if (!stop) {
    const scene = sceneStore.subscribe(sync)
    const originals = useOriginals.subscribe(sync)
    stop = () => {
      scene()
      originals()
    }
  }
  sync()
}

/** The words changed in settings, as this version of the scene has them (Compare): the screen says those. */
export function showSettingWordsOf(doc: SceneDoc | null): void {
  const infos = usePlayStore.getState().behaviors
  for (const [id, said] of shown) {
    const [entity] = JSON.parse(id.slice('setting:'.length)) as [string]
    const e = doc?.entities.find((x) => x.id === entity)
    const then = e && wordsOfEntities([e], infos).find((w) => w.id === id)?.value
    if (then === undefined || then === said) continue
    shown.set(id, then)
    swapWordsOnScreen(said, then)
  }
}

/** The game stopped: nothing is on the screen. */
export function forgetShownSettings(): void {
  stop?.()
  stop = null
  shown = new Map()
}

export const isSettingWords = (w: object): w is SettingWords => 'setting' in w
export const inOriginal = (w: SettingWords): boolean => isOriginalId(w.entity)
