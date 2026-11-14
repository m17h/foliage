/** The code of the engine's behaviors, as copied into a project to change them (they import only "engine" and "three"). */
import firstPerson from '@runtime/builtin/FirstPersonCharacter.ts?raw'
import thirdPersonCamera from '@runtime/builtin/ThirdPersonCamera.ts?raw'
import thirdPerson from '@runtime/builtin/ThirdPersonCharacter.ts?raw'
import wanderer from '@runtime/builtin/Wanderer.ts?raw'

export const BUILTIN_SOURCES: Readonly<Record<string, string>> = {
  ThirdPersonCharacter: thirdPerson,
  ThirdPersonCamera: thirdPersonCamera,
  FirstPersonCharacter: firstPerson,
  Wanderer: wanderer,
}
