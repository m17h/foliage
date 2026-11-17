/**
 * Helpers of the engine's 2D characters, also for game code (`engine`):
 * the movement motors, the animation chooser and the sprite animator.
 */
export { PlatformerMotor, PLATFORMER_DEFAULTS, TopDownMotor, TOP_DOWN_DEFAULTS, GridMotor } from './motor'
export type { PlatformerSettings, PlatformerInput, PlatformerContact, PlatformerState, PlatformerEvent, TopDownSettings } from './motor'
export { SpriteAnimator2D } from './animator'
export type { ShowOptions } from './animator'
export { planAnimations, facingFromVector, clipForFacing, describePlan, comboClips, SITUATIONS_2D, SITUATION_LABELS, NONE_CHOICE } from '@shared/character2d/animations'
export type { AnimationPlan, Situation2D, SituationPlan, ClipChoice } from '@shared/character2d/animations'
export { touching, sideProbe, colliderExtent, isEnemy, passesThroughEnemies } from './probe'
