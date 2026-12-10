/**
 * Behaviors that come with the engine: attach them from the inspector or a
 * scene file like the project's own. They are written exactly like project
 * code (they import only "engine" and "three"), so a project can copy one
 * into its behaviors/ folder to change it: a project behavior with the same
 * name replaces the engine's everywhere, with the same parameters.
 */
import FirstPersonCharacter from './FirstPersonCharacter'
import ThirdPersonCamera from './ThirdPersonCamera'
import AngleCamera from './AngleCamera'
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
// The gameplay kit (see gameplay/).
import Health from './Health'
import Enemy from './Enemy'
import Companion from './Companion'
import Projectile from './Projectile'
import Hazard from './Hazard'
import Pickup from './Pickup'
import Door from './Door'
import Switch from './Switch'
import Chest from './Chest'
import Breakable from './Breakable'
import Checkpoint from './Checkpoint'
import TriggerArea from './TriggerArea'
import Talk from './Talk'
import Sign from './Sign'
import Teleport from './Teleport'
import CameraZone from './CameraZone'
import Timer from './Timer'
import Sequence from './Sequence'
import DayNightClock from './DayNightClock'
import Hud from './Hud'
import GameRules from './GameRules'
import ScreenStyle from './ScreenStyle'
import UiScreen from './UiScreen'

/** Module path prefix of engine behaviors in the registry (`engine:ThirdPersonCharacter.ts`). */
export const BUILTIN_PREFIX = 'engine:'

/** File of each engine behavior, relative to the runtime folder (what "copy into the project" copies). */
export const BUILTIN_FILES: Readonly<Record<string, string>> = {
  ThirdPersonCharacter: 'builtin/ThirdPersonCharacter.ts',
  ThirdPersonCamera: 'builtin/ThirdPersonCamera.ts',
  AngleCamera: 'builtin/AngleCamera.ts',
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
  Health: 'builtin/Health.ts',
  Enemy: 'builtin/Enemy.ts',
  Companion: 'builtin/Companion.ts',
  Projectile: 'builtin/Projectile.ts',
  Hazard: 'builtin/Hazard.ts',
  Pickup: 'builtin/Pickup.ts',
  Door: 'builtin/Door.ts',
  Switch: 'builtin/Switch.ts',
  Chest: 'builtin/Chest.ts',
  Breakable: 'builtin/Breakable.ts',
  Checkpoint: 'builtin/Checkpoint.ts',
  TriggerArea: 'builtin/TriggerArea.ts',
  Talk: 'builtin/Talk.ts',
  Sign: 'builtin/Sign.ts',
  Teleport: 'builtin/Teleport.ts',
  CameraZone: 'builtin/CameraZone.ts',
  Timer: 'builtin/Timer.ts',
  Sequence: 'builtin/Sequence.ts',
  DayNightClock: 'builtin/DayNightClock.ts',
  Hud: 'builtin/Hud.ts',
  GameRules: 'builtin/GameRules.ts',
  ScreenStyle: 'builtin/ScreenStyle.ts',
  UiScreen: 'builtin/UiScreen.ts',
}

/** The engine behaviors as registry modules, after the project's (project names win). */
export const BUILTIN_MODULES: readonly { path: string; exports: Record<string, unknown> }[] = [
  { path: `${BUILTIN_PREFIX}ThirdPersonCharacter.ts`, exports: { default: ThirdPersonCharacter } },
  { path: `${BUILTIN_PREFIX}ThirdPersonCamera.ts`, exports: { default: ThirdPersonCamera } },
  { path: `${BUILTIN_PREFIX}AngleCamera.ts`, exports: { default: AngleCamera } },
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
  { path: `${BUILTIN_PREFIX}Health.ts`, exports: { default: Health } },
  { path: `${BUILTIN_PREFIX}Enemy.ts`, exports: { default: Enemy } },
  { path: `${BUILTIN_PREFIX}Companion.ts`, exports: { default: Companion } },
  { path: `${BUILTIN_PREFIX}Projectile.ts`, exports: { default: Projectile } },
  { path: `${BUILTIN_PREFIX}Hazard.ts`, exports: { default: Hazard } },
  { path: `${BUILTIN_PREFIX}Pickup.ts`, exports: { default: Pickup } },
  { path: `${BUILTIN_PREFIX}Door.ts`, exports: { default: Door } },
  { path: `${BUILTIN_PREFIX}Switch.ts`, exports: { default: Switch } },
  { path: `${BUILTIN_PREFIX}Chest.ts`, exports: { default: Chest } },
  { path: `${BUILTIN_PREFIX}Breakable.ts`, exports: { default: Breakable } },
  { path: `${BUILTIN_PREFIX}Checkpoint.ts`, exports: { default: Checkpoint } },
  { path: `${BUILTIN_PREFIX}TriggerArea.ts`, exports: { default: TriggerArea } },
  { path: `${BUILTIN_PREFIX}Talk.ts`, exports: { default: Talk } },
  { path: `${BUILTIN_PREFIX}Sign.ts`, exports: { default: Sign } },
  { path: `${BUILTIN_PREFIX}Teleport.ts`, exports: { default: Teleport } },
  { path: `${BUILTIN_PREFIX}CameraZone.ts`, exports: { default: CameraZone } },
  { path: `${BUILTIN_PREFIX}Timer.ts`, exports: { default: Timer } },
  { path: `${BUILTIN_PREFIX}Sequence.ts`, exports: { default: Sequence } },
  { path: `${BUILTIN_PREFIX}DayNightClock.ts`, exports: { default: DayNightClock } },
  { path: `${BUILTIN_PREFIX}Hud.ts`, exports: { default: Hud } },
  { path: `${BUILTIN_PREFIX}GameRules.ts`, exports: { default: GameRules } },
  { path: `${BUILTIN_PREFIX}ScreenStyle.ts`, exports: { default: ScreenStyle } },
  { path: `${BUILTIN_PREFIX}UiScreen.ts`, exports: { default: UiScreen } },
]
