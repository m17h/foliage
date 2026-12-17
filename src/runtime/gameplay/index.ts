/**
 * The gameplay kit for game code (`engine`): health and damage, teams, hit
 * areas, fighting for characters, the enemy brain, path finding, the
 * inventory, checkpoints, links between objects and the HUD / dialog UI.
 * The engine behaviors (builtin/Health, Enemy, Pickup, Door, Talk, Hud...)
 * are made of these parts; a project's own behaviors can use them too.
 */
export { canHurt, HealthModel, MeleeCombo, MELEE_DEFAULTS, Dodge, DODGE_DEFAULTS, Cooldown } from './rules'
export type { DamageOutcome, HealthSettings, MeleeSettings, MeleeEvent, DodgeSettings } from './rules'
export { Brain, BRAIN_DEFAULTS } from './brain'
export type { BrainSettings, BrainSenses, BrainState, BrainIntent, BrainMove, IdleMode, AttackMode } from './brain'
export { findGridPath, OpenCache } from './nav'
export type { GridSearch, Point } from './nav'
export {
  PLAYER_BEHAVIORS,
  findPlayer,
  needsCollision,
  usableOf,
  usableInFront,
  type Usable,
  healthOf,
  damageOwner,
  teamOf,
  damage,
  heal,
  hitArea,
  iconFor,
  inventoryOf,
  stillInScene,
  setCheckpoint,
  checkpointOf,
  GAME_ACTIONS,
  onEvent,
  fire,
  ignoredEvent,
  linkTarget,
  runLink,
  setLoopRules,
  loopRules,
  playerDefeated,
  playerFell,
  levelFinished,
  carryLives,
  takeCarriedLives,
  takeRestarted,
  rewindLevel,
  levelEntry,
  type LoopRules,
} from './kit'
export { restartLevel, goToLevel, travelTo } from './loop'
export { remember, remembered, forget, savingOn, setSaving, saveProgress, continueGame, newGame, quitToTitle, changeScene, sceneFade, setSceneFade, sceneTransition, setSceneTransition, transitionFor, savesOf, titleShown, continuesByItself, inEditor, takeContinued, captureProgress, DEFAULT_FADE } from './progress'
export type { FadeSpec, ChangeSceneOptions } from './progress'
export { menuPressed, gameReadsPause, onFocusLost, focusLost } from './pause'
export type { RestartOptions, SceneChangeOptions } from './loop'
export { CharacterActions, FIGHT_PARAMS, spawnShot } from './actions'
export type { ActionHost, ActionState, ActionEvent, FightValues, ShotOptions } from './actions'
export { gameplayUI, GameplayUI, HUD_LOOKS, HUD_CORNERS } from './ui'
export type { HudLook, HudCorner, HudSettings, DialogPage, ScreenSpec, ScreenRow, LoopStatus, HelpSpec, HelpControl, UiSample } from './ui'
export { SCREEN_STYLE_PARAMS, DEFAULT_UI_STYLE, UI_PARTS, UI_PART_LABELS, UI_ANCHORS, styleFromParams, styledTheme } from './ui-style'
export type { UiStyle, UiPart, UiAnchor, PartPlace } from './ui-style'
export { SettingsMenu, shakingAmount, shakingOf } from './settings-menu'
export { ScreenShake } from '@shared/effects/shake'
export type { SettingsMenuOptions, SettingsItem } from './settings-menu'
export { iconSvg, BUILTIN_ICONS, isBuiltinIcon } from './icons'
export { NavAgent } from './agent'
export { variantArt } from './art'
export { DialogDriver, parsePages, holdPlayer } from './dialog'
export { arriveAt, takeArrival, peekArrival } from './travel'
export { Mover } from './mover'
export { PathTravel } from './path-travel'
export type { PathTravelMode, PathTravelOptions } from './path-travel'
export { FallGuard } from './fall'
export { behaviorSettings, controlsHint, fillHint, levelHasTargets, levelHasUsables, levelThreat, playerAbilities, playerCanDefeat, playerCanFall } from './help'
export type { ControlHint, PlayerAbilities } from './help'
export type { MoverOptions, MoverPlane } from './mover'
export type { NavAgentOptions } from './agent'
export type { DamageInfo, HurtEvent, HealthApi, Inventory, InventoryItem, Link } from './types'
