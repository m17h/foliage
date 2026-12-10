/**
 * Engine RPC handlers for layered characters (agent tools). Edits go
 * through the rig store like the user's own: saved, undoable ("AI: ..."),
 * merged with outside edits. Results carry a compact description and
 * contact sheets, so an agent can pose, look and fix in few calls.
 */
import { z } from 'zod'
import { relativeTo } from '@/panels/character/model/paths'
import { originLabel, originOf } from './origin'
import { RigComposer, type ComposedSheet, type RigImageLookup } from '@shared/rig/compose'
import { contactSheet, type ContactFrame } from '@shared/rig/contact'
import { createAnimation, isRigAnimsPath, isRigPath, parseRig, parseRigAnims, readRig, type RigAnimation, type RigDoc, type RigPartPose, type RigPose } from '@shared/rig/format'
import { cropImage, type PixelImage } from '@shared/rig/image'
import { restPose } from '@shared/rig/evaluate'
import { captioned, describeRig, explodedView, jointChecks, partsSheet } from '@shared/rig/inspect'
import { resolveFrom } from '@shared/rig/load'
import { bodyTemplate, motionsForRig, TEMPLATE_MOTIONS } from '@shared/rig/motions'
import { addPart, removeAnimation, removeParts, renameAnimation, setAnimation, setPoses, setTrack, updatePart } from '@shared/rig/ops'
import type { RigEdit, RigImageResult, RigRpcMethods, RigToolResult } from '@shared/rig/rpc'
import { retargetAnimation } from '@shared/rig/sets'
import { rigFromSplit, splitSprite } from '@shared/rig/split'
import { rigEditInput, rigToolSchemas } from '@shared/rig/tool-schemas'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { projectRigIO } from '@/lib/rig-source'
import { composeOpenRig, flushRigSaves, rigsStore } from '@/store/rig'
import { exampleToDoc } from '@/panels/character/split-flow'
import { dressCharacter, projectSlots } from '@/panels/character/gear/dress'
import { describeDressing, describeGear } from '@shared/gear/describe'
import { useProjectStore } from '@/store/project'

type Handlers = { [M in keyof RigRpcMethods]: (params: RigRpcMethods[M]['params']) => Promise<RigRpcMethods[M]['result']> }

const store = () => rigsStore.getState()

function normalizePath(path: string): string {
  return path.replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+/, '')
}

function characterPath(path: string): string {
  const p = normalizePath(path)
  if (!isRigPath(p)) throw new Error(`"${path}" is not a layered character file: use a path ending in .rig.json.`)
  if (p.split('/').includes('..')) throw new Error(`"${path}" is outside the project.`)
  return p
}

// --- pictures ---------------------------------------------------------------------------------

async function pngBase64(image: PixelImage): Promise<string> {
  const canvas = new OffscreenCanvas(image.width, image.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas unavailable')
  ctx.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

async function picture(image: PixelImage, caption: string): Promise<RigImageResult> {
  return { mimeType: 'image/png', base64: await pngBase64(image), width: image.width, height: image.height, caption }
}

function clipFrames(composed: ComposedSheet, name: string, labels: boolean): ContactFrame[] {
  const clip = composed.clips[name]
  if (!clip) return []
  return clip.frames.map((index, step) => {
    const image = cropImage(composed.image, (index % composed.columns) * composed.frameWidth, Math.floor(index / composed.columns) * composed.frameHeight, composed.frameWidth, composed.frameHeight)
    const events = clip.events.filter(([s]) => s === step).map(([, e]) => e)
    return { image, label: labels ? `${step}${events.length ? ' ' + events.join(' ') : ''}` : undefined, parts: clip.parts[step] }
  })
}

async function animationSheets(doc: RigDoc, composed: ComposedSheet, names: string[], options: { scale?: number; onion?: boolean; bones?: boolean } = {}): Promise<RigImageResult[]> {
  const parents = Object.fromEntries(doc.parts.map((p) => [p.name, p.parent]))
  const out: RigImageResult[] = []
  const scale = options.scale ?? Math.max(2, Math.min(8, Math.floor(120 / Math.max(doc.size[0], doc.size[1]))))
  for (const name of names) {
    const clip = composed.clips[name]
    if (!clip) continue
    const frames = clipFrames(composed, name, true).map((f) => ({ ...f, parents }))
    const title = `${name}: ${clip.frames.length} frames at ${clip.fps} fps${clip.loop ? ', loops' : ', once'}`
    out.push(await picture(contactSheet(frames, { scale, columns: Math.min(8, frames.length), onion: options.onion, bones: options.bones, title, ground: doc.size[1] }), title))
  }
  return out
}

// --- applying edits -------------------------------------------------------------------------------

function sourceOf(value: unknown) {
  return value as RigDoc['parts'][number]['image']
}

function toPose(input: { f: number; ease?: RigPose['ease']; parts: Record<string, unknown> }): RigPose {
  const parsed = readRig({ animations: { a: { poses: [input] } } })
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.rig.animations.a!.poses[0] ?? { f: input.f, parts: {} }
}

/** Applies an edit to a document. Returns the new document, what changed and warnings. */
export function applyRigEdit(doc: RigDoc, edit: RigEdit, lookup: RigImageLookup | null): { doc: RigDoc; changes: string[]; warnings: string[] } {
  let next = doc
  const changes: string[] = []
  const warnings: string[] = []
  if (edit.settings) {
    const s = edit.settings
    const parsed = readRig({ ...doc, ...s, outline: s.outline ? { ...doc.outline, ...s.outline } : doc.outline })
    if (!parsed.ok) throw new Error(parsed.error)
    warnings.push(...parsed.warnings)
    next = { ...next, ...parsed.rig, parts: next.parts, animations: next.animations, use: next.use }
    // Legs: null (or no feet left) removes them.
    if (!parsed.rig.legs) delete next.legs
    changes.push(`settings (${Object.keys(s).join(', ')})`)
  }
  if (edit.use) {
    const parsed = readRig({ use: edit.use })
    if (parsed.ok) next = { ...next, use: parsed.rig.use }
    changes.push('animation sets')
  }
  for (const part of edit.addParts ?? []) {
    next = addPart(next, { ...part, image: sourceOf(part.image ?? ''), variants: part.variants as never, normalMap: part.normalMap as never } as never)
    changes.push(`added part ${part.name}`)
  }
  for (const { name, rename, ...patch } of edit.updateParts ?? []) {
    // Views and springs are read like a new part's (defaults filled in).
    if (patch.views || patch.spring || patch.chain || patch.flex) {
      const parsed = readRig({ parts: [{ name, image: 'x.png', views: patch.views, spring: patch.spring, chain: patch.chain, flex: patch.flex }] })
      if (parsed.ok && parsed.rig.parts[0]) {
        const p = parsed.rig.parts[0]
        warnings.push(...parsed.warnings.filter((w) => !w.includes('x.png')))
        Object.assign(patch, { views: patch.views && p.views, spring: patch.spring && p.spring, chain: patch.chain && p.chain, flex: patch.flex && p.flex })
      }
    }
    // null removes a chain or flex.
    if (patch.chain === null) (patch as Record<string, unknown>).chain = undefined
    if (patch.flex === null) (patch as Record<string, unknown>).flex = undefined
    next = updatePart(next, name, { ...patch, ...(rename ? { name: rename } : {}) } as never)
    changes.push(`updated part ${name}${rename ? ` (now ${rename})` : ''}`)
  }
  if (edit.removeParts?.length) {
    next = removeParts(next, edit.removeParts)
    changes.push(`removed parts ${edit.removeParts.join(', ')}`)
  }
  for (const [from, to] of Object.entries(edit.renameAnimations ?? {})) {
    next = renameAnimation(next, from, to)
    changes.push(`renamed animation ${from} to ${to}`)
  }
  for (const name of edit.removeAnimations ?? []) {
    next = removeAnimation(next, name)
    changes.push(`removed animation ${name}`)
  }
  if (edit.starterMotions) {
    const template = bodyTemplate(next)
    const offered = TEMPLATE_MOTIONS[template]
    const unknown = (edit.starterMotions.names ?? []).filter((n) => !offered.includes(n))
    if (unknown.length) warnings.push(`no ${template} starter motion ${unknown.join(', ')} (there are: ${offered.join(', ')})`)
    const motions = motionsForRig(next, lookup ?? undefined, edit.starterMotions.names)
    const added: string[] = []
    for (const [name, anim] of Object.entries(motions)) {
      if (next.animations[name] && !edit.starterMotions.overwrite) continue
      next = setAnimation(next, name, anim)
      added.push(name)
    }
    changes.push(added.length ? `added ${template} starter motions ${added.join(', ')}` : 'no starter motions added (they exist; pass overwrite to replace)')
  }
  for (const [name, input] of Object.entries(edit.animations ?? {})) {
    const existing = next.animations[name]
    const base: RigAnimation = existing && !input.replace ? existing : createAnimation({ poses: [], tracks: {}, events: [] })
    const settings: Partial<RigAnimation> = {}
    if (input.fps !== undefined) settings.fps = input.fps
    if (input.loop !== undefined) settings.loop = input.loop
    if (input.ease !== undefined) settings.ease = input.ease
    if (input.events !== undefined) settings.events = input.events
    if (input.over !== undefined) settings.over = input.over
    if (input.holds !== undefined) settings.holds = input.holds
    if (input.speed !== undefined) settings.speed = input.speed
    let anim: RigAnimation = { ...base, ...settings }
    if (!existing || input.replace) anim.frames = input.frames ?? Math.max(1, ...(input.poses ?? []).map((p) => Math.floor(p.f) + 1), ...Object.values(input.tracks ?? {}).flatMap((t) => Object.values(t).flatMap((k) => (k as unknown[][]).map((x) => Math.floor(Number(x[0])) + 1))))
    else if (input.frames !== undefined) anim.frames = input.frames
    next = setAnimation(next, name, anim)
    if (input.poses?.length) next = setPoses(next, name, input.poses.map((p) => toPose(p as never)))
    for (const [part, props] of Object.entries(input.tracks ?? {})) {
      for (const [prop, keys] of Object.entries(props ?? {})) {
        const parsed = readRig({ animations: { a: { tracks: { [part]: { [prop]: keys } } } } })
        if (!parsed.ok) throw new Error(parsed.error)
        warnings.push(...parsed.warnings.map((w) => w.replace('animation "a"', `animation "${name}"`)))
        next = setTrack(next, name, part, prop as never, parsed.rig.animations.a!.tracks[part]?.[prop as never] ?? [])
      }
    }
    anim = next.animations[name]!
    changes.push(`${existing && !input.replace ? 'changed' : 'wrote'} animation ${name} (${anim.frames} frames at ${anim.fps} fps)`)
  }
  return { doc: next, changes, warnings }
}

async function result(path: string, text: string, images: RigImageResult[] = []): Promise<RigToolResult> {
  return { path, text, images }
}

async function describeOpen(path: string, extra: string[] = []): Promise<{ text: string; composed: ComposedSheet; doc: RigDoc; lookup: RigImageLookup }> {
  const { doc, composed, animations, lookup, warnings } = await composeOpenRig(path)
  const own = new Set(Object.keys(doc.animations))
  const sources = Object.fromEntries(Object.keys(animations).filter((n) => !own.has(n)).map((n) => [n, doc.use.map((u) => u.file).join(' / ')]))
  const text = [...extra, describeRig(doc, animations, { lookup, sources, warnings }), ...describeGear(doc, projectSlots(doc))].join('\n')
  return { text, composed, doc, lookup }
}

function aiLabel(summary: string): string {
  return `AI: ${summary.slice(0, 120)}`
}

async function readSetAnimations(from: string, to: string): Promise<Record<string, RigAnimation>> {
  const file = normalizePath(from)
  if (isRigPath(file)) {
    const { doc } = await composeOpenRig(file).catch(async () => {
      const text = await readProjectText(file)
      const parsed = text ? parseRig(text) : null
      if (!parsed?.ok) throw new Error(`"${from}" cannot be read as a layered character.`)
      return { doc: parsed.rig }
    })
    return doc.animations
  }
  if (isRigAnimsPath(file)) {
    const text = await readProjectText(file)
    if (text === null) throw new Error(`"${from}" does not exist.`)
    const parsed = parseRigAnims(text)
    if (!parsed.ok) throw new Error(`"${from}" is not a valid animation set: ${parsed.error}`)
    return parsed.set.animations
  }
  void to
  throw new Error(`"${from}" is neither a layered character (.rig.json) nor an animation set (.anims.json).`)
}

/** A path for `file` relative to the folder of `base`. */

export const rigHandlers: Handlers = {
  async 'rig.describe'({ character }) {
    const path = characterPath(character)
    const { text } = await describeOpen(path)
    return result(path, text)
  },

  async 'rig.create'(params) {
    const path = characterPath(params.path)
    if (params.example) {
      const doc = await exampleToDoc(path, params.example, params.name ?? params.example)
      await store().create(path, doc)
      await useProjectStore.getState().refreshFiles()
      const { text, composed, doc: current } = await describeOpen(path, [`Created ${path} from the ${params.example} example (pictures in its -parts folder). Change its parts, chain or legs with edit_character.`])
      const images = await animationSheets(current, composed, Object.keys(composed.clips).filter((n) => !n.startsWith('_')).slice(0, 3))
      return result(path, text, images)
    }
    if (!params.parts?.length) throw new Error('create_character needs "parts" (or an "example").')
    const raw = { name: params.name, size: params.size, origin: params.origin, pixelsPerUnit: params.pixelsPerUnit, style: params.style, outline: params.outline, parts: params.parts }
    const parsed = readRig(raw)
    if (!parsed.ok) throw new Error(parsed.error)
    let doc = parsed.rig
    const notes: string[] = parsed.warnings.length ? [`Repaired: ${parsed.warnings.join('; ')}`] : []
    await store().create(path, doc)
    if (params.starterMotions) {
      const { lookup } = await composeOpenRig(path)
      const names = Array.isArray(params.starterMotions) ? params.starterMotions : undefined
      const applied = applyRigEdit(doc, { starterMotions: { names } }, lookup)
      doc = store().commit(path, originLabel(params, `add starter motions to ${path}`), () => applied.doc, { source: originOf(params) })
      notes.push(...applied.changes)
    }
    const { text, composed, doc: current } = await describeOpen(path, [`Created ${path}.`, ...notes])
    const images = await animationSheets(current, composed, Object.keys(composed.clips).slice(0, 2))
    return result(path, text, images)
  },

  async 'rig.fromImage'(params) {
    const image = normalizePath(params.image)
    const io = projectRigIO()
    let sprite: PixelImage
    try {
      sprite = await io.readImage(image)
    } catch {
      throw new Error(`The image "${params.image}" could not be read. Give a project-relative PNG path.`)
    }
    const base = image.replace(/\.[^./]+$/, '')
    const path = params.path ? characterPath(params.path) : `${base}.rig.json`
    const folder = path.slice(0, path.lastIndexOf('/') + 1)
    const stem = path.slice(folder.length).replace(/\.rig\.json$/i, '')
    const split = splitSprite(sprite, { template: params.template, regions: params.regions, overlap: params.overlap })
    // Part images next to the character.
    const partFiles: Record<string, string> = {}
    const pixels: Record<string, PixelImage> = {}
    for (const part of split.parts) {
      const file = `${folder}${stem}-parts/${part.name}.png`
      const written = await bridge.invoke('project:writeBytes', file, await pngBase64(part.image))
      if (!written.ok) throw new Error(`Could not write ${file}: ${written.error}`)
      partFiles[part.name] = `${stem}-parts/${part.name}.png`
      pixels[partFiles[part.name]!] = part.image
    }
    let doc = rigFromSplit(split, partFiles, { name: stem, pixelsPerUnit: params.pixelsPerUnit })
    const lookup: RigImageLookup = (s) => pixels[typeof s === 'string' ? s : 'image' in s ? s.image : ''] ?? null
    if (params.starterMotions !== false) {
      const names = Array.isArray(params.starterMotions) ? params.starterMotions : undefined
      doc = applyRigEdit(doc, { starterMotions: { names } }, lookup).doc
    }
    if (store().files[path]?.doc) store().commit(path, originLabel(params, `rebuild ${path} from ${image}`), () => doc, { source: originOf(params) })
    else {
      const existing = await readProjectText(path)
      if (existing !== null) {
        await store().open(path)
        store().commit(path, originLabel(params, `rebuild ${path} from ${image}`), () => doc, { source: originOf(params) })
      } else await store().create(path, doc)
    }
    await flushRigSaves()
    const holes = jointChecks(doc, lookup).filter((j) => j.holes > 0)
    const lines = [
      `Made ${path} from ${image} (${split.template}): ${split.parts.length} parts in ${folder}${stem}-parts/.`,
      `Split: ${Object.entries(split.landmarks).map(([k, v]) => `${k} ${v}`).join(', ')}.${split.outline ? ` Outline ${split.outline} stripped from the parts and drawn by the composer.` : ' No outline found.'}`,
      ...split.notes.map((n) => `Note: ${n}.`),
      `Invented pixels (hidden areas filled so parts can move; magenta in the parts sheet, check or redraw them): ${split.parts.filter((p) => p.filled).map((p) => `${p.name} ${p.filled}`).join(', ') || 'none'}.`,
      holes.length ? `Joints that open holes at the angles the motions use: ${holes.map((h) => `${h.part} at ${h.angle} deg: ${h.holes} px`).join('; ')}. Extend the part behind under the joint, or move the pivot.` : 'No joint opens a hole at the angles the motions use.',
    ]
    const { text, composed, doc: current, lookup: live } = await describeOpen(path, lines)
    const restFrame = clipFrames(composed, Object.keys(composed.clips)[0] ?? '', false)[0]
    const images = [
      await picture(contactSheet([{ image: sprite, label: 'original' }, ...(restFrame ? [] : []), { image: new RigComposer(live).compose(current, restPose(current), { normals: false }).color, label: 'rest pose' }, { image: explodedView(current, live), label: 'exploded' }], { scale: Math.max(2, Math.floor(100 / Math.max(current.size[0], current.size[1]))), title: 'original, recomposed, parts pulled apart' }), 'before / after / exploded'),
      await picture(partsSheet(split.parts.map((p) => ({ name: p.name, image: p.image, pivot: p.pivot, filledMask: p.filledMask })), Math.max(4, Math.floor(64 / Math.max(...split.parts.map((p) => Math.max(p.image.width, p.image.height)))))), 'parts (red pivot, magenta = invented pixels)'),
      ...(await animationSheets(current, composed, Object.keys(composed.clips).filter((n) => ['walk', 'run', 'attack', 'hop'].includes(n)).slice(0, 2))),
    ]
    return result(path, text, images)
  },

  async 'rig.edit'({ character, edit }) {
    const path = characterPath(character)
    const file = await store().open(path)
    if (!file.doc) throw new Error(file.error ? `${path} cannot be read: ${file.error}. Fix the JSON file, or recreate it with create_character.` : `${path} does not exist. Create it with create_character or character_from_image.`)
    const { lookup } = await composeOpenRig(path)
    const applied = applyRigEdit(file.doc, edit, lookup)
    if (applied.doc !== file.doc) store().commit(path, aiLabel(applied.changes.join(', ')), () => applied.doc, { source: 'ai' })
    const { text } = await describeOpen(path, [applied.changes.length ? `Changed: ${applied.changes.join('; ')}.` : 'Nothing changed.', ...applied.warnings.map((w) => `Repaired: ${w}`)])
    return result(path, text)
  },

  async 'rig.copyAnimations'({ from, to, animations, map, offsetScale, link }) {
    const path = characterPath(to)
    const file = await store().open(path)
    if (!file.doc) throw new Error(`${path} cannot be opened: ${file.error ?? 'not found'}.`)
    const source = normalizePath(from)
    const available = await readSetAnimations(source, path)
    const names = animations ?? Object.keys(available)
    const missing = names.filter((n) => !available[n])
    if (missing.length) throw new Error(`"${from}" has no animation ${missing.join(', ')} (it has: ${Object.keys(available).join(', ') || 'none'}).`)
    const rel = relativeTo(path, source)
    const label = aiLabel(`${link ? 'use' : 'copy'} ${names.join(', ')} from ${source}`)
    store().commit(path, label, (doc) => {
      if (link) {
        const use = doc.use.filter((u) => resolveFrom(path, u.file) !== source)
        use.push({ file: rel, map: map ?? {}, offsetScale: offsetScale ?? 1, ...(animations ? { only: animations } : {}) })
        return { ...doc, use }
      }
      let next = doc
      for (const n of names) next = setAnimation(next, n, retargetAnimation(available[n]!, map, offsetScale ?? 1))
      return next
    }, { source: 'ai' })
    const { text, composed, doc } = await describeOpen(path, [`${link ? 'Linked' : 'Copied'} ${names.join(', ')} from ${source}.`])
    return result(path, text, await animationSheets(doc, composed, names.slice(0, 2)))
  },

  async 'rig.view'({ character, animations, scale, onion, bones, equip, gear, parts }) {
    const path = characterPath(character)
    let { doc, composed, lookup, animations: all } = await composeOpenRig(path)
    // Gear: the character dressed in items of the game data (shared/gear), every animation and facing.
    const dressing = gear && Object.keys(gear).length ? await dressCharacter(doc, lookup, gear) : null
    if (dressing) {
      doc = dressing.dressed.rig
      lookup = dressing.lookup
      composed = new RigComposer(lookup).composeSheet(doc, all, { overrides: { ...(equip ? { variants: equip } : {}), ...(dressing.overrides ?? {}) } })
    } else if (equip && Object.keys(equip).length) composed = new RigComposer(lookup).composeSheet(doc, all, { overrides: { variants: equip } })
    const names = animations ?? Object.keys(composed.clips).slice(0, 6)
    const unknown = names.filter((n) => !composed.clips[n])
    const images = await animationSheets(doc, composed, names.filter((n) => composed.clips[n]), { scale, onion, bones })
    if (parts) images.push(await picture(captioned(explodedView(doc, lookup), 'rest pose, parts pulled apart'), 'exploded'))
    const lines = [
      `${path}: ${names.length} animation sheet(s)${equip ? ` with ${Object.entries(equip).map(([p, v]) => `${p}=${v}`).join(', ')}` : ''}.`,
      ...(unknown.length ? [`Not found: ${unknown.join(', ')} (animations: ${Object.keys(composed.clips).join(', ') || 'none'}).`] : []),
      ...(dressing ? [`Wearing: ${describeDressing(dressing.dressed, gear!).join('; ')}.`, ...dressing.errors.map((e) => `Not shown: ${e}.`), ...(dressing.dressed.hidden.length ? [`Hidden by gear: ${dressing.dressed.hidden.join(', ')}.`] : [])] : []),
      `Composed ${composed.frameCount} distinct frames in ${Math.round(composed.stats.ms)} ms.`,
    ]
    return result(path, lines.join('\n'), images)
  },
}

const s = rigToolSchemas
export const rigSchemas = {
  'rig.describe': z.strictObject(s.describe_character),
  'rig.create': z.strictObject(s.create_character),
  'rig.fromImage': z.strictObject(s.character_from_image),
  'rig.edit': z.strictObject({ character: s.edit_character.character, edit: rigEditInput }),
  'rig.copyAnimations': z.strictObject(s.copy_animations),
  'rig.view': z.strictObject(s.view_character),
} satisfies Record<keyof RigRpcMethods, z.ZodType>

export type { RigPartPose }
