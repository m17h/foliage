/**
 * Engine RPC for characters (see shared/animator/rpc): makes an entity with
 * a character model playable in one call. Missing animations come from the
 * installed packs (only the clips used are copied into the project), the
 * choices the agent asked for go to `<model>.animator.json`, the entity gets
 * a kinematic body, a capsule and the engine behavior (one undo step), and
 * a third-person character's camera follows it.
 */
import { z } from 'zod'
import { animatorPathFor, isSituation, type AnimatorFile, type ClipCandidate } from '@shared/animator'
import { CHARACTER_KINDS, KIND_BEHAVIOR, type CharacterRpcMethods, type CharacterSetupResult } from '@shared/animator/rpc'
import { BodyComponentSchema, isModelPath, type Entity } from '@shared/scene'
import { findEntity } from '@shared/scene-ops'
import { newBehaviorSettings } from '@shared/gameplay/kit-defaults'
import { bridge } from '@/lib/bridge'
import { editorModelAssets } from '@/lib/model-assets'
import { readProjectText } from '@/lib/project-files'
import { sceneStore } from '@/store/scene'
import { copyPackClips, describeAssignment, KIND_SITUATIONS, modelCandidates, packCandidates, planAnimator, readAnimatorFile, resolveChoice, writeAnimatorFile } from '@/panels/animator/animator-plan'
import { characterSheet } from '@/panels/animator/preview-sheet'
import { customizeBehavior } from '@/panels/animator/customize'
import { setUpCharacter2D } from '@/characters2d/setup'
import { angleFraming } from './angle-framing'

type Handlers = { [M in keyof CharacterRpcMethods]: (params: CharacterRpcMethods[M]['params']) => Promise<CharacterRpcMethods[M]['result']> }

export const characterHandlers: Handlers = {
  async 'character.setup'(p) {
    const started = performance.now()
    const store = sceneStore.getState()
    const doc = store.doc
    if (!doc) throw new Error('No scene is open in the editor.')
    const entity = findEntity(doc, p.entity)
    if (!entity) throw new Error(`Entity "${p.entity}" does not exist.`)
    // A sprite (2D): the engine's 2D characters (characters2d/setup.ts).
    if (!entity.components.model && entity.components.sprite) return setUpCharacter2D(p, entity)
    const model = entity.components.model?.file
    if (!model || !isModelPath(model)) throw new Error(`Entity "${entity.name}" shows no 3D model: give it a model component with a .glb character first.`)
    if (p.as === 'platformer' || p.as === 'top-down') throw new Error(`"${p.as}" is for 2D sprites; a 3D model is third-person, first-person or npc.`)
    const kind = p.as ?? 'third-person'
    const assets = editorModelAssets()
    await assets.whenSettled([model])
    let template = assets.get(model).data
    if (!template) throw new Error(assets.get(model).error ?? `"${model}" did not load.`)
    if (!template.skinned) throw new Error(`"${model}" has no skeleton, so it can't play character animations. Make it on the engine's humanoid (Blender: foliage.humanoid()).`)
    const warnings: string[] = []
    const changed: string[] = []
    const packs = window.bridge ? await bridge.invoke('motion:listPacks') : []

    // 1. The agent's own choices go to the animator file (names, pack clips, or descriptions searched for).
    const { file, error } = await readAnimatorFile(model)
    if (error) throw new Error(`"${animatorPathFor(model)}" can't be read (${error}); fix or delete it first.`)
    let next: AnimatorFile = { ...file, clips: { ...(file.clips ?? {}) } }
    const fromPacks: ClipCandidate[] = []
    let wroteFile = false
    if (p.clips && Object.keys(p.clips).length) {
      const candidates = [...modelCandidates(template), ...packCandidates(packs)]
      for (const [situation, value] of Object.entries(p.clips)) {
        if (value === '') {
          next.clips![situation] = ''
          continue
        }
        const picked = resolveChoice(value, candidates)
        if (!picked) {
          warnings.push(`Nothing matches "${value}" for ${situation}; it keeps its automatic choice.`)
          continue
        }
        if (!picked.available) fromPacks.push(picked)
        next.clips![situation] = picked.name
        if (!isSituation(situation)) next = { ...next, actions: { ...(next.actions ?? {}), [situation]: { ...(next.actions?.[situation] ?? {}) } } }
      }
      wroteFile = true
    }
    const copied: string[] = []
    if (fromPacks.length) copied.push(...(await copyPackClips(model, fromPacks)))
    if (wroteFile) {
      await writeAnimatorFile(model, next)
      changed.push(`wrote ${animatorPathFor(model)}`)
    }

    // 2. Whatever is still missing for this kind of character comes from the packs.
    const wanted = kind === 'none' ? KIND_SITUATIONS['third-person'] : KIND_SITUATIONS[kind]
    if (p.fill !== false) {
      template = assets.get(model).data ?? template
      const plan = await planAnimator(model, template, wanted, packs)
      const clips = plan.missing.flatMap((m) => m.clips)
      if (clips.length) copied.push(...(await copyPackClips(model, clips)))
      if (!packs.length && plan.missing.length) warnings.push('No animation packs are installed, so missing animations could not be added.')
    }
    if (wroteFile || copied.length) await waitForAnimator(model, next)
    template = assets.get(model).data ?? template
    const final = await planAnimator(model, template, wanted, packs)
    if (copied.length) changed.push(`copied ${copied.length} animation${copied.length === 1 ? '' : 's'} into the project`)

    // 3. The entity: kinematic body, capsule, behavior; the camera follows it.
    const behavior = kind === 'none' ? null : KIND_BEHAVIOR[kind]
    let cameraId: string | null = null
    if (behavior) {
      const camera = kind === 'third-person' && p.camera !== false ? doc.entities.find((e) => e.components.camera && e.id !== entity.id) ?? null : null
      cameraId = camera?.id ?? null
      const bottom = template.bounds.isEmpty() ? 0 : template.bounds.min.y
      const angle = p.camera === 'angled' && camera
        ? angleFraming(entity, template.bounds.max.y - template.bounds.min.y, doc.environment.pixels?.height, camera.components.behaviors?.AngleCamera)
        : undefined
      if (angle && angle.pixels < 24) {
        const closer = angle.desired < angle.height ? ` Try AngleCamera.height ${angle.desired} for a closer view.` : ''
        warnings.push(`The standing character projects to about ${angle.pixels} art pixels tall.${closer} Check the silhouette and nearby enemies with play_game capture.`)
      }
      store.commit(`Agent: make ${entity.name} a ${kind} character`, (d) => ({
        ...d,
        entities: d.entities.map((e) => {
          if (e.id === entity.id) return characterEntity(e, behavior, p.params ?? {}, kind !== 'npc', Math.abs(bottom) > 0.02, changed)
          // A first-person player looks through the camera itself: a following camera would fight it.
          if (kind === 'first-person' && e.components.behaviors?.ThirdPersonCamera) {
            const target = e.components.behaviors.ThirdPersonCamera.target
            if (!target || target === entity.id) {
              const { ThirdPersonCamera: _drop, ...behaviors } = e.components.behaviors
              changed.push(`removed ThirdPersonCamera from ${e.name} (the first-person character moves it)`)
              return { ...e, components: { ...e.components, behaviors } }
            }
          }
          if (camera && e.id === camera.id) {
            const behaviors: Record<string, Record<string, unknown>> = { ...(e.components.behaviors ?? {}) }
            // One following camera at a time: the angled one (2.5D) or the one behind the character.
            const [use, drop] = p.camera === 'angled' ? ['AngleCamera', 'ThirdPersonCamera'] : ['ThirdPersonCamera', 'AngleCamera']
            if (behaviors[drop]) {
              delete behaviors[drop]
              changed.push(`removed ${drop} from ${e.name}`)
            }
            if (!behaviors[use]) changed.push(`${e.name} follows ${entity.name} (${use})`)
            if (!behaviors[use] && angle && angle.height < 12) {
              behaviors[use] = { height: angle.height }
              changed.push(`AngleCamera.height ${angle.height} m for about ${angle.pixels} art pixels of character height`)
            }
            behaviors[use] = { ...(behaviors[use] ?? {}), target: entity.id }
            return { ...e, components: { ...e.components, behaviors } }
          }
          return e
        }),
      }))
      if (kind === 'third-person' && p.camera !== false && !camera) warnings.push('The scene has no camera to follow the character: add one (create_entity camera) and it will need ThirdPersonCamera.')
      const others = Object.keys((entity.components.behaviors as Record<string, unknown> | undefined) ?? {}).filter((b) => b !== behavior && /controller|player|movement|character/i.test(b))
      if (others.length) warnings.push(`${entity.name} also has ${others.join(', ')}; two controllers fight over the character, so remove one.`)
    }

    // 4. Optional: the behavior's code in the project, to change it.
    let ejected: string | null = null
    if (p.eject && behavior) {
      const r = await customizeBehavior(behavior)
      if (!r.created) warnings.push(`${r.path} already exists; it was left as it is.`)
      else {
        ejected = r.path
        changed.push(`copied the ${behavior} behavior into ${r.path} (it replaces the engine's)`)
      }
    }

    const result: CharacterSetupResult = {
      entity: entity.id,
      model,
      behavior,
      camera: cameraId,
      clips: describeAssignment(final.now, wanted),
      copied,
      animatorFile: wroteFile || (await readProjectText(animatorPathFor(model))) !== null ? animatorPathFor(model) : null,
      ejected,
      changed,
      warnings: [...warnings, ...final.now.warnings],
      seconds: Math.round((performance.now() - started) / 100) / 10,
    }
    if (p.preview) {
      const sheet = await characterSheet(model)
      result.preview = { png: sheet.png.replace(/^data:image\/png;base64,/, ''), frames: sheet.frames }
    }
    return result
  },
}

/** The entity with a kinematic body, an automatic capsule, the behavior and (players) the "player" tag. */
function characterEntity(e: Entity, behavior: string, params: Record<string, unknown>, player: boolean, anchor: boolean, changed: string[]): Entity {
  const c = { ...e.components } as Record<string, unknown>
  const model = c.model as Record<string, unknown>
  if (anchor && model.anchor === 'file') {
    c.model = { ...model, anchor: 'bottom' }
    changed.push('model origin set to its feet')
  }
  const body = c.body as Record<string, unknown> | undefined
  if (!body || body.kind !== 'kinematic') {
    c.body = BodyComponentSchema.parse({ ...body, kind: 'kinematic' })
    changed.push('kinematic body')
  }
  if (!c.collider) {
    c.collider = {}
    changed.push('capsule collider (fitted to the model)')
  }
  const behaviors = { ...((c.behaviors as Record<string, unknown> | undefined) ?? {}) }
  if (!behaviors[behavior]) changed.push(`${behavior} behavior`)
  // A new one gets what new ones get (an enemy waits for the player at the start); one it had keeps its settings.
  behaviors[behavior] = behaviors[behavior] ? { ...(behaviors[behavior] as Record<string, unknown>), ...params } : newBehaviorSettings(behavior, params)
  // It can take hits (gameplay kit): the player three hearts, an enemy two.
  if ((player || behavior === 'Enemy') && !behaviors.Health) {
    behaviors.Health = { max: player ? 3 : 2 }
    changed.push(`Health (${player ? 3 : 2})`)
  }
  c.behaviors = behaviors
  if (player) {
    const tags = Array.isArray(c.tags) ? (c.tags as string[]) : []
    if (!tags.includes('player')) c.tags = [...tags, 'player']
  }
  return { ...e, components: c as Entity['components'] }
}

/** Waits until the model reloaded with its new animator file and clips. */
async function waitForAnimator(model: string, file: AnimatorFile): Promise<void> {
  const assets = editorModelAssets()
  const want = JSON.stringify(file.clips ?? {})
  const deadline = Date.now() + 10000
  for (;;) {
    await assets.whenSettled([model])
    const data = assets.get(model).data
    if (!data || JSON.stringify(data.animatorFile?.clips ?? {}) === want || Date.now() > deadline || (want === '{}' && !data.animatorFile)) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

export const characterSchemas = {
  'character.setup': z.strictObject({
    entity: z.string().min(1),
    as: z.enum(CHARACTER_KINDS).optional(),
    fill: z.boolean().optional(),
    camera: z.union([z.boolean(), z.literal('angled')]).optional(),
    params: z.record(z.string(), z.unknown()).optional(),
    clips: z.record(z.string().min(1).max(60), z.string().max(700)).optional(),
    eject: z.boolean().optional(),
    preview: z.boolean().optional(),
  }),
}

