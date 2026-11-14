/** The code of the engine's behaviors, as copied into a project to change them (they import only "engine" and "three"). */
import firstPerson from '@runtime/builtin/FirstPersonCharacter.ts?raw'
import thirdPersonCamera from '@runtime/builtin/ThirdPersonCamera.ts?raw'
import thirdPerson from '@runtime/builtin/ThirdPersonCharacter.ts?raw'
import wanderer from '@runtime/builtin/Wanderer.ts?raw'
import spawner from '@runtime/builtin/Spawner.ts?raw'
import platformerCharacter from '@runtime/builtin/PlatformerCharacter.ts?raw'
import topDownCharacter from '@runtime/builtin/TopDownCharacter.ts?raw'
import followCamera2D from '@runtime/builtin/FollowCamera2D.ts?raw'
import patroller from '@runtime/builtin/Patroller.ts?raw'
import oneWayPlatform from '@runtime/builtin/OneWayPlatform.ts?raw'
import movingPlatform from '@runtime/builtin/MovingPlatform.ts?raw'
import ladder from '@runtime/builtin/Ladder.ts?raw'

export const BUILTIN_SOURCES: Readonly<Record<string, string>> = {
  ThirdPersonCharacter: thirdPerson,
  ThirdPersonCamera: thirdPersonCamera,
  FirstPersonCharacter: firstPerson,
  Wanderer: wanderer,
  Spawner: spawner,
  PlatformerCharacter: platformerCharacter,
  TopDownCharacter: topDownCharacter,
  FollowCamera2D: followCamera2D,
  Patroller: patroller,
  OneWayPlatform: oneWayPlatform,
  MovingPlatform: movingPlatform,
  Ladder: ladder,
}
