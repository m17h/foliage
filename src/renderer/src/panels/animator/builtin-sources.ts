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
import kitHealth from '@runtime/builtin/Health.ts?raw'
import kitEnemy from '@runtime/builtin/Enemy.ts?raw'
import kitCompanion from '@runtime/builtin/Companion.ts?raw'
import kitProjectile from '@runtime/builtin/Projectile.ts?raw'
import kitHazard from '@runtime/builtin/Hazard.ts?raw'
import kitPickup from '@runtime/builtin/Pickup.ts?raw'
import kitDoor from '@runtime/builtin/Door.ts?raw'
import kitSwitch from '@runtime/builtin/Switch.ts?raw'
import kitChest from '@runtime/builtin/Chest.ts?raw'
import kitBreakable from '@runtime/builtin/Breakable.ts?raw'
import kitCheckpoint from '@runtime/builtin/Checkpoint.ts?raw'
import kitTriggerArea from '@runtime/builtin/TriggerArea.ts?raw'
import kitTalk from '@runtime/builtin/Talk.ts?raw'
import kitSign from '@runtime/builtin/Sign.ts?raw'
import kitTeleport from '@runtime/builtin/Teleport.ts?raw'
import kitCameraZone from '@runtime/builtin/CameraZone.ts?raw'
import kitTimer from '@runtime/builtin/Timer.ts?raw'
import kitDayNightClock from '@runtime/builtin/DayNightClock.ts?raw'
import kitHud from '@runtime/builtin/Hud.ts?raw'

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
  Health: kitHealth,
  Enemy: kitEnemy,
  Companion: kitCompanion,
  Projectile: kitProjectile,
  Hazard: kitHazard,
  Pickup: kitPickup,
  Door: kitDoor,
  Switch: kitSwitch,
  Chest: kitChest,
  Breakable: kitBreakable,
  Checkpoint: kitCheckpoint,
  TriggerArea: kitTriggerArea,
  Talk: kitTalk,
  Sign: kitSign,
  Teleport: kitTeleport,
  CameraZone: kitCameraZone,
  Timer: kitTimer,
  DayNightClock: kitDayNightClock,
  Hud: kitHud,
}
