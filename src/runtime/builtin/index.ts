/**
 * Behaviors that come with the engine: attach them from the inspector or a
 * scene file like the project's own. They are written exactly like project
 * code (they import only "engine" and "three"), so a project can copy one
 * into its behaviors/ folder to change it: a project behavior with the same
 * name replaces the engine's everywhere, with the same parameters.
 */
import FirstPersonCharacter from './FirstPersonCharacter'
import ThirdPersonCamera from './ThirdPersonCamera'
import ThirdPersonCharacter from './ThirdPersonCharacter'
import Wanderer from './Wanderer'

/** Module path prefix of engine behaviors in the registry (`engine:ThirdPersonCharacter.ts`). */
export const BUILTIN_PREFIX = 'engine:'

/** File of each engine behavior, relative to the runtime folder (what "copy into the project" copies). */
export const BUILTIN_FILES: Readonly<Record<string, string>> = {
  ThirdPersonCharacter: 'builtin/ThirdPersonCharacter.ts',
  ThirdPersonCamera: 'builtin/ThirdPersonCamera.ts',
  FirstPersonCharacter: 'builtin/FirstPersonCharacter.ts',
  Wanderer: 'builtin/Wanderer.ts',
}

/** The engine behaviors as registry modules, after the project's (project names win). */
export const BUILTIN_MODULES: readonly { path: string; exports: Record<string, unknown> }[] = [
  { path: `${BUILTIN_PREFIX}ThirdPersonCharacter.ts`, exports: { default: ThirdPersonCharacter } },
  { path: `${BUILTIN_PREFIX}ThirdPersonCamera.ts`, exports: { default: ThirdPersonCamera } },
  { path: `${BUILTIN_PREFIX}FirstPersonCharacter.ts`, exports: { default: FirstPersonCharacter } },
  { path: `${BUILTIN_PREFIX}Wanderer.ts`, exports: { default: Wanderer } },
]
