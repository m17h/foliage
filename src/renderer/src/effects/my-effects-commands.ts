/**
 * My effects as commands (my-effects.ts): merged into the central command
 * table (shell/commands.ts) so Find (Mod+K) has them, and Claude's route to
 * My effects without a tool of its own (editor_command,
 * engine-rpc/editor-handlers.ts):
 *
 *   editor_command({ find: "my effects" })            lists `mine:<id>` rows, one per saved effect
 *   editor_command("mine:<id>")                        copies it into the project (answers with the path)
 *   editor_command("effects.saveMine", { effect })     saves a project effect or built-in there
 */
import { EffectComponentSchema } from '@shared/effects/format'
import { effectRefOf } from '@shared/effects/refs'
import type { EditorCommandRow } from '@shared/editor-rpc'
import type { Command } from '@/shell/commands'
import { shellStore } from '@/shell/shell-store'
import { sceneStore } from '@/store/scene'
import { addEffect } from './actions'
import { putMyEffectInProject, refreshMyEffects, revealMyEffect, saveToMyEffects, MINE_PREFIX, myEffectsStore } from './my-effects'
import { workbenchStore } from './workbench/store'

/** The effect in front: the workbench's, else the selected object's. */
function currentEffect(): string | null {
  if (shellStore.getState().screen === 'effect') {
    const ref = workbenchStore.getState().target?.ref
    if (ref) return ref
  }
  const scene = sceneStore.getState()
  const id = scene.selection[scene.selection.length - 1]
  const component = id ? scene.doc?.entities.find((e) => e.id === id)?.components.effect : undefined
  const parsed = component ? EffectComponentSchema.safeParse(component) : null
  return parsed?.success ? parsed.data.effect : null
}

type MyEffectsCommand = Command & { keywords?: string }

export const MY_EFFECTS_COMMANDS = {
  'effects.saveMine': {
    label: 'Save the effect to my effects',
    category: 'Edit',
    editor: true,
    keywords: 'my effects library keep save share particles every project favorite',
    enabled: () => !!currentEffect(),
    run: () => {
      const ref = currentEffect()
      if (ref) void saveToMyEffects(ref)
    },
  },
  'effects.revealMine': {
    label: 'Show my effects folder',
    category: 'File',
    keywords: 'my effects library folder saved particles open explorer finder',
    run: () => revealMyEffect(),
  },
} satisfies Record<string, MyEffectsCommand>

/** What the save command takes (editor_command args). */
export const SAVE_MINE_ARGS = '{ effect?: a project .effect.json or builtin:<id> (default: the workbench’s or the selected object’s), replace?: true, keepBoth?: true } (same name saved already: ask the person which)'

/** Claude's form of the save: no dialog; a name in use is an error that says to ask. */
export async function saveMineFor(args: Record<string, unknown>): Promise<void> {
  const ref = typeof args.effect === 'string' && args.effect.trim() ? effectRefOf(args.effect.trim()) : currentEffect()
  if (!ref) throw new Error('Say which effect: { effect: "effects/my.effect.json" } (or select an object that plays one).')
  const saved = await saveToMyEffects(ref, { onClash: args.replace === true ? 'replace' : args.keepBoth === true ? 'keep-both' : 'fail' })
  if (!saved) throw new Error('It was not saved.')
}

interface Row extends EditorCommandRow {
  keywords?: string
  run(args: Record<string, unknown>): void | Promise<void>
}

/** One row per saved effect: `mine:<id>` copies it into the project ({ add: true } also adds an object playing it). */
export function myEffectRows(): Row[] {
  return myEffectsStore.getState().list.map((e) => ({
    id: `${MINE_PREFIX}${e.id}`,
    label: `Use my effect “${e.name}” (${e.once ? 'plays once' : 'loops'}${e.source ? `, from ${e.source.project}` : ''}): copies it into the project`,
    where: 'Effect picker, My effects',
    args: '{ add?: true } (also add an object playing it)',
    keywords: `my effects saved effect particles ${e.name} ${e.description} ${e.category}`,
    run: async (args) => {
      const path = await putMyEffectInProject(e.id, { throws: true })
      if (path && args.add === true) addEffect(path, e.name)
    },
  }))
}

/** Reads the list before Claude asks for the rows (they are not kept loaded). */
export const loadMyEffectRows = () => refreshMyEffects()
