/** Engine RPC for characters (agent tool `set_up_character`). */

/** 3D models: third-person, first-person, npc (Wanderer). 2D sprites: platformer, top-down, npc (Patroller). */
export const CHARACTER_KINDS = ['third-person', 'first-person', 'npc', 'none', 'platformer', 'top-down'] as const
export type CharacterKind = (typeof CHARACTER_KINDS)[number]

/** Engine behavior each kind of character gets. */
export const KIND_BEHAVIOR: Record<Exclude<CharacterKind, 'none' | 'platformer' | 'top-down'>, string> = {
  'third-person': 'ThirdPersonCharacter',
  'first-person': 'FirstPersonCharacter',
  // The gameplay kit's enemy (guard, patrol or wander, then chase and fight; Health added with it). Wanderer still works by hand.
  npc: 'Enemy',
}

/** Engine behavior of each kind of 2D character (a sprite). */
export const KIND_BEHAVIOR_2D: Record<'platformer' | 'top-down' | 'npc', string> = {
  platformer: 'PlatformerCharacter',
  'top-down': 'TopDownCharacter',
  // The gameplay kit's enemy brain (guard, patrol, wander, chase, attack); Patroller still works when attached by hand.
  npc: 'Enemy',
}

export interface CharacterSetupParams {
  /** Entity id showing a character model (3D) or a sprite (2D). */
  entity: string
  /** What to make it; 'none' only sets up its animations. Default 'third-person' (3D), by the scene's gravity (2D sprites: platformer or top-down). */
  as?: CharacterKind
  /** Copy missing animations from the installed packs. Default true. */
  fill?: boolean
  /**
   * Third-person: the scene's camera follows this character. true (default): ThirdPersonCamera
   * (behind it, the mouse turns it); "angled": AngleCamera (a fixed angle above: 2.5D,
   * isometric-style, top-down 3D); false: the camera is left as it is.
   */
  camera?: boolean | 'angled'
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
export const ENGINE_BEHAVIORS = ['ThirdPersonCharacter', 'ThirdPersonCamera', 'FirstPersonCharacter', 'Wanderer', 'Spawner', 'PlatformerCharacter', 'TopDownCharacter', 'FollowCamera2D', 'Patroller', 'OneWayPlatform', 'MovingPlatform', 'Ladder', 'Health', 'Enemy', 'Companion', 'Projectile', 'Hazard', 'Pickup', 'Door', 'Switch', 'Chest', 'Breakable', 'Checkpoint', 'TriggerArea', 'Talk', 'Sign', 'Teleport', 'CameraZone', 'Timer', 'DayNightClock', 'Hud', 'GameRules', 'ScreenStyle', 'UiScreen'] as const

/** Registry source of engine behaviors ("engine:ThirdPersonCharacter.ts"). */
export const isEngineSource = (source: string | undefined): boolean => !!source && source.startsWith('engine:')
