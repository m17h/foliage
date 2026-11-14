/** Engine RPC for characters (agent tool `set_up_character`). */

export const CHARACTER_KINDS = ['third-person', 'first-person', 'npc', 'none'] as const
export type CharacterKind = (typeof CHARACTER_KINDS)[number]

/** Engine behavior each kind of character gets. */
export const KIND_BEHAVIOR: Record<Exclude<CharacterKind, 'none'>, string> = {
  'third-person': 'ThirdPersonCharacter',
  'first-person': 'FirstPersonCharacter',
  npc: 'Wanderer',
}

export interface CharacterSetupParams {
  /** Entity id showing a character model. */
  entity: string
  /** What to make it; 'none' only sets up its animations. Default 'third-person'. */
  as?: CharacterKind
  /** Copy missing animations from the installed packs. Default true. */
  fill?: boolean
  /** Third-person: put ThirdPersonCamera on the scene's camera, following this character. Default true. */
  camera?: boolean
  /** Behavior parameters (runSpeed, jumpHeight, mode...). */
  params?: Record<string, unknown>
  /** Situation -> clip: a clip name, a pack reference, words to search for ("heavy two-handed swing"), or "" for none. Written to the animator file. */
  clips?: Record<string, string>
  /** Copy the behavior into the project's behaviors/ folder to change its code. */
  eject?: boolean
  /** Also return a contact sheet of the character through stand, walk, run, sprint, jump, attack, hit, stop. */
  preview?: boolean
}

export interface CharacterSetupResult {
  entity: string
  model: string
  behavior: string | null
  /** Camera entity given ThirdPersonCamera, if any. */
  camera: string | null
  /** What plays in each situation (`how`: auto, set, off, missing; `fallback`: what a missing one uses). */
  clips: { situation: string; clips: string[]; how: string; fallback: string | null }[]
  /** Clips copied from packs into the project. */
  copied: string[]
  animatorFile: string | null
  ejected: string | null
  changed: string[]
  warnings: string[]
  seconds: number
  preview?: { png: string; frames: { label: string; t: number; state: string; action: string; clips: string }[] }
}

export interface CharacterRpcMethods {
  'character.setup': { params: CharacterSetupParams; result: CharacterSetupResult }
}

/** Behaviors that come with the engine (src/runtime/builtin). A project file with the same name replaces one. */
export const ENGINE_BEHAVIORS = ['ThirdPersonCharacter', 'ThirdPersonCamera', 'FirstPersonCharacter', 'Wanderer'] as const

/** Registry source of engine behaviors ("engine:ThirdPersonCharacter.ts"). */
export const isEngineSource = (source: string | undefined): boolean => !!source && source.startsWith('engine:')
