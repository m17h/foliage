/**
 * Edits the character editor makes. Each is one undo step in the rig store
 * (saved at once, so sprites in the scene and a running game update), applied
 * to the latest document: an AI change that lands while the user works is
 * kept and the user's edit goes on top.
 */
import { toast } from '@/components/ui'
import { createAnimation, type RigAnimation, type RigDoc, type RigPart, type RigPartPose, type RigPartView, type RigSource, type RigView, type Vec2 } from '@shared/rig/format'
import { addPart, removeAnimation, removeParts, renameAnimation, setAnimation, updatePart, RigEditError } from '@shared/rig/ops'
import { keyAt, writeKeys } from '@shared/rig/keys'
import type { PlacedPart } from '@shared/rig/compose'
import { apply } from '@shared/rig/raster'
import { defaultView, viewSource } from '@shared/rig/views'
import { rigsStore } from '@/store/rig'
import { characterStore } from './character-store'
import { invert } from './model/pose-math'
import type { Session } from './session'

/** Commits a change; shows why when it is refused. Returns whether it applied. */
export function commit(path: string, label: string, change: (doc: RigDoc) => RigDoc, merge?: string): boolean {
  try {
    rigsStore.getState().commit(path, label, change, merge ? { merge } : {})
    return true
  } catch (err) {
    toast.error('That change could not be made', { description: err instanceof RigEditError || err instanceof Error ? err.message : String(err), id: 'character-edit' })
    return false
  }
}

/** The animation an edit starts from: the character's own, or a copy of a shared one (editing makes it the character's own). */
function animationFor(doc: RigDoc, s: Pick<Session, 'animations'>, key: string): RigAnimation {
  return doc.animations[key] ?? JSON.parse(JSON.stringify(s.animations[key] ?? createAnimation())) as RigAnimation
}

/** Changes the shown animation (the entry for the shown facing). */
export function editAnimation(s: Session, label: string, change: (anim: RigAnimation, doc: RigDoc) => RigAnimation, options: { key?: string; merge?: string } = {}): boolean {
  const key = options.key ?? s.target?.key
  if (!key) return false
  if (characterStore.getState().preview) {
    toast.info('Apply or close the preview first', { id: 'character-edit' })
    return false
  }
  return commit(s.path, label, (doc) => {
    const before = animationFor(doc, s, key)
    const next = change(before, doc)
    return next === before ? doc : setAnimation(doc, key, next)
  }, options.merge)
}

/**
 * Writes pose values at the shown frame. With auto-key off only existing keys
 * change; returns false (and says so) when a part has no key there.
 */
export function poseParts(s: Session, label: string, values: Record<string, RigPartPose>, merge?: string): boolean {
  const { autoKey } = characterStore.getState()
  if (!s.anim || !s.target) return false
  if (!autoKey) {
    const key = s.target.key
    const anim = s.animations[key]
    const missing = Object.entries(values).some(([part, v]) => Object.keys(v).some((prop) => !anim || !keyAt(anim, part, prop as never, s.frame)))
    if (missing) {
      toast.info('Auto-key is off', { description: 'This part has no key on this frame. Press K to key it first, or turn Auto-key on.', id: 'character-autokey' })
      return false
    }
  }
  return editAnimation(s, label, (anim) => writeKeys(anim, s.frame, values), { merge })
}

/** The facing rest-pose edits go to: the shown facing (a mirrored one edits its source), or none for the base values. */
export function restFacing(doc: RigDoc, view: RigView | null): RigView | null {
  if (!view) return null
  const drawn = viewSource(doc, view).source
  return drawn
}

/**
 * Changes rest values of a part. With facings, values go to the shown
 * facing's overrides when that facing already overrides the part or is not
 * the default facing; otherwise to the part itself.
 */
export function editRest(s: Session, name: string, label: string, patch: RigPartView, merge?: string): boolean {
  return commit(s.path, label, (doc) => restPatch(doc, name, s.view, patch), merge)
}

export function restPatch(doc: RigDoc, name: string, view: RigView | null, patch: RigPartView): RigDoc {
  const facing = restFacing(doc, view)
  const part = doc.parts.find((p) => p.name === name)
  if (!part) throw new RigEditError(`There is no part "${name}".`)
  if (facing && (part.views?.[facing] || facing !== defaultView(doc))) {
    const views = { ...(part.views ?? {}), [facing]: { ...(part.views?.[facing] ?? {}), ...patch } }
    return updatePart(doc, name, { views })
  }
  return updatePart(doc, name, patch as Partial<RigPart>)
}

/** Rest values of a part as the shown facing sees them. */
export function restOf(doc: RigDoc, name: string, view: RigView | null): RigPart | undefined {
  const part = doc.parts.find((p) => p.name === name)
  if (!part) return undefined
  const facing = restFacing(doc, view)
  const v = facing ? part.views?.[facing] : undefined
  return v ? { ...part, ...Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)) } as RigPart : part
}

// --- parts ------------------------------------------------------------------------------------

export function renamePartAction(s: Session, from: string, to: string): boolean {
  const name = to.trim()
  if (!name || name === from) return false
  const ok = commit(s.path, `Rename ${from} to ${name}`, (doc) => updatePart(doc, from, { name }))
  if (ok) characterStore.getState().patchUi(s.path, (ui) => ({ selection: ui.selection.map((n) => (n === from ? name : n)) }))
  return ok
}

/**
 * Hangs a part from another one (or the origin) keeping where it is in the
 * rest pose: its position and turn are worked out relative to the new parent.
 */
export function reparent(s: Session, name: string, parent: string | null, placed: Record<string, PlacedPart>): boolean {
  const part = s.doc.parts.find((p) => p.name === name)
  if (!part || part.parent === parent) return false
  const me = placed[name]
  const target = parent ? placed[parent] : null
  let at = part.at
  let rotation = part.rotation
  if (me) {
    const origin: Vec2 = target ? target.pivot : [s.doc.origin?.[0] ?? s.doc.size[0] / 2, s.doc.origin?.[1] ?? s.doc.size[1]]
    const d: Vec2 = [me.pivot[0] - origin[0], me.pivot[1] - origin[1]]
    const local = target ? apply(invert(target.matrix), d[0], d[1]) : d
    at = [Math.round(local[0] * 100) / 100, Math.round(local[1] * 100) / 100]
    rotation = Math.round(me.angle - (target?.angle ?? 0))
  }
  return commit(s.path, parent ? `Attach ${name} to ${parent}` : `Detach ${name}`, (doc) => updatePart(doc, name, { parent, at, rotation }))
}

/** Puts a part in front of or behind another in draw order (renumbering orders in steps of 10 when needed). */
export function reorder(s: Session, name: string, target: string, place: 'above' | 'below'): boolean {
  return commit(s.path, `Draw ${name} ${place === 'above' ? 'in front of' : 'behind'} ${target}`, (doc) => {
    const sorted = doc.parts.map((p, i) => ({ p, i })).sort((a, b) => a.p.order - b.p.order || a.i - b.i).map(({ p }) => p.name).filter((n) => n !== name)
    const at = sorted.indexOf(target)
    if (at < 0) return doc
    sorted.splice(place === 'above' ? at + 1 : at, 0, name)
    const orders = new Map(sorted.map((n, i) => [n, (i + 1) * 10]))
    return { ...doc, parts: doc.parts.map((p) => ({ ...p, order: orders.get(p.name) ?? p.order })) }
  })
}

export function setPartField(s: Session, name: string, label: string, patch: Partial<RigPart>, merge?: string): boolean {
  return commit(s.path, label, (doc) => updatePart(doc, name, patch), merge)
}

export function deleteParts(s: Session, names: string[]): boolean {
  if (!names.length) return false
  const ok = commit(s.path, names.length === 1 ? `Delete ${names[0]}` : `Delete ${names.length} parts`, (doc) => removeParts(doc, names))
  if (ok) characterStore.getState().patchUi(s.path, (ui) => ({ selection: ui.selection.filter((n) => !names.includes(n)) }))
  return ok
}

/** A free part name from a wish ("arm" -> "arm2" when taken). */
export function freePartName(doc: RigDoc, wish: string): string {
  let base = wish.replace(/[^A-Za-z0-9_-]+/g, '').replace(/^[^A-Za-z]+/, '') || 'part'
  base = base.slice(0, 40)
  const taken = new Set(doc.parts.map((p) => p.name))
  if (!taken.has(base)) return base
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`
}

/** Adds a part showing an image (path relative to the character file), hanging from `parent`. */
export function addImagePart(s: Session, source: RigSource, wish: string, parent: string | null, at: Vec2 = [0, 0]): string | null {
  let name = ''
  const ok = commit(s.path, `Add part ${wish}`, (doc) => {
    name = freePartName(doc, wish)
    const top = Math.max(0, ...doc.parts.map((p) => p.order))
    return addPart(doc, { name, parent, image: source, at, order: top + 10 })
  })
  return ok ? name : null
}

// --- animations ----------------------------------------------------------------------------------

export function freeAnimationName(doc: RigDoc, animations: Record<string, RigAnimation>, wish: string): string {
  const base = wish.replace(/[^A-Za-z0-9_-]+/g, '').replace(/^[^A-Za-z]+/, '') || 'animation'
  const taken = (n: string) => !!doc.animations[n] || !!animations[n]
  if (!taken(base)) return base
  for (let i = 2; ; i++) if (!taken(`${base}${i}`)) return `${base}${i}`
}

export function selectAnimation(path: string, name: string | null): void {
  characterStore.getState().patchUi(path, { animation: name, frame: 0 })
  characterStore.getState().set({ keys: [], playing: false })
}

export function createAnimationAction(s: Session, wish: string, partial: Partial<RigAnimation> = {}): string | null {
  const name = freeAnimationName(s.doc, s.animations, wish)
  const ok = commit(s.path, `New animation ${name}`, (doc) => setAnimation(doc, name, createAnimation({ fps: 10, frames: 8, loop: true, ease: 'smooth', ...partial })))
  if (!ok) return null
  characterStore.getState().setMode('animate')
  selectAnimation(s.path, name)
  return name
}

export function duplicateAnimation(s: Session, name: string): string | null {
  const copy = freeAnimationName(s.doc, s.animations, `${name}Copy`)
  const ok = commit(s.path, `Duplicate ${name}`, (doc) => {
    let next = doc
    for (const key of Object.keys(s.animations)) {
      if (key !== name && !key.startsWith(`${name}@`)) continue
      next = setAnimation(next, copy + key.slice(name.length), JSON.parse(JSON.stringify(doc.animations[key] ?? s.animations[key])) as RigAnimation)
    }
    return next
  })
  if (ok) selectAnimation(s.path, copy)
  return ok ? copy : null
}

/** Renames an animation and its facing versions ("walk@up"). */
export function renameAnimationAction(s: Session, from: string, to: string): boolean {
  const name = to.trim()
  if (!name || name === from) return false
  const ok = commit(s.path, `Rename ${from} to ${name}`, (doc) => {
    let next = doc
    for (const key of Object.keys(doc.animations)) if (key === from || key.startsWith(`${from}@`)) next = renameAnimation(next, key, name + key.slice(from.length))
    return next
  })
  if (ok) selectAnimation(s.path, name)
  return ok
}

export function deleteAnimation(s: Session, name: string): boolean {
  const keys = Object.keys(s.doc.animations).filter((k) => k === name || k.startsWith(`${name}@`))
  if (!keys.length) {
    toast.info(`"${name}" comes from a shared animation set`, { description: 'It is not stored in this character, so it cannot be deleted here.', id: 'character-edit' })
    return false
  }
  return commit(s.path, `Delete ${name}`, (doc) => keys.reduce((d, k) => (d.animations[k] ? removeAnimation(d, k) : d), doc))
}

/** Gives a facing its own version of the shown animation, starting as a copy of what plays there. */
export function makeFacingVersion(s: Session): boolean {
  if (!s.animation || !s.view || !s.anim) return false
  const key = `${s.animation}@${viewSource(s.doc, s.view).source}`
  const copy = JSON.parse(JSON.stringify(s.anim)) as RigAnimation
  return commit(s.path, `Own ${s.animation} for facing ${viewSource(s.doc, s.view).source}`, (doc) => setAnimation(doc, key, copy))
}
