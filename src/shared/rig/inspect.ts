/**
 * Looking at a layered character without pictures: a compact text
 * description (part tree with pivots and sizes, variants, animations) with
 * warnings, joint checks (holes that open when parts turn), an exploded view
 * and a parts sheet for checking a split.
 */
import { RigComposer, partPivot, treeOrder, type RigImageLookup } from './compose'
import { motionWarnings } from './checks'
import { contactSheet, drawText, type ContactFrame } from './contact'
import { evaluate, mergedKeys, restPose, unknownParts } from './evaluate'
import { rigOrigin, sourcePath, type RigAnimation, type RigDoc, type RigPart, type Vec2 } from './format'
import { createImage, fillRect, upscale, type PixelImage } from './image'

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100))
const vec = (v: Vec2) => `[${fmt(v[0])}, ${fmt(v[1])}]`

export interface DescribeOptions {
  lookup?: RigImageLookup
  /** Where each animation comes from when not the rig itself (name -> set file). */
  sources?: Record<string, string>
  /** Warnings from loading (missing images, bad values). */
  warnings?: string[]
}

/** Problems worth fixing, in plain words. */
export function rigWarnings(rig: RigDoc, animations: Record<string, RigAnimation>, lookup?: RigImageLookup): string[] {
  const out: string[] = []
  const moving = new Set<string>()
  for (const anim of Object.values(animations)) {
    for (const [part, props] of mergedKeys(anim)) {
      moving.add(part)
      // IK turns the part's parent too.
      if (props.has('reach')) {
        const parent = rig.parts.find((p) => p.name === part)?.parent
        if (parent) moving.add(parent)
      }
    }
  }
  // Chains and stepping feet (and the upper legs IK turns) move by themselves.
  for (const part of rig.parts) if (part.chain) moving.add(part.name)
  for (const foot of rig.legs?.feet ?? []) {
    moving.add(foot)
    const parent = rig.parts.find((p) => p.name === foot)?.parent
    if (parent) moving.add(parent)
  }
  out.push(...selfMotionWarnings(rig, animations, lookup))
  for (const part of rig.parts) {
    const image = part.image && lookup ? lookup(part.image) : null
    if (part.image && lookup && !image) out.push(`part "${part.name}": its image "${sourcePath(part.image)}" is missing`)
    if (image) {
      const p = partPivot(part, image)
      if (p[0] < -0.5 || p[1] < -0.5 || p[0] > image.width + 0.5 || p[1] > image.height + 0.5) out.push(`part "${part.name}": pivot ${vec(p)} is outside its ${image.width}x${image.height} image`)
    }
    for (const [name, source] of Object.entries(part.variants)) if (lookup && !lookup(source)) out.push(`part "${part.name}": variant "${name}" image "${sourcePath(source)}" is missing`)
    if (Object.keys(animations).length && !moving.has(part.name) && part.parent !== null && !(part.image === '' && Object.keys(part.variants).length)) out.push(`part "${part.name}" never moves in any animation (fine if it is rigid with its parent)`)
    if (!part.visible && ![...Object.values(animations)].some((a) => mergedKeys(a).get(part.name)?.has('visible'))) out.push(`part "${part.name}" is hidden and no animation shows it (show it with "equip" or a "visible" key)`)
    if (part.parent === null && rig.parts.filter((p) => p.parent === null).length > 1) out.push(`part "${part.name}" has no parent; usually only the body (torso) is a root`)
  }
  for (const [name, anim] of Object.entries(animations)) {
    const unknown = unknownParts(rig, anim)
    if (unknown.length) out.push(`animation "${name}" names parts this character does not have: ${unknown.join(', ')}`)
    const keys = [...anim.poses.map((p) => p.f), ...Object.values(anim.tracks).flatMap((t) => Object.values(t).flatMap((k) => k!.map((x) => x[0])))]
    const late = keys.filter((f) => f >= anim.frames)
    if (late.length) out.push(`animation "${name}" has keys at frame ${Math.max(...late)} but is only ${anim.frames} frames long`)
    for (const [f] of anim.events) if (f >= anim.frames) out.push(`animation "${name}": event at frame ${f} is past its ${anim.frames} frames`)
    for (const [part, props] of mergedKeys(anim)) {
      const variant = props.get('variant')
      const p = rig.parts.find((x) => x.name === part)
      if (p && variant) for (const k of variant) if (typeof k.v === 'string' && k.v && !p.variants[k.v]) out.push(`animation "${name}": part "${part}" has no variant "${k.v}"`)
    }
  }
  return out
}

/** A compact description of a character for agents. */
export function describeRig(rig: RigDoc, animations: Record<string, RigAnimation>, options: DescribeOptions = {}): string {
  const lines: string[] = []
  const origin = rigOrigin(rig)
  lines.push(`${rig.name ? `"${rig.name}" ` : ''}${rig.size[0]}x${rig.size[1]} px frames, origin ${vec(origin)} (the entity's position), ${rig.pixelsPerUnit} px per unit, ${rig.style}, outline ${rig.outline.mode}${rig.outline.mode !== 'none' ? ` ${rig.outline.color}` : ''}, normals ${rig.normals}`)
  lines.push('Parts (tree; [order] higher is in front; pivot in the part image; at = rest position of the pivot from the parent pivot):')
  const kids = new Map<string | null, RigPart[]>()
  for (const p of rig.parts) kids.set(p.parent, [...(kids.get(p.parent) ?? []), p])
  const walk = (parent: string | null, indent: string) => {
    for (const p of kids.get(parent) ?? []) {
      const image = p.image && options.lookup ? options.lookup(p.image) : null
      const size = image ? `${image.width}x${image.height}` : p.image ? '?x?' : 'no image'
      const extra = [
        p.rotation ? `rot ${fmt(p.rotation)}` : '',
        p.scale[0] !== 1 || p.scale[1] !== 1 ? `scale ${vec(p.scale)}` : '',
        Object.keys(p.variants).length ? `variants ${Object.keys(p.variants).join('/')}${p.variant ? ` (shows ${p.variant})` : ''}` : '',
        Object.keys(p.points).length ? `points ${Object.entries(p.points).map(([n, v]) => `${n} ${vec(v)}`).join(', ')}` : '',
        p.visible ? '' : 'hidden',
        p.spring ? 'spring' : '',
        p.chain ? `chain of ${p.chain.count} (${[p.chain.follow ? 'follow' : '', p.chain.wave ? `wave ${fmt(p.chain.wave.amplitude)}°` : '', p.chain.hang ? 'hang' : ''].filter(Boolean).join(' + ') || 'still'}; segments ${p.name}#2..${p.name}#${p.chain.count})` : '',
        p.flex ? `flex${p.flex.breathe ? ' + breathe' : ''}${rig.style === 'pixel' ? ' (ignored: pixel style)' : ''}` : '',
      ].filter(Boolean)
      lines.push(`${indent}- ${p.name} [${fmt(p.order)}] ${size} pivot ${vec(partPivot(p, image))} at ${vec(p.at)}${extra.length ? ` ${extra.join('; ')}` : ''}`)
      walk(p.name, indent + '  ')
    }
  }
  walk(null, '')
  const names = Object.keys(animations)
  lines.push(names.length ? 'Animations:' : 'Animations: none yet (add starter motions or write poses).')
  for (const name of names) {
    const a = animations[name]!
    const keyed = [...mergedKeys(a).keys()]
    const ms = Math.round((a.frames / a.fps) * 1000)
    lines.push(`- ${name}: ${a.frames} frames at ${fmt(a.fps)} fps (${ms} ms)${a.loop ? ', loops' : ', once'}; ${a.poses.length} poses; moves ${keyed.length} parts${a.events.length ? `; events ${a.events.map(([f, n]) => `${n}@${f}`).join(', ')}` : ''}${a.speed ? `; ground speed ${fmt(a.speed)} px/s` : ''}${options.sources?.[name] ? ` (from ${options.sources[name]})` : ''}`)
  }
  if (rig.legs) lines.push(`Legs that step: feet ${rig.legs.feet.map((f, i) => `${f} (group ${rig.legs!.groups?.[i] ?? i % 2})`).join(', ')}; stride ${fmt(rig.legs.stride)} px, lift ${fmt(rig.legs.lift)} px, step ${fmt(rig.legs.stepTime)} s, bob ${fmt(rig.legs.bob)} px, ${rig.legs.ground === 'top' ? 'top-down' : 'side view (stands on the ground)'}. Sheets show the gait at each animation's speed; games step live.`)
  if (rig.use.length) lines.push(`Uses animation sets: ${rig.use.map((u) => `${u.file}${Object.keys(u.map).length ? ` (renamed ${Object.entries(u.map).map(([a, b]) => `${a}->${b}`).join(', ')})` : ''}${u.offsetScale !== 1 ? ` offsets x${u.offsetScale}` : ''}`).join('; ')}`)
  const warnings = [...(options.warnings ?? []), ...rigWarnings(rig, animations, options.lookup), ...(options.lookup ? motionWarnings(rig, animations, options.lookup) : [])]
  if (warnings.length) lines.push('Warnings:', ...warnings.slice(0, 30).map((w) => `- ${w}`))
  return lines.join('\n')
}

/** Problems with chains, stepping legs and bending parts. */
export function selfMotionWarnings(rig: RigDoc, animations: Record<string, RigAnimation>, lookup?: RigImageLookup): string[] {
  const out: string[] = []
  const byName = new Map(rig.parts.map((p) => [p.name, p]))
  for (const foot of rig.legs?.feet ?? []) {
    const part = byName.get(foot)
    const parent = part?.parent ? byName.get(part.parent) : undefined
    if (!parent) out.push(`legs: foot "${foot}" has no upper leg (give it a parent leg part for the two-bone IK)`)
    else if (parent.parent === null) out.push(`legs: foot "${foot}" hangs from the root "${parent.name}"; IK would turn the whole body (put an upper leg between them)`)
    for (const [name, anim] of Object.entries(animations)) if (mergedKeys(anim).get(foot)?.has('reach')) {
      out.push(`legs: animation "${name}" keys reach on "${foot}"; stepping legs replace it (key the body instead)`)
      break
    }
  }
  for (const part of rig.parts) {
    if (part.flex && rig.style === 'pixel') out.push(`part "${part.name}": flex only bends smooth (painted) rigs; pixel art stays rigid`)
    if (part.chain && part.spring) out.push(`part "${part.name}": has both a chain and a spring; use the chain's "hang" instead`)
  }
  if (lookup && rig.parts.some((p) => p.chain)) {
    // Does every chain fit in the frame at rest?
    const composer = new RigComposer(lookup)
    const placed = composer.place(rig, restPose(rig))
    for (const part of rig.parts) {
      if (!part.chain) continue
      const out_ = Object.entries(placed).filter(([n, p]) => n.startsWith(part.name + '#') && (p.pivot[0] < 0 || p.pivot[1] < 0 || p.pivot[0] > rig.size[0] || p.pivot[1] > rig.size[1]))
      if (out_.length) out.push(`part "${part.name}": ${out_.length} of its ${part.chain.count} chain segments are outside the ${rig.size[0]}x${rig.size[1]} frame at rest (make the frame bigger, the spacing smaller or the chain shorter)`)
    }
  }
  return out
}

// --- joint checks ---------------------------------------------------------------------------------

/** Angles the starter motions turn conventional parts by (degrees, both ways). */
const CHECK_ANGLES: Record<string, number> = { head: 12, armFront: 60, armBack: 50, thighFront: 40, thighBack: 40, shinFront: 40, shinBack: 40, body: 0, torso: 0, tail1: 25, head_: 0 }

export interface JointCheck {
  part: string
  angle: number
  /** Pixels that become see-through holes inside the character at that angle. */
  holes: number
}

/**
 * Turns each part (with its children) by the angles animations use and
 * counts the holes that open inside the silhouette: places where the part
 * covered nothing drawn behind it.
 */
export function jointChecks(rig: RigDoc, lookup: RigImageLookup, angles: Record<string, number> = {}): JointCheck[] {
  const composer = new RigComposer(lookup)
  const flat: RigDoc = { ...rig, outline: { ...rig.outline, mode: 'none' }, normals: 'none' }
  const rest = composer.compose(flat, restPose(flat), { normals: false }).color
  const out: JointCheck[] = []
  for (const part of rig.parts) {
    if (!part.parent) continue
    const angle = angles[part.name] ?? CHECK_ANGLES[part.name] ?? (/tail|cape|hair|scarf/i.test(part.name) ? 25 : 20)
    if (!angle) continue
    let worst = 0
    let worstAngle = angle
    for (const a of [angle, -angle]) {
      const pose = restPose(flat)
      pose[part.name]!.rot = a
      const f = composer.compose(flat, pose, { normals: false }).color
      let holes = 0
      const w = f.width
      for (let y = 0; y < f.height; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (f.data[i * 4 + 3]! > 0 || rest.data[i * 4 + 3]! === 0) continue
        let n = 0
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const xx = x + dx
          const yy = y + dy
          if (xx >= 0 && yy >= 0 && xx < w && yy < f.height && f.data[(yy * w + xx) * 4 + 3]! > 0) n++
        }
        if (n >= 3) holes++
      }
      if (holes > worst) [worst, worstAngle] = [holes, a]
    }
    out.push({ part: part.name, angle: worstAngle, holes: worst })
  }
  return out
}

// --- pictures for checking --------------------------------------------------------------------------

/** The rest pose with every joint pulled apart, so each part and its pivot can be seen. */
export function explodedView(rig: RigDoc, lookup: RigImageLookup, spread = 4): PixelImage {
  const pad = spread * 6
  const exploded: RigDoc = {
    ...rig,
    size: [rig.size[0] + pad * 2, rig.size[1] + pad * 2],
    origin: [rigOrigin(rig)[0] + pad, rigOrigin(rig)[1] + pad],
    outline: { ...rig.outline, mode: rig.outline.mode === 'none' ? 'none' : 'parts' },
    normals: 'none',
    parts: rig.parts.map((p) => {
      const len = Math.hypot(p.at[0], p.at[1]) || 1
      return p.parent ? { ...p, at: [p.at[0] + (p.at[0] / len) * spread, p.at[1] + (p.at[1] / len) * spread] as Vec2 } : p
    }),
  }
  return new RigComposer(lookup).compose(exploded, restPose(exploded), { normals: false }).color
}

export interface SheetPart {
  name: string
  image: PixelImage
  pivot: Vec2
  /** 1 where pixels were invented to fill hidden areas. */
  filledMask?: Uint8Array
}

/** Every part on its own, enlarged, with its pivot (red) and invented pixels (striped magenta). */
export function partsSheet(parts: SheetPart[], scale = 8): PixelImage {
  const frames: ContactFrame[] = parts.map((p) => {
    const big = upscale(p.image, scale)
    if (p.filledMask) {
      for (let y = 0; y < p.image.height; y++) for (let x = 0; x < p.image.width; x++) {
        if (!p.filledMask[y * p.image.width + x]) continue
        for (let k = 0; k < scale; k++) fillRect(big, x * scale + k, y * scale + ((k * 2) % scale), 1, 1, [255, 40, 200, 255])
      }
    }
    fillRect(big, Math.round(p.pivot[0] * scale) - 2, Math.round(p.pivot[1] * scale) - 2, 5, 5, [255, 40, 40, 255])
    return { image: big, label: `${p.name} ${p.image.width}x${p.image.height}` }
  })
  return contactSheet(frames, { scale: 1, columns: Math.min(6, Math.max(1, frames.length)), background: '#6b6f7a', title: 'parts: red = pivot, magenta stripes = invented (check or redraw)' })
}

/** Frames of one animation as composed images, for contact sheets. */
export function animationFrames(rig: RigDoc, anim: RigAnimation, lookup: RigImageLookup, composer = new RigComposer(lookup)): { image: PixelImage; parts: ReturnType<RigComposer['place']> }[] {
  const out: { image: PixelImage; parts: ReturnType<RigComposer['place']> }[] = []
  for (let f = 0; f < anim.frames; f++) {
    const frame = composer.compose(rig, evaluate(rig, anim, f), { normals: false })
    out.push({ image: frame.color, parts: frame.parts })
  }
  return out
}

/** Puts a caption bar above an image. */
export function captioned(image: PixelImage, caption: string): PixelImage {
  const out = createImage(Math.max(image.width, caption.length * 4 + 8), image.height + 12)
  fillRect(out, 0, 0, out.width, out.height, [24, 25, 30, 255])
  drawText(out, caption, 4, 3, [235, 235, 240, 255])
  for (let y = 0; y < image.height; y++) out.data.set(image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4), ((y + 12) * out.width) * 4)
  return out
}

export { treeOrder }
