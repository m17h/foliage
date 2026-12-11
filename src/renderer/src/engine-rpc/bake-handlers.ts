/** Engine RPC handlers for pixel-art bakes (see shared/bake/rpc). */
import { z } from 'zod'
import { BAKE_FILE_SUFFIX, isBakeRecipePath, parseBakeRecipe, type BakeRecipe } from '@shared/bake'
import type { BakeRpcMethods, BakeToolImage, BakeToolResult } from '@shared/bake/rpc'
import { isModelPath } from '@shared/scene'
import { bakeController, type BakeReport } from '@/bake/controller'
import type { PreparedBake, SequenceOut } from '@/bake/engine'
import { contactSheet, pictureBase64, stack, type Picture } from '@/bake/previews'
import { describeDressed, dressedSequences } from '@/bake/gear-view'

type Handlers = { [M in keyof BakeRpcMethods]: (params: BakeRpcMethods[M]['params']) => Promise<BakeRpcMethods[M]['result']> }

const image = (pic: Picture): BakeToolImage => ({ base64: pictureBase64(pic), mimeType: 'image/png', width: pic.width, height: pic.height })

/** Largest whole scale that keeps a sheet of `cols` frames within ~1500 px wide. */
const fitScale = (cols: number, fw: number, max = 4) => Math.max(1, Math.min(max, Math.floor(1500 / Math.max(1, cols * (fw + 2)))))

const defaultDirection = (p: PreparedBake) => (p.directions.find((d) => d.name === 'down') ?? p.directions[0]!).name

/**
 * Overview: every direction (first drawing of the first animation, as a
 * circle check), then every animation in the default direction.
 */
function overview(p: PreparedBake, sequences: readonly SequenceOut[]): Picture {
  const first = p.animations[0]!
  const rows: { frames: Uint8Array[] }[] = []
  if (p.directions.length > 1) rows.push({ frames: p.directions.map((d) => sequences.find((s) => s.animation === first && s.direction === d.name)?.rgba[0]).filter((f): f is Uint8Array => !!f) })
  const dir = defaultDirection(p)
  for (const a of p.animations) {
    const s = sequences.find((x) => x.animation === a && x.direction === dir)
    if (s) rows.push({ frames: s.rgba })
  }
  const cols = Math.max(...rows.map((r) => r.frames.length))
  return contactSheet(rows, p.canvas.width, p.canvas.height, { scale: fitScale(cols, p.canvas.width, 3) })
}

/** One animation in every direction (rows), real size and enlarged. */
function animationSheet(p: PreparedBake, sequences: readonly SequenceOut[], animation: string, direction?: string, scale?: number): Picture {
  const rows = p.directions
    .filter((d) => !direction || d.name === direction)
    .map((d) => sequences.find((s) => s.animation === animation && s.direction === d.name))
    .filter((s): s is SequenceOut => !!s)
    .map((s) => ({ frames: s.rgba }))
  const cols = Math.max(1, ...rows.map((r) => r.frames.length))
  return contactSheet(rows, p.canvas.width, p.canvas.height, { scale: scale ?? fitScale(cols, p.canvas.width, 5) })
}

function reportText(r: BakeReport): string {
  const p = r.prepared
  const lines: string[] = []
  lines.push(`${r.recipePath} -> ${r.outputs.sheet} (+ ${r.outputs.image.split('/').pop()}, normal map ${r.outputs.normalMap.split('/').pop()})${r.written.length ? '' : ' (unchanged)'}`)
  lines.push(`frame ${p.canvas.width}x${p.canvas.height} px, feet (pivot) at ${p.canvas.pivot.join(',')}; model ${p.resolved.heightPx} px tall; ${p.resolved.sheetPixelsPerUnit} px per world unit; view ${p.resolved.view}`)
  const named = p.directions.filter((d) => d.name)
  lines.push(named.length ? `directions: ${named.map((d) => (d.mirrorOf ? `${d.name} (mirror of ${d.mirrorOf})` : d.name)).join(', ')}${p.symmetry.symmetric ? '' : `; model NOT symmetric (${Math.round(p.symmetry.mismatch * 100)}% differs, colors ${p.symmetry.differing.join(', ')})`}` : 'one facing (right); the engine flips it for left (sprite.flipX)')
  lines.push(
    `animations: ${p.animations
      .map((a) => {
        const plan = p.plans.get(a)!.plan
        const secs = plan.repeats.reduce((x, y) => x + y, 0) / plan.fps
        return `${a} ${plan.times.length} drawings ${secs.toFixed(2)} s ${plan.loop ? 'loop' : 'once'}`
      })
      .join('; ')}`,
  )
  lines.push(`colors: ${r.facts.colors} used, ${p.classes.length} ramps from the model's colors ${p.classes.map((c) => c.key).join(' ')}${p.style ? `, mapped to style "${p.style.name}"` : ''}; outline ${p.resolved.outline}; shading ${p.recipe.shading}`)
  lines.push(`stability: ${r.facts.flickerRepaired} flicker px repaired; worst boil ${r.facts.worstBoil}%${p.thinNames.length ? `; kept thin parts visible: ${p.thinNames.join(', ')}` : ''}`)
  for (const w of r.warnings) lines.push(`warning: ${w}`)
  const anim = p.animations.find((a) => /walk|run/i.test(a)) ?? p.animations[0]!
  lines.push(
    named.length
      ? `use: sprite { image: "${r.outputs.sheet}", animation: "${anim}", direction: "${named[0]!.name}" }; code: entity.sprite.direction = "down-left" picks "${anim}@down-left" (clips are "<animation>@<direction>"; plain "${anim}" = ${defaultDirection(p)})`
      : `use: sprite { image: "${r.outputs.sheet}", animation: "${anim}" }`,
  )
  lines.push(`baked in ${(r.facts.ms / 1000).toFixed(1)} s; edits to the model, recipe or style re-bake by themselves`)
  return lines.join('\n')
}

function settingsPatch(recipe: BakeRecipe, settings: Record<string, unknown>): BakeRecipe {
  const raw: Record<string, unknown> = { ...recipe }
  for (const [key, value] of Object.entries(settings)) {
    if (['format', 'version', 'model', 'outputs', 'baked', 'fixes'].includes(key)) throw new Error(`"${key}" can't be changed here.`)
    if (value === null) delete raw[key]
    else raw[key] = value
  }
  const parsed = parseBakeRecipe(JSON.stringify(raw))
  if (!parsed.ok) throw new Error(`Invalid settings: ${parsed.error}`)
  return parsed.recipe
}

async function result(report: BakeReport, focus?: string): Promise<BakeToolResult> {
  const p = report.prepared
  const anim = focus && p.animations.includes(focus) ? focus : (p.animations.find((a) => /walk|run/i.test(a)) ?? p.animations[0]!)
  const images = [image(overview(p, report.sequences))]
  if (p.directions.length > 1 || p.animations.length > 1) images.push(image(animationSheet(p, report.sequences, anim)))
  return { text: reportText(report), images }
}

function recipePathOf(path: string): string {
  const p = path.replaceAll('\\', '/').replace(/^\.?\//, '')
  if (!isBakeRecipePath(p)) throw new Error(`"${path}" is not a bake recipe (it ends in ${BAKE_FILE_SUFFIX}).`)
  return p
}

export const bakeHandlers: Handlers = {
  async 'bake.create'({ model, name, settings }) {
    const modelPath = model.replaceAll('\\', '/').replace(/^\.?\//, '')
    if (!isModelPath(modelPath)) throw new Error(`"${model}" is not a 3D model. Use a project path ending in .glb or .gltf.`)
    const c = bakeController()
    const parsed = parseBakeRecipe(JSON.stringify({ model: modelPath, ...(settings ?? {}) }))
    if (!parsed.ok) throw new Error(`Invalid settings: ${parsed.error}`)
    let recipe = parsed.recipe
    if (!recipe.view) recipe = { ...recipe, view: (await c.prepare(null, recipe, modelPath)).prepared.resolved.view }
    const path = await c.createRecipe(modelPath, recipe, name)
    return result(await c.bakeQueued(path))
  },
  async 'bake.update'({ recipe, settings }) {
    const path = recipePathOf(recipe)
    const c = bakeController()
    const next = settingsPatch(await c.readRecipe(path), settings)
    await c.saveRecipe(path, next, { bake: false })
    return result(await c.bakeQueued(path))
  },
  async 'bake.preview'({ recipe, animation, direction, scale, stability, gear }) {
    const path = recipePathOf(recipe)
    const c = bakeController()
    const r = await c.readRecipe(path)
    const { prepared, warnings } = await c.prepare(path, r)
    const anim = animation ?? prepared.animations.find((a) => /walk|run/i.test(a)) ?? prepared.animations[0]!
    if (!prepared.animations.includes(anim)) throw new Error(`No animation "${anim}" in this bake (it has: ${prepared.animations.join(', ')}).`)
    if (direction && !prepared.directions.some((d) => d.name === direction)) throw new Error(`No direction "${direction}" (it has: ${prepared.directions.map((d) => d.name || '(one facing)').join(', ')}).`)
    if (gear && Object.keys(gear).length) {
      // Wearing items: every animation in the default (or given) direction, then the chosen one in every direction.
      const d = await dressedSequences(c.engine, prepared, gear)
      const dir = direction ?? defaultDirection(prepared)
      const rows = prepared.animations.map((a) => d.sequences.find((s) => s.animation === a && s.direction === dir)).filter((s) => !!s)
      const cols = Math.max(1, ...rows.map((s) => s.rgba.length))
      const images = [image(contactSheet(rows.map((s) => ({ frames: s.rgba })), prepared.canvas.width, prepared.canvas.height, { scale: scale ?? fitScale(cols, prepared.canvas.width, 4) }))]
      if (prepared.directions.length > 1) {
        const all = d.sequences.filter((s) => s.animation === anim)
        const n = Math.max(1, ...all.map((s) => s.rgba.length))
        images.push(image(contactSheet(all.map((s) => ({ frames: s.rgba })), prepared.canvas.width, prepared.canvas.height, { scale: scale ?? fitScale(n, prepared.canvas.width, 4) })))
      }
      const lines = [
        `Wearing ${Object.entries(gear).map(([s, i]) => `${s}=${i}`).join(', ')}. Picture 1: rows = animations (${prepared.animations.join(', ')})${dir ? ` facing ${dir}` : ''}${prepared.directions.length > 1 ? `; picture 2: ${anim} in every direction (${prepared.directions.map((x) => x.name).join(', ')})` : ''}. Top strip real size, below enlarged.`,
        ...describeDressed(d),
        `Fits live in ${prepared.modelPath.replace(/\.(glb|gltf)$/i, '')}.motion.json "gear" (meters and degrees in the bone's frame); a change re-bakes only that item.`,
      ]
      const status = c.statusOf(path)
      for (const g of status?.gear ?? []) if (g.state !== 'ready') lines.push(`layer ${g.slot}=${g.item}: ${g.state}${g.error ? ` (${g.error})` : ''}`)
      return { text: lines.join('\n'), images }
    }
    const sequences: SequenceOut[] = []
    for (const d of prepared.directions) if (!direction || d.name === direction) sequences.push(await c.engine.sequence(prepared, anim, d))
    const images = [image(animationSheet(prepared, sequences, anim, direction, scale))]
    const lines = [`${anim}${direction ? ` @${direction}` : ''}: ${sequences[0]?.rgba.length ?? 0} drawings, frame ${prepared.canvas.width}x${prepared.canvas.height}; rows = ${direction ? direction : prepared.directions.map((d) => d.name || 'one facing').join(', ')}; top strip real size, below enlarged`]
    lines.push(...sequences.filter((s) => !s.mirrorOf).map((s) => `${s.direction || 'facing'}: flicker repaired ${s.result.flicker.repaired} px, boil ${(s.result.boil * 100).toFixed(1)}%, fixes applied ${s.result.fixesApplied}${s.result.fixesStale ? `, ${s.result.fixesStale} stale` : ''}; poses ${s.result.poses.join(' ')}`))
    if (stability) {
      const dir = prepared.directions.find((d) => d.name === (direction ?? defaultDirection(prepared)))!
      const source = dir.mirrorOf ? prepared.directions.find((d) => d.name === dir.mirrorOf)! : dir
      const off = await c.engine.sequence({ ...prepared, key: prepared.key + '|raw', shade: { ...prepared.shade, hysteresis: 0 } }, anim, source, { repair: false })
      const on = await c.engine.sequence(prepared, anim, source)
      const s = Math.max(2, Math.min(6, Math.floor(1500 / (on.rgba.length * (prepared.canvas.width + 2)))))
      images.push(image(stack([contactSheet([{ frames: off.rgba }], prepared.canvas.width, prepared.canvas.height, { scale: s }), contactSheet([{ frames: on.rgba }], prepared.canvas.width, prepared.canvas.height, { scale: s })])))
      lines.push(`stability (top: no hysteresis or repair, ${off.result.flicker.found} flicker px, boil ${(off.result.boil * 100).toFixed(1)}%; bottom: as baked, ${on.result.flicker.found} found / ${on.result.flicker.repaired} repaired, boil ${(on.result.boil * 100).toFixed(1)}%)`)
    }
    lines.push(...warnings.map((w) => `warning: ${w}`))
    return { text: lines.join('\n'), images }
  },
  async 'bake.touchUp'({ recipe, animation, direction = '', frame, pixels, clear }) {
    const path = recipePathOf(recipe)
    const c = bakeController()
    const r = await c.readRecipe(path)
    const { prepared } = await c.prepare(path, r)
    const dir = prepared.directions.find((d) => d.name === direction)
    if (!dir) throw new Error(`No direction "${direction}" (it has: ${prepared.directions.map((d) => d.name || '"" (one facing)').join(', ')}).`)
    if (dir.mirrorOf) throw new Error(`"${direction}" is the mirror image of "${dir.mirrorOf}": touch up "${dir.mirrorOf}" instead (or set mirror "never").`)
    const seq = await c.engine.sequence(prepared, animation, dir)
    const pose = seq.result.poses[frame]
    if (!pose) throw new Error(`${animation} has ${seq.result.poses.length} drawings (0..${seq.result.poses.length - 1}).`)
    let fixes = r.fixes.filter((f) => !(f.animation === animation && f.direction === direction && f.frame === frame && (clear || f.pose !== pose)))
    if (!clear && pixels?.length) {
      const existing = fixes.find((f) => f.animation === animation && f.direction === direction && f.frame === frame)
      const merged = new Map((existing?.pixels ?? []).map((px) => [`${px[0]},${px[1]}`, px]))
      for (const [x, y, color] of pixels) {
        if (x >= prepared.canvas.width || y >= prepared.canvas.height) throw new Error(`Pixel ${x},${y} is outside the ${prepared.canvas.width}x${prepared.canvas.height} frame.`)
        merged.set(`${x},${y}`, [x, y, color === '' || color === 'erase' ? '' : color.toLowerCase()])
      }
      fixes = fixes.filter((f) => f !== existing)
      fixes.push({ animation, direction, frame, pose, pixels: [...merged.values()] as [number, number, string][] })
    }
    const next = parseBakeRecipe(JSON.stringify({ ...r, fixes }))
    if (!next.ok) throw new Error(next.error)
    await c.saveRecipe(path, next.recipe, { bake: false })
    const report = await c.bakeQueued(path)
    const after = report.sequences.find((s) => s.animation === animation && s.direction === direction)!
    const pic = contactSheet([{ frames: [seq.rgba[frame]!, after.rgba[frame]!] }], prepared.canvas.width, prepared.canvas.height, { scale: Math.max(4, Math.min(10, Math.floor(700 / prepared.canvas.height))) })
    return { text: `${clear ? 'Cleared' : 'Painted'} ${animation}${direction ? `@${direction}` : ''} drawing ${frame} (pose ${pose}); left: before, right: after. The fix stays through re-bakes while this pose is unchanged.`, images: [image(pic)] }
  },
}

const settings = z.record(z.string(), z.unknown())
const path = z.string().min(1).max(500)
export const bakeSchemas = {
  'bake.create': z.strictObject({ model: path, name: path.optional(), settings: settings.optional() }),
  'bake.update': z.strictObject({ recipe: path, settings }),
  'bake.preview': z.strictObject({ recipe: path, animation: z.string().min(1).max(60).optional(), direction: z.string().max(40).optional(), scale: z.number().int().min(1).max(12).optional(), stability: z.boolean().optional(), gear: z.record(z.string().max(80), z.string().max(160)).optional() }),
  'bake.touchUp': z.strictObject({
    recipe: path,
    animation: z.string().min(1).max(60),
    direction: z.string().max(40).optional(),
    frame: z.number().int().min(0).max(255),
    pixels: z.array(z.tuple([z.number().int().min(0).max(1023), z.number().int().min(0).max(1023), z.string().max(9)])).max(4096).optional(),
    clear: z.boolean().optional(),
  }),
}
