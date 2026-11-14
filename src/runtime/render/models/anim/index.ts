/**
 * Character animation on top of the model view: an animation stack
 * (layers, weighted and synchronized blends, body-part masks, additive
 * clips, crossfades with curves, one-shots that return, events, root
 * motion), blend spaces, clip analysis (ground speed, footsteps, jumps) and
 * the character animator that turns plain intent into all of that.
 */
export { analyzeClip, type ClipAnalysis, type Footstep } from './analysis'
export { BlendSpace2D, gaitBlend, weights1D, type BlendPoint1D, type BlendPoint2D, type GaitOptions, type GaitPoint } from './blendspace'
export { AnimRig, BODY_MASKS, type BodyMaskName, type MaskInput } from './rig'
export { ClipSampler, Pose } from './sampler'
export { AnimationLayer, AnimationStack, ease, type AnimationEvent, type BlendOptions, type FadeCurve, type LayerMode, type LayerPlayOptions, type StackHost } from './stack'
export { CharacterAnimator, type ActionOptions, type CharacterAnimatorOptions, type CharacterState } from './character'
