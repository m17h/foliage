/**
 * `window.__foliageBake` (dev builds): bake from scripts (`scripts/shot.mjs
 * --eval`) and get contact sheets back as PNG data URLs, plus the
 * before/after views of the temporal-stability pass.
 */
import { parseBakeRecipe, type BakeRecipeInput } from '@shared/bake'
import { openBakeScreen } from '@/panels/bake/session'
import { bakeController } from './controller'
import { contactSheet, pictureDataUrl, stack } from './previews'
import type { PreparedBake, SequenceOut } from './engine'
import { describeDressed, dressedSequences } from './gear-view'

function sheetsOf(p: PreparedBake, sequences: readonly SequenceOut[], scale: number) {
  const out: Record<string, string> = {}
  for (const animation of p.animations) {
    const rows = p.directions.map((d) => sequences.find((s) => s.animation === animation && s.direction === d.name)).filter((s): s is SequenceOut => !!s)
    out[animation] = pictureDataUrl(contactSheet(rows.map((s) => ({ frames: s.rgba })), p.canvas.width, p.canvas.height, { scale }))
  }
  return out
}

export function installBakeDevHook(): void {
  const c = bakeController()
  ;(window as unknown as { __foliageBake: unknown }).__foliageBake = {
    controller: c,
    /** Creates (or replaces the settings of) a recipe for a model and bakes it. */
    async bake(modelPath: string, input: Omit<BakeRecipeInput, 'model'> & { name?: string }, options: { scale?: number } = {}) {
      const { name, ...rest } = input
      const parsed = parseBakeRecipe(JSON.stringify({ model: modelPath, ...rest }))
      if (!parsed.ok) throw new Error(parsed.error)
      const path = name ? (name.endsWith('.bake.json') ? name : `${name}.bake.json`) : null
      let recipePath: string
      if (path && (await fetch(`age-game://game/project/${path}`, { cache: 'no-store' }).then((r) => r.ok).catch(() => false))) {
        const current = await c.readRecipe(path)
        await c.saveRecipe(path, { ...parsed.recipe, model: current.model, outputs: current.outputs, baked: current.baked }, { bake: false })
        recipePath = path
      } else recipePath = await c.createRecipe(modelPath, parsed.recipe, path ?? undefined)
      const report = await c.bakeQueued(recipePath)
      return {
        recipePath,
        outputs: report.outputs,
        facts: report.facts,
        warnings: report.warnings,
        canvas: report.prepared.canvas,
        classes: report.prepared.classes.map((k) => `${k.key} ${(k.weight * 100).toFixed(1)}%`),
        thresholds: report.prepared.shade.thresholds,
        plans: Object.fromEntries([...report.prepared.plans].map(([k, v]) => [k, { times: v.plan.times.map((t) => +t.toFixed(3)), fps: v.plan.fps, repeats: v.plan.repeats, loop: v.plan.loop, keys: v.plan.keys }])),
        symmetry: report.prepared.symmetry,
        prepareMs: report.prepared.ms,
        sequenceMs: report.sequences.map((s) => Math.round(s.ms)),
        sheets: sheetsOf(report.prepared, report.sequences, options.scale ?? 4),
      }
    },
    /** The character wearing gear (slot -> "table/id"): a contact sheet per animation (rows = directions) and facts. */
    async gear(recipePath: string, worn: Record<string, string>, options: { scale?: number; animations?: string[] } = {}) {
      const recipe = await c.readRecipe(recipePath)
      const { prepared } = await c.prepare(recipePath, recipe)
      const dressed = await dressedSequences(c.engine, prepared, worn, { animations: options.animations })
      const sheets: Record<string, string> = {}
      for (const animation of new Set(dressed.sequences.map((s) => s.animation))) {
        const rows = dressed.sequences.filter((s) => s.animation === animation)
        sheets[animation] = pictureDataUrl(contactSheet(rows.map((s) => ({ frames: s.rgba })), prepared.canvas.width, prepared.canvas.height, { scale: options.scale ?? 4 }))
      }
      return { sheets, facts: describeDressed(dressed), canvas: prepared.canvas, directions: prepared.directions.map((d) => d.name), status: c.statusOf(recipePath) }
    },
    /** Opens the pixel-art screen for a model or recipe. */
    open: (target: { modelPath?: string; recipePath?: string }) => openBakeScreen(target),
    /** Same animation and direction with the temporal pass off (hysteresis 0, no repair) and on, stacked. */
    async stability(recipePath: string, animation: string, direction = '', scale = 6) {
      const recipe = await c.readRecipe(recipePath)
      const { prepared } = await c.prepare(recipePath, recipe)
      const dir = prepared.directions.find((d) => d.name === direction) ?? prepared.directions[0]!
      const on = await c.engine.sequence(prepared, animation, dir.mirrorOf ? prepared.directions.find((d) => d.name === dir.mirrorOf)! : dir)
      const offPrepared: PreparedBake = { ...prepared, key: prepared.key + '|nohyst', shade: { ...prepared.shade, hysteresis: 0 } }
      const off = await c.engine.sequence(offPrepared, animation, dir.mirrorOf ? prepared.directions.find((d) => d.name === dir.mirrorOf)! : dir, { repair: false })
      const w = prepared.canvas.width
      const h = prepared.canvas.height
      const before = contactSheet([{ frames: off.rgba }], w, h, { scale })
      const after = contactSheet([{ frames: on.rgba }], w, h, { scale })
      return {
        before: { flicker: off.result.flicker, boil: off.result.boil },
        after: { flicker: on.result.flicker, boil: on.result.boil },
        image: pictureDataUrl(stack([before, after])),
      }
    },
  }
}
