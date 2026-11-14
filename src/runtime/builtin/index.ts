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
import Spawner from './Spawner'
import PlatformerCharacter from './PlatformerCharacter'
import TopDownCharacter from './TopDownCharacter'
import FollowCamera2D from './FollowCamera2D'
import Patroller from './Patroller'
import OneWayPlatform from './OneWayPlatform'
import MovingPlatform from './MovingPlatform'
import Ladder from './Ladder'

/** Module path prefix of engine behaviors in the registry (`engine:ThirdPersonCharacter.ts`). */
export const BUILTIN_PREFIX = 'engine:'

/** File of each engine behavior, relative to the runtime folder (what "copy into the project" copies). */
export const BUILTIN_FILES: Readonly<Record<string, string>> = {
  ThirdPersonCharacter: 'builtin/ThirdPersonCharacter.ts',
  ThirdPersonCamera: 'builtin/ThirdPersonCamera.ts',
  FirstPersonCharacter: 'builtin/FirstPersonCharacter.ts',
  Wanderer: 'builtin/Wanderer.ts',
  Spawner: 'builtin/Spawner.ts',
  PlatformerCharacter: 'builtin/PlatformerCharacter.ts',
  TopDownCharacter: 'builtin/TopDownCharacter.ts',
  FollowCamera2D: 'builtin/FollowCamera2D.ts',
  Patroller: 'builtin/Patroller.ts',
  OneWayPlatform: 'builtin/OneWayPlatform.ts',
  MovingPlatform: 'builtin/MovingPlatform.ts',
  Ladder: 'builtin/Ladder.ts',
}

/** The engine behaviors as registry modules, after the project's (project names win). */
export const BUILTIN_MODULES: readonly { path: string; exports: Record<string, unknown> }[] = [
  { path: `${BUILTIN_PREFIX}ThirdPersonCharacter.ts`, exports: { default: ThirdPersonCharacter } },
  { path: `${BUILTIN_PREFIX}ThirdPersonCamera.ts`, exports: { default: ThirdPersonCamera } },
  { path: `${BUILTIN_PREFIX}FirstPersonCharacter.ts`, exports: { default: FirstPersonCharacter } },
  { path: `${BUILTIN_PREFIX}Wanderer.ts`, exports: { default: Wanderer } },
  { path: `${BUILTIN_PREFIX}Spawner.ts`, exports: { default: Spawner } },
  { path: `${BUILTIN_PREFIX}PlatformerCharacter.ts`, exports: { default: PlatformerCharacter } },
  { path: `${BUILTIN_PREFIX}TopDownCharacter.ts`, exports: { default: TopDownCharacter } },
  { path: `${BUILTIN_PREFIX}FollowCamera2D.ts`, exports: { default: FollowCamera2D } },
  { path: `${BUILTIN_PREFIX}Patroller.ts`, exports: { default: Patroller } },
  { path: `${BUILTIN_PREFIX}OneWayPlatform.ts`, exports: { default: OneWayPlatform } },
  { path: `${BUILTIN_PREFIX}MovingPlatform.ts`, exports: { default: MovingPlatform } },
  { path: `${BUILTIN_PREFIX}Ladder.ts`, exports: { default: Ladder } },
]
