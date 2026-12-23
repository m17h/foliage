/**
 * Reusable objects in the running game: the project's `.object.json` files
 * (listed by the build and read when the game starts), copies in scenes
 * expanded before a scene is built, and `game.spawn("assets/objects/crate")`.
 *
 * Spawning is synchronous: the files are loaded up front and each object's
 * expanded template is turned into a spawn spec once and reused, so
 * spawning hundreds of projectiles or pickups costs only creating them.
 */
import { isKit2dPath, kit2dDefaultsFor, kit2dDocAt, setKit2dDefaults } from '@shared/kit2d/catalog'
import type { Entity as SceneEntity, SceneDoc } from '@shared/scene'
import { copyOfEntity, isObjectPath, normalizeObjectPath, parseObject, type ObjectDoc } from '@shared/objects/format'
import { LinkContext, linkedFiles, type ObjectSource, type Template } from '@shared/objects/link'
import type { EntitySpec } from './api'
import { specSourceIds } from './spec-sources'

export class RuntimeObjects implements ObjectSource {
  private readonly docs = new Map<string, ObjectDoc>()
  private readonly failed = new Map<string, string>()
  private readonly byId = new Map<string, string>()
  private context = new LinkContext(this)
  private readonly specs = new Map<string, EntitySpec>()
  /** Files the game made copies of while playing. */
  private readonly spawned = new Set<string>()

  constructor(
    private readonly url: (path: string) => string,
    private readonly warn: (message: string) => void,
  ) {}

  resolve(link: { file: string; id?: string }): { path: string; doc: ObjectDoc } | null {
    // 2D kit objects placed without being copied into the project (the engine draws them).
    if (isKit2dPath(link.file)) {
      const kit = kit2dDocAt(link.file)
      if (kit) return { path: link.file, doc: kit }
    }
    const path = normalizeObjectPath(link.file)
    const doc = this.docs.get(path)
    if (doc) return { path, doc }
    const moved = link.id ? this.byId.get(link.id) : undefined
    return moved ? { path: moved, doc: this.docs.get(moved)! } : null
  }

  /** Reads object files (the build lists every one in the project). */
  async load(paths: readonly string[]): Promise<void> {
    const wanted = [...new Set(paths.filter((p) => !isKit2dPath(p)).map(normalizeObjectPath))].filter((p) => !this.docs.has(p) && !this.failed.has(p))
    await Promise.all(wanted.map((path) => this.read(path)))
    this.changed()
  }

  private async read(path: string): Promise<void> {
    try {
      const response = await fetch(this.url(path))
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const parsed = parseObject(await response.text())
      if (!parsed.ok) throw new Error(parsed.error)
      this.docs.set(path, parsed.doc)
      this.failed.delete(path)
      if (parsed.doc.id) this.byId.set(parsed.doc.id, path)
    } catch (error) {
      this.docs.delete(path)
      this.failed.set(path, error instanceof Error ? error.message : String(error))
    }
  }

  private changed(): void {
    this.context = new LinkContext(this)
    this.specs.clear()
  }

  /** A changed file (the editor tells the game while it plays): new spawns use the new version. */
  async invalidate(path: string): Promise<void> {
    if (!isObjectPath(path)) return
    this.failed.delete(path)
    await this.read(path)
    this.changed()
  }

  /** The reusable objects made of `path` that copies were spawned from, with their parts as they are now. */
  spawnedFrom(path: string): Map<string, Map<string, SceneEntity>> {
    const changed = normalizeObjectPath(path)
    const out = new Map<string, Map<string, SceneEntity>>()
    for (const file of this.spawned) {
      const template = this.context.template({ file })
      if (!('error' in template) && template.uses.has(changed)) out.set(file, this.partsOf(file)!)
    }
    return out
  }

  /** The parts of a reusable object by the id each has in its file (null: it can't be read). */
  partsOf(file: string): Map<string, SceneEntity> | null {
    const template = this.context.template({ file })
    return 'error' in template ? null : new Map(template.parts.map((p) => [p.entity.id, p.entity]))
  }

  /** A scene with every copy expanded into its root and parts (objects it names are read first). */
  async expandScene(doc: SceneDoc): Promise<SceneDoc> {
    // Short 2D kit paths ("2D kit/oak") take this scene's view and look.
    if (doc.mode === '2d') setKit2dDefaults(kit2dDefaultsFor(doc as never))
    const files = linkedFiles(doc.entities)
    if (!files.length) return doc
    // Nested objects: keep reading what the loaded ones name until nothing is missing.
    for (let round = 0; round < 12; round++) {
      const missing = new Set<string>()
      for (const file of files) if (!this.resolve({ file })) missing.add(normalizeObjectPath(file))
      for (const object of this.docs.values()) for (const e of object.entities) {
        const link = copyOfEntity(e)
        if (link && !this.resolve(link)) missing.add(normalizeObjectPath(link.file))
      }
      for (const path of [...missing]) if (this.failed.has(path)) missing.delete(path)
      if (!missing.size) break
      await this.load([...missing])
    }
    const { entities, problems } = this.context.expand(doc.entities)
    for (const problem of problems) {
      const why = this.failed.get(normalizeObjectPath(problem.file))
      this.warn(`Entity "${problem.id}": ${problem.message}${why ? ` (${why})` : ''}`)
    }
    return { ...doc, entities }
  }

  /** Spawn data of a reusable object, or an error that says what is wrong. */
  spec(path: string): EntitySpec {
    const file = normalizeObjectPath(path)
    const cached = this.specs.get(file)
    if (cached) return cached
    const template = this.context.template({ file })
    if ('error' in template) {
      const why = this.failed.get(file)
      const known = [...this.docs.keys()].slice(0, 12)
      throw new Error(
        `game.spawn("${path}"): ${why ? `${file} could not be read: ${why}` : template.error}` +
          (known.length ? ` Reusable objects of this project: ${known.join(', ')}.` : ' This project has no reusable objects (.object.json files) yet.'),
      )
    }
    const spec = specOf(template)
    this.specs.set(file, spec)
    this.spawned.add(file)
    return spec
  }

  /** The root and parts of a reusable object (`game.preload`). */
  parts(path: string): SceneEntity[] {
    this.spec(path)
    const template = this.context.template({ file: normalizeObjectPath(path) })
    return 'error' in template ? [] : template.parts.map((p) => p.entity)
  }

  get loaded(): number {
    return this.docs.size
  }
}

/** The spawn tree of a template: root and parts nested by their parents. */
function specOf(template: Template): EntitySpec {
  const node = (entity: SceneEntity, link: boolean): EntitySpec => {
    const spec: EntitySpec = {
      name: entity.name,
      enabled: entity.enabled,
      transform: entity.transform,
      components: (link ? { ...entity.components, copyOf: { file: template.file, ...(template.id ? { id: template.id } : {}) } } : entity.components) as EntitySpec['components'],
      children: [],
    }
    // Joints between parts connect each spawned copy's own parts (physics/joints.ts).
    specSourceIds.set(spec, entity.id)
    return spec
  }
  const root = node(template.parts[0]!.entity, true)
  root.name = template.name
  // The root's position in the file is ignored: copies stand where they are put.
  root.transform = { ...template.parts[0]!.entity.transform, position: [0, 0, 0] }
  const byPath = new Map<string, EntitySpec>([['', root]])
  for (const part of template.parts.slice(1)) {
    const spec = node(part.entity, false)
    byPath.set(part.path, spec)
    ;(byPath.get(part.parent ?? '') ?? root).children!.push(spec)
  }
  return root
}
