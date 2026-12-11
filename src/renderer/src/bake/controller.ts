/**
 * Keeps baked sprites alive. Watches the open project's recipes
 * (`*.bake.json`), their models and their styles; when any of them changes
 * (the user re-exports a model, the agent edits a recipe, Blender writes a
 * new version), the recipe is baked again in the background and its three
 * outputs are replaced, so scenes using the sprite update by themselves.
 *
 * Rules:
 *  - A recipe writes exactly the files it records in `outputs` (chosen on
 *    the first bake so they collide with nothing) and nothing else.
 *  - The recipe's `baked` fingerprint (model bytes, recipe, style, engine
 *    version) tells whether outputs are current; on opening a project, only
 *    recipes whose fingerprint differs are baked again.
 *  - Our own writes are recognized and do not trigger another bake.
 *  - One bake at a time, yielding to the UI between frames.
 */
import { hashBytes } from '@runtime/render/models'
import {
  BAKE_FILE_SUFFIX,
  bakeOutputPaths,
  freshOutputs,
  isBakeRecipePath,
  isModelLook,
  builtinLook,
  parseBakeRecipe,
  recipePathFor,
  relativeToRecipe,
  resolveFromRecipe,
  serializeBakeRecipe,
  type BakeRecipe,
  type DocPalette,
  type ProjectFacts,
} from '@shared/bake'
import { bytesToBase64 } from '@shared/pixel/base64'
import { parsePixelDoc } from '@shared/pixel/format'
import { encodePng } from '@shared/pixel/png'
import { PIXEL_STYLE_SUFFIX, parsePixelStyle, type PixelStyle } from '@shared/pixel/styles'
import type { FileNode } from '@shared/project'
import { bridge } from '@/lib/bridge'
import { editorModelAssets } from '@/lib/model-assets'
import { projectFileUrl, readProjectText } from '@/lib/project-files'
import { bakeStore, type BakeFacts } from '@/store/bake'
import { projectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { BakeEngine, bakeFacts, type PreparedBake, type SequenceOut } from './engine'
import { bakeGearLayers, gearDependsOn, gearUpToDate, sidecarHashText } from './gear-bake'
import { gameDataStore } from '@/game-data/store'

/** Bumped when the pipeline's output changes, so old bakes are redone once. */
export const BAKE_ENGINE_VERSION = 2

export interface BakeReport {
  recipePath: string
  recipe: BakeRecipe
  outputs: { image: string; normalMap: string; sheet: string }
  prepared: PreparedBake
  sequences: SequenceOut[]
  facts: BakeFacts
  warnings: string[]
  /** Files written this time (nothing when the outputs were already identical). */
  written: string[]
}

const norm = (p: string) => p.replaceAll('\\', '/').replace(/^\.\//, '')

function allFiles(nodes: readonly FileNode[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.kind === 'directory') allFiles(n.children ?? [], out)
    else out.push(n.path)
  }
  return out
}

function textHash(text: string): string {
  return hashBytes(new TextEncoder().encode(text))
}

export class BakeController {
  readonly engine = new BakeEngine()
  /** Recipe path -> what it depends on (project paths). */
  private readonly deps = new Map<string, { model: string; style: string | null }>()
  /** Recipes whose next bake only needs their gear layers (the character itself is current unless its fingerprint says otherwise). */
  private readonly gearOnly = new Set<string>()
  /** Recipe path -> worn models its gear layers are baked from. */
  readonly gearModels = new Map<string, Set<string>>()
  /** Paths we wrote -> hash of what we wrote (watcher events matching it are ours). */
  private readonly ownWrites = new Map<string, string>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private queue: string[] = []
  private running: Promise<void> | null = null
  private cancel: { cancelled: boolean } | null = null
  private generation = 0

  /** Wires the controller to the open project. Returns the stop function. */
  start(): () => void {
    const onProject = (path: string | null) => {
      this.generation++
      this.queue = []
      if (this.cancel) this.cancel.cancelled = true
      for (const t of this.timers.values()) clearTimeout(t)
      this.timers.clear()
      this.deps.clear()
      this.engine.clear()
      bakeStore.setState({ statuses: {}, session: null })
      if (path) void this.scan(true)
    }
    onProject(projectStore.getState().project?.path ?? null)
    const offProject = projectStore.subscribe((state, prev) => {
      if (state.project?.path !== prev.project?.path) onProject(state.project?.path ?? null)
    })
    const offFiles = window.bridge
      ? bridge.on('project:fileChanged', (event) => {
          if (event.isDirectory) return
          void this.fileChanged(norm(event.path), event.kind)
        })
      : () => {}
    // Game data changed (an item's worn model, a slot's `shows`): gear layers of every character are checked again.
    let dataTimer: ReturnType<typeof setTimeout> | null = null
    const offData = gameDataStore.subscribe((state, prev) => {
      if (state.files === prev.files || !prev.connected) return
      if (dataTimer) clearTimeout(dataTimer)
      dataTimer = setTimeout(() => {
        dataTimer = null
        for (const path of this.deps.keys()) this.schedule(path, 0, { gearOnly: true })
      }, 900)
    })
    return () => {
      offProject()
      offFiles()
      offData()
      if (dataTimer) clearTimeout(dataTimer)
      this.engine.dispose()
    }
  }

  /** Finds recipes; with `check`, queues those whose outputs are missing or out of date. */
  async scan(check: boolean): Promise<string[]> {
    const generation = this.generation
    const files = allFiles(await bridge.invoke('project:listFiles'))
    if (generation !== this.generation) return []
    const recipes = files.filter(isBakeRecipePath)
    const present = new Set(files)
    for (const path of recipes) {
      const text = await readProjectText(path)
      if (!text) continue
      const parsed = parseBakeRecipe(text)
      if (!parsed.ok) {
        bakeStore.getState().setStatus(path, { state: 'error', error: `The recipe can’t be read: ${parsed.error}` })
        continue
      }
      this.remember(path, parsed.recipe)
      if (!check) continue
      const outputs = bakeOutputPaths(path, parsed.recipe)
      const missing = !parsed.recipe.outputs || !present.has(outputs.image) || !present.has(outputs.sheet)
      const fingerprint = await this.fingerprint(path, parsed.recipe).catch(() => null)
      if (missing || (fingerprint && fingerprint !== parsed.recipe.baked)) this.schedule(path, 800)
      // Gear may have changed while the project was closed (items, fits, data): checked quietly, baked if needed.
      else if (parsed.recipe.gear !== false) this.schedule(path, 2500, { gearOnly: true, quiet: true })
    }
    return recipes
  }

  private remember(path: string, recipe: BakeRecipe): void {
    const model = resolveFromRecipe(path, recipe.model)
    const style = !isModelLook(recipe.style) && recipe.style.endsWith(PIXEL_STYLE_SUFFIX) ? resolveFromRecipe(path, recipe.style) : null
    if (model) this.deps.set(path, { model, style })
  }

  private async fileChanged(path: string, kind: 'added' | 'changed' | 'removed'): Promise<void> {
    const own = this.ownWrites.get(path)
    if (isBakeRecipePath(path)) {
      if (kind === 'removed') {
        this.deps.delete(path)
        // Nothing is baked for a recipe that is gone (an undone or renamed duplicate): its files would come back.
        const timer = this.timers.get(path)
        if (timer) clearTimeout(timer)
        this.timers.delete(path)
        this.queue = this.queue.filter((p) => p !== path)
        if (this.current === path && this.cancel) this.cancel.cancelled = true
        bakeStore.getState().clearStatus(path)
        return
      }
      const text = await readProjectText(path)
      if (text === null) return
      if (own && own === textHash(text)) return
      const parsed = parseBakeRecipe(text)
      if (!parsed.ok) {
        bakeStore.getState().setStatus(path, { state: 'error', error: `The recipe can’t be read: ${parsed.error}` })
        return
      }
      this.remember(path, parsed.recipe)
      this.schedule(path)
      return
    }
    if (own) return // one of our outputs (a PNG or sheet): never a reason to bake
    for (const [recipe, models] of this.gearModels) if (models.has(path)) this.schedule(recipe, 350, { gearOnly: true })
    for (const [recipe, deps] of this.deps) {
      // The model, its style, or a file the model is built from (its .motion.json, animation libraries, buffers).
      if (deps.model === path || deps.style === path || (editorModelAssets().peek(deps.model)?.files.has(path) ?? false)) {
        if (kind === 'removed' && deps.model === path) {
          bakeStore.getState().setStatus(recipe, { state: 'error', error: `The model ${path} was removed. The pixel art stays as it is.` })
          continue
        }
        // The sidecar's `gear` (where items sit) only changes gear layers; the fingerprint decides whether the character too.
        this.schedule(recipe, 350, { gearOnly: gearDependsOn(path) })
      }
    }
  }

  /** Bakes a recipe soon (coalescing bursts of changes); `gearOnly`: only gear changed (the character is checked by its fingerprint). */
  schedule(recipePath: string, delay = 350, options: { gearOnly?: boolean; quiet?: boolean } = {}): void {
    const pending = this.timers.has(recipePath) || this.queue.includes(recipePath)
    if (options.gearOnly) {
      if (!pending) this.gearOnly.add(recipePath)
    } else this.gearOnly.delete(recipePath)
    const t = this.timers.get(recipePath)
    if (t) clearTimeout(t)
    if (!options.quiet && (!bakeStore.getState().statuses[recipePath] || bakeStore.getState().statuses[recipePath]!.state !== 'baking')) bakeStore.getState().setStatus(recipePath, { state: 'queued' })
    this.timers.set(
      recipePath,
      setTimeout(() => {
        this.timers.delete(recipePath)
        if (!this.queue.includes(recipePath)) this.queue.push(recipePath)
        // A newer change to the recipe being baked restarts it.
        if (this.current === recipePath && this.cancel) this.cancel.cancelled = true
        void this.pump()
      }, delay),
    )
  }

  private current: string | null = null

  private pump(): Promise<void> {
    if (this.running) return this.running
    this.running = (async () => {
      while (this.queue.length) {
        const path = this.queue.shift()!
        this.current = path
        try {
          await this.bakeNow(path)
        } catch {
          // Status already says why.
        } finally {
          this.current = null
        }
      }
    })().finally(() => {
      this.running = null
    })
    return this.running
  }

  /** Reads the inputs of a recipe: model template, look. */
  async inputs(recipePath: string | null, recipe: BakeRecipe, modelPathOverride?: string) {
    const modelPath = modelPathOverride ?? (recipePath ? resolveFromRecipe(recipePath, recipe.model) : null)
    if (!modelPath) throw new Error(`The model "${recipe.model}" is outside the project.`)
    const assets = editorModelAssets()
    await assets.whenSettled([modelPath])
    const asset = assets.get(modelPath)
    if (asset.state === 'error' || !asset.data) throw new Error(asset.error ?? `The model ${modelPath} could not be loaded.`)
    const look = await this.look(recipePath, recipe)
    return { modelPath, template: asset.data, version: asset.version, ...look }
  }

  /** The style of a recipe (built-in or a project file) and, when its palette is a document, that palette. */
  async look(recipePath: string | null, recipe: BakeRecipe): Promise<{ style: PixelStyle | null; styleDoc: DocPalette | null; styleText: string; warnings: string[] }> {
    const warnings: string[] = []
    if (isModelLook(recipe.style)) return { style: null, styleDoc: null, styleText: '', warnings }
    let style = builtinLook(recipe.style)
    let styleText = recipe.style
    if (!style) {
      const path = recipePath ? resolveFromRecipe(recipePath, recipe.style) : norm(recipe.style)
      const text = path ? await readProjectText(path) : null
      const parsed = text ? parsePixelStyle(text) : null
      if (parsed?.ok) {
        style = parsed.style
        styleText = text!
      } else warnings.push(`The look "${recipe.style}" was not found${parsed && !parsed.ok ? ` (${parsed.error})` : ''}; the model's own colors are used.`)
    }
    let styleDoc: DocPalette | null = null
    if (style && typeof style.palette === 'string' && style.palette.endsWith('.pixel.json')) {
      const text = await readProjectText(norm(style.palette))
      const parsed = text ? parsePixelDoc(text) : null
      if (parsed?.ok) {
        styleDoc = { colors: parsed.doc.palette.map((p) => p.color), ramps: parsed.doc.ramps.map((r) => r.colors) }
        styleText += text
      } else warnings.push(`The style's palette document ${style.palette} could not be read; the model's own colors are shaded instead.`)
    }
    return { style, styleDoc, styleText, warnings }
  }

  /** What the outputs of a recipe are made from; a different value means bake again. */
  async fingerprint(recipePath: string, recipe: BakeRecipe): Promise<string> {
    const modelPath = resolveFromRecipe(recipePath, recipe.model)
    if (!modelPath) return 'missing'
    const response = await fetch(projectFileUrl(modelPath), { cache: 'no-store' })
    if (!response.ok) return 'missing'
    let model = hashBytes(new Uint8Array(await response.arrayBuffer()))
    // Clips from the model's animation libraries are baked too: their files count.
    const assets = editorModelAssets()
    await assets.whenSettled([modelPath])
    for (const file of [...(assets.peek(modelPath)?.files ?? [])].filter((f) => f !== modelPath).sort()) {
      const r = await fetch(projectFileUrl(file), { cache: 'no-store' }).catch(() => null)
      if (!r?.ok) continue
      const bytes = new Uint8Array(await r.arrayBuffer())
      // Where gear sits (the sidecar's `gear`) changes gear layers, not the character.
      const text = sidecarHashText(file, bytes)
      model = hashBytes(new TextEncoder().encode(`${model}|${file}|${text === null ? hashBytes(bytes) : textHash(text)}`))
    }
    const look = await this.look(recipePath, recipe)
    const { baked: _baked, outputs: _outputs, ...rest } = recipe
    void _baked
    void _outputs
    return `${BAKE_ENGINE_VERSION}-${model}-${textHash(JSON.stringify(rest))}-${textHash(look.styleText)}`.slice(0, 80)
  }

  /** Facts about the open scene that pick defaults (view, pixels per unit). */
  projectFacts(): ProjectFacts {
    const doc = sceneStore.getState().doc
    if (!doc) return { sceneMode: null, gravity: true, cameraPixelsPerUnit: null }
    const camera = doc.entities.find((e) => e.components.camera?.pixelPerfect)?.components.camera
    return { sceneMode: doc.mode, gravity: Math.abs(doc.gravity[1]) > 1e-6, cameraPixelsPerUnit: camera?.pixelsPerUnit ?? null }
  }

  /** Prepares a bake for a draft (screen previews: nothing is written). */
  async prepare(recipePath: string | null, recipe: BakeRecipe, modelPath?: string): Promise<{ prepared: PreparedBake; warnings: string[] }> {
    const inputs = await this.inputs(recipePath, recipe, modelPath)
    const prepared = await this.engine.prepare({ modelPath: inputs.modelPath, modelVersion: inputs.version, template: inputs.template, recipe, project: this.projectFacts(), style: inputs.style, styleDoc: inputs.styleDoc })
    return { prepared, warnings: [...inputs.warnings, ...prepared.warnings] }
  }

  /** Bakes a recipe now and writes its outputs. */
  async bakeNow(recipePath: string): Promise<BakeReport> {
    const status = bakeStore.getState()
    const generation = this.generation
    const started = performance.now()
    // A gear check says "baking" only once it finds something to bake.
    if (!this.gearOnly.has(recipePath)) status.setStatus(recipePath, { state: 'baking', done: 0, total: 0, label: 'Preparing', error: null })
    const cancel = { cancelled: false }
    this.cancel = cancel
    try {
      const text = await readProjectText(recipePath)
      if (text === null) throw new Error(`The recipe ${recipePath} was not found.`)
      const parsed = parseBakeRecipe(text)
      if (!parsed.ok) throw new Error(`The recipe can’t be read: ${parsed.error}`)
      let recipe = parsed.recipe
      this.remember(recipePath, recipe)
      const gearOnly = this.gearOnly.delete(recipePath)
      if (gearOnly && recipe.outputs && recipe.baked) {
        const outputs = bakeOutputPaths(recipePath, recipe)
        const files = new Set(allFiles(await bridge.invoke('project:listFiles')))
        if (files.has(outputs.image) && files.has(outputs.sheet) && (await this.fingerprint(recipePath, recipe)) === recipe.baked) {
          // Nothing to do (most checks on opening and after data changes): no preparing, no status change.
          const { template } = await this.inputs(recipePath, recipe)
          if (await gearUpToDate(recipePath, recipe, template, readProjectText, files)) {
            const previous = bakeStore.getState().statuses[recipePath]
            if (previous && previous.state !== 'done' && previous.state !== 'error') bakeStore.getState().setStatus(recipePath, { state: 'done', label: 'Done' })
            throw new Error('up to date')
          }
          const { prepared, warnings } = await this.prepare(recipePath, recipe)
          const gear = await this.bakeGear(recipePath, recipe, prepared, cancel, generation)
          if (gear.roomChanged) throw new Error('cancelled')
          const previous = bakeStore.getState().statuses[recipePath]
          bakeStore.getState().setStatus(recipePath, { state: 'done', done: 1, total: 1, label: 'Done', error: null, warnings: [...(previous?.warnings ?? []).filter((w) => !w.startsWith('Gear: ')), ...gear.warnings], at: Date.now() })
          const sequences = await this.engine.all(prepared, { signal: cancel })
          return { recipePath, recipe, outputs, prepared, sequences, facts: previous?.facts ?? ({} as BakeFacts), warnings: [...warnings, ...gear.warnings], written: gear.written }
        }
      }
      if (gearOnly) bakeStore.getState().setStatus(recipePath, { state: 'baking', done: 0, total: 0, label: 'Preparing', error: null })
      const { prepared, warnings } = await this.prepare(recipePath, recipe)
      const sequences = await this.engine.all(prepared, {
        signal: cancel,
        onProgress: (p) => bakeStore.getState().setStatus(recipePath, { done: p.done, total: p.total, label: p.label }),
      })
      if (generation !== this.generation || cancel.cancelled) throw new Error('cancelled')
      // Outputs: the recorded ones, or new names that collide with nothing.
      let recipeChanged = false
      if (!recipe.outputs) {
        const taken = new Set(allFiles(await bridge.invoke('project:listFiles')))
        recipe = { ...recipe, outputs: freshOutputs(recipePath, taken) }
        recipeChanged = true
      }
      const outputs = bakeOutputPaths(recipePath, recipe)
      const pack = this.engine.pack(prepared, sequences, { image: relativeToRecipe(outputs.sheet, outputs.image), normalMap: relativeToRecipe(outputs.sheet, outputs.normalMap) })
      const written: string[] = []
      const image = encodePng({ width: pack.width, height: pack.height, data: pack.image }, { level: 6 })
      const normal = encodePng({ width: pack.width, height: pack.height, data: pack.normal }, { level: 6 })
      for (const [path, bytes] of [[outputs.image, image], [outputs.normalMap, normal]] as const) {
        if (await this.writeBytes(path, bytes)) written.push(path)
      }
      if (await this.writeText(outputs.sheet, pack.text)) written.push(outputs.sheet)
      const fingerprint = await this.fingerprint(recipePath, recipe)
      if (fingerprint !== recipe.baked) {
        recipe = { ...recipe, baked: fingerprint }
        recipeChanged = true
      }
      if (recipeChanged) await this.writeText(recipePath, serializeBakeRecipe(recipe))
      const f = bakeFacts(sequences)
      const facts: BakeFacts = {
        frameWidth: prepared.canvas.width,
        frameHeight: prepared.canvas.height,
        width: pack.width,
        height: pack.height,
        colors: f.colors,
        animations: prepared.animations.length,
        directions: prepared.directions.map((d) => d.name).filter(Boolean),
        mirrored: prepared.directions.filter((d) => d.mirrorOf).map((d) => d.name),
        drawings: sequences.filter((s) => !s.mirrorOf).reduce((n, s) => n + s.result.frames.length, 0),
        flickerFound: f.flickerFound,
        flickerRepaired: f.flickerRepaired,
        worstBoil: f.worstBoil,
        staleFixes: f.staleFixes,
        thinParts: prepared.thinNames,
        symmetric: prepared.symmetry.symmetric,
        ms: Math.round(performance.now() - started),
      }
      const gear = await this.bakeGear(recipePath, recipe, prepared, cancel, generation)
      if (gear.roomChanged) throw new Error('cancelled')
      written.push(...gear.written)
      const allWarnings = [...warnings, ...gear.warnings]
      if (f.staleFixes) allWarnings.push(`${f.staleFixes} painted ${f.staleFixes === 1 ? 'fix no longer matches its frame' : 'fixes no longer match their frames'} (the pose changed); kept in the recipe but not applied.`)
      if (f.worstBoil > 6) allWarnings.push(`Shading changes on ${f.worstBoil}% of pixels between some frames while the surface barely moves (boil). Softer shading or fewer frames will look calmer.`)
      bakeStore.getState().setStatus(recipePath, { state: 'done', done: 1, total: 1, label: 'Done', error: null, warnings: allWarnings, facts, at: Date.now() })
      return { recipePath, recipe, outputs, prepared, sequences, facts, warnings: allWarnings, written }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message === 'up to date') {
        // Checked and current: nothing was baked.
      } else if (message === 'cancelled' || message === 'Bake cancelled') {
        if (generation === this.generation) bakeStore.getState().setStatus(recipePath, { state: 'queued', label: 'Waiting' })
      } else bakeStore.getState().setStatus(recipePath, { state: 'error', error: message })
      throw error
    } finally {
      if (this.cancel === cancel) this.cancel = null
    }
  }

  /**
   * Bakes the gear layers of a character whose sheet is current: only layers
   * whose fingerprint changed, in the background with progress. When an item
   * reaches outside the frame, the recipe gets more `room` and everything is
   * baked again (`roomChanged`).
   */
  private async bakeGear(recipePath: string, recipe: BakeRecipe, prepared: PreparedBake, cancel: { cancelled: boolean }, generation: number) {
    const result = await bakeGearLayers({
      engine: this.engine,
      recipePath,
      recipe,
      prepared,
      cancel,
      fingerprint: recipe.baked ?? '',
      readText: readProjectText,
      writeBytes: (path, bytes) => this.writeBytes(path, bytes),
      writeText: (path, text) => this.writeText(path, text),
      remove: (path) => this.removeOwn(path),
      listFiles: async () => new Set(allFiles(await bridge.invoke('project:listFiles'))),
      progress: (label, done, total, layers) => bakeStore.getState().setStatus(recipePath, { state: 'baking', label, done, total, error: null, ...(layers ? { gear: layers } : {}) }),
      layers: (layers) => bakeStore.getState().setStatus(recipePath, { gear: layers }),
    })
    if (generation !== this.generation || cancel.cancelled) throw new Error('cancelled')
    this.gearModels.set(recipePath, new Set(result.models))
    if (result.room) {
      await this.writeText(recipePath, serializeBakeRecipe({ ...recipe, room: result.room }))
      this.schedule(recipePath, 50)
      return { ...result, roomChanged: true }
    }
    return { ...result, roomChanged: false }
  }

  private async removeOwn(path: string): Promise<void> {
    this.ownWrites.set(path, 'removed')
    await bridge.invoke('project:removeFiles', [path], []).catch(() => null)
  }

  /** The status of a recipe (and its gear layers), for scripts. */
  statusOf(recipePath: string) {
    return bakeStore.getState().statuses[recipePath] ?? null
  }

  /** Resolves when nothing is queued or baking. */
  async idle(): Promise<void> {
    for (let i = 0; i < 2400; i++) {
      if (!this.running && !this.queue.length && !this.timers.size) return
      await (this.running ?? new Promise((r) => setTimeout(r, 250)))
    }
  }

  /** Bakes a recipe in the queue (after whatever is baking) and resolves with its report. */
  async bakeQueued(recipePath: string): Promise<BakeReport> {
    await this.running
    // Asked for a bake (a tool, the screen): a whole one, whatever a pending gear check wanted.
    this.gearOnly.delete(recipePath)
    return this.bakeNow(recipePath)
  }

  /** Writes a new recipe for a model (choosing a free name) and returns its path. Nothing is baked yet. */
  async createRecipe(modelPath: string, recipe: BakeRecipe, name?: string): Promise<string> {
    const taken = new Set(allFiles(await bridge.invoke('project:listFiles')))
    const path = name ? (name.endsWith(BAKE_FILE_SUFFIX) ? norm(name) : `${norm(name)}${BAKE_FILE_SUFFIX}`) : recipePathFor(modelPath, recipe.view ?? 'side', taken)
    if (taken.has(path)) throw new Error(`${path} already exists. Adjust that recipe instead, or choose another name.`)
    const relative = { ...recipe, model: relativeToRecipe(path, modelPath), outputs: freshOutputs(path, taken), baked: undefined }
    await this.writeText(path, serializeBakeRecipe(relative))
    this.remember(path, relative)
    return path
  }

  /** Saves a changed recipe (keeping its outputs and fingerprint fields); the watcher is bypassed, the bake is scheduled. */
  async saveRecipe(recipePath: string, recipe: BakeRecipe, options: { bake?: boolean } = {}): Promise<void> {
    await this.writeText(recipePath, serializeBakeRecipe(recipe))
    this.remember(recipePath, recipe)
    if (options.bake !== false) this.schedule(recipePath, 250)
  }

  async readRecipe(recipePath: string): Promise<BakeRecipe> {
    const text = await readProjectText(recipePath)
    if (text === null) throw new Error(`${recipePath} was not found.`)
    const parsed = parseBakeRecipe(text)
    if (!parsed.ok) throw new Error(`${recipePath} can’t be read: ${parsed.error}`)
    return parsed.recipe
  }

  private async writeText(path: string, text: string): Promise<boolean> {
    const hash = textHash(text)
    const current = await readProjectText(path)
    if (current !== null && textHash(current) === hash) return false
    this.ownWrites.set(path, hash)
    const result = await bridge.invoke('project:writeFile', path, text)
    if (!result.ok) throw new Error(`Could not write ${path}: ${result.error}`)
    return true
  }

  private async writeBytes(path: string, bytes: Uint8Array): Promise<boolean> {
    const hash = hashBytes(bytes)
    if (this.ownWrites.get(path) === hash) {
      const response = await fetch(projectFileUrl(path), { cache: 'no-store' }).catch(() => null)
      if (response?.ok && hashBytes(new Uint8Array(await response.arrayBuffer())) === hash) return false
    }
    this.ownWrites.set(path, hash)
    const result = await bridge.invoke('project:writeBytes', path, bytesToBase64(bytes))
    if (!result.ok) throw new Error(`Could not write ${path}: ${result.error}`)
    return true
  }
}

let controller: BakeController | null = null

export function bakeController(): BakeController {
  controller ??= new BakeController()
  return controller
}

/** Started once from `main.tsx`. */
export function startBakeSync(): () => void {
  return bakeController().start()
}

