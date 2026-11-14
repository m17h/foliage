/** Engine RPC handlers for 3D models and shared motion (see shared/model-rpc). */
import { z } from 'zod'
import type { ModelDescription, ModelRpcMethods, MotionSearchResult } from '@shared/model-rpc'
import { MOTION_CATEGORIES, packClipRef, parsePackClipRef, preferInPlace, searchMotion, sidecarPathFor, wantsRootMotion, type ClipFacts, type MotionCategory } from '@shared/motion'
import { isModelPath } from '@shared/scene'
import { findEntity } from '@shared/scene-ops'
import { bridge } from '@/lib/bridge'
import { editorModelAssets } from '@/lib/model-assets'
import { sceneStore } from '@/store/scene'

type Handlers = { [M in keyof ModelRpcMethods]: (params: ModelRpcMethods[M]['params']) => Promise<ModelRpcMethods[M]['result']> }

const round = (v: number) => Math.round(v * 1000) / 1000

export const modelHandlers: Handlers = {
  async 'model.describe'({ path }) {
    if (!isModelPath(path)) throw new Error(`"${path}" is not a glTF model. Use a project path ending in .glb or .gltf.`)
    const assets = editorModelAssets()
    await assets.whenSettled([path])
    const asset = assets.get(path)
    const template = asset.data
    const info = asset.info
    const bones = template ? [...template.bones] : (info?.bones ?? [])
    const boneSet = new Set(bones)
    const b = template && !template.bounds.isEmpty() ? template.bounds : null
    const result: ModelDescription = {
      path,
      ok: asset.state === 'ready',
      error: asset.error,
      clips: template
        ? template.clipInfo.map((c) => ({ name: c.name, duration: c.duration, ...('source' in c ? { source: (c as { source: string }).source } : {}) }))
        : (info?.clips.map((c) => ({ name: c.name, duration: c.duration })) ?? []),
      bones,
      nodes: (template ? [...template.names] : (info?.nodes ?? [])).filter((n) => !boneSet.has(n)).slice(0, 60),
      skinned: template?.skinned ?? (info?.skins ?? 0) > 0,
      triangles: info?.triangles ?? 0,
      materials: info?.materials ?? 0,
      textures: info?.textures ?? 0,
      size: b ? [round(b.max.x - b.min.x), round(b.max.y - b.min.y), round(b.max.z - b.min.z)] : null,
      bottom: b ? round(b.min.y) : null,
      externalFiles: info?.externalFiles ?? [],
      notes: info?.notes ?? [],
      motion: null,
    }
    const motion = template?.motion
    if (motion && template?.skinned) {
      const report = motion.report()
      const mapping = motion.mapping
      result.motion = {
        sidecar: sidecarPathFor(path),
        libraries: (motion.sidecar?.libraries ?? []).map((p) => {
          const lib = motion.libraries.find((l) => l.path === p)
          return { path: p, clips: lib?.clips.length ?? 0, error: lib ? lib.error : 'not loaded (see problems)' }
        }),
        scheme: mapping.scheme,
        humanoid: mapping.humanoid,
        missing: mapping.missing,
        summary: report?.summary ?? null,
        warnings: report?.warnings ?? [],
        problems: [...motion.problems],
      }
    }
    return result
  },

  async 'motion.search'({ query, model, category, limit }) {
    const items: { facts: ClipFacts; source: string; clip: string; attached: boolean }[] = []
    const searched: { source: string; clips: number }[] = []
    const notes: string[] = []
    if (model) {
      if (!isModelPath(model)) throw new Error(`"${model}" is not a glTF model.`)
      const assets = editorModelAssets()
      await assets.whenSettled([model])
      const template = assets.get(model).data
      if (!template) throw new Error(assets.get(model).error ?? `Model "${model}" did not load.`)
      for (const lib of template.motion?.libraries ?? []) {
        const facts = lib.facts()
        searched.push({ source: lib.path, clips: facts.length })
        for (const f of facts) if (template.motion!.sourceOf(f.name) === lib) items.push({ facts: f, source: lib.path, clip: f.name, attached: true })
      }
      if (!template.skinned) notes.push(`"${model}" has no skeleton: skeletal clips will not move it.`)
    }
    const packs = window.bridge ? await bridge.invoke('motion:listPacks') : []
    // Pack clips the model already has (copied into assets/motion/<pack>.glb) are listed once, as attached.
    const attached = new Set(items.map((i) => `${i.source.replace(/^.*\//, '').replace(/\.(glb|gltf)$/i, '')}#${i.facts.name}`))
    for (const pack of packs) {
      searched.push({ source: `pack ${pack.manifest.name}${pack.manifest.author ? ` by ${pack.manifest.author}` : ''} (${pack.manifest.license || 'license not stated'}${pack.bundled ? ', comes with Foliage' : ''})`, clips: pack.clips })
      for (const c of pack.index?.clips ?? []) if (!attached.has(`${pack.manifest.id}#${c.name}`)) items.push({ facts: c, source: `pack:${pack.manifest.id}/${c.file}`, clip: packClipRef(pack.manifest.id, c.file, c.name), attached: false })
    }
    if (!packs.length) notes.push('No animation packs are installed (the user installs one in Assets: right-click the model › Add animations… › Animation packs).')
    const cat = category && (MOTION_CATEGORIES as readonly string[]).includes(category) ? (category as MotionCategory) : null
    const hits = searchMotion(preferInPlace(items, wantsRootMotion(query)), query, { limit: Math.min(50, Math.max(1, limit ?? 12)), category: cat })
    const results: MotionSearchResult[] = hits.map((h) => ({
      name: h.item.facts.name,
      clip: h.item.clip,
      source: h.item.source,
      attached: h.item.attached,
      summary: h.item.facts.summary,
      score: h.score,
      why: h.why,
    }))
    return { results, searched, note: notes.length ? notes.join(' ') : null }
  },

  async 'motion.use'({ model, clip, entities }) {
    if (!isModelPath(model)) throw new Error(`"${model}" is not a glTF model.`)
    const assets = editorModelAssets()
    await assets.whenSettled([model])
    let name = clip
    let library: string | null = null
    let copied = false
    if (parsePackClipRef(clip)) {
      const result = await bridge.invoke('motion:useClip', { ref: clip, model })
      if (!result.ok) throw new Error(result.error)
      name = result.value.clip
      library = result.value.library
      copied = result.value.added
      // The model reloads with the library listed in its sidecar.
      const deadline = Date.now() + 10000
      for (;;) {
        await assets.whenSettled([model])
        const data = assets.get(model).data
        if (data?.hasClip(name) && data.motion?.sourceOf(name)?.path === library) break
        if (Date.now() > deadline) throw new Error(`"${name}" was copied to ${library}, but "${model}" did not pick it up (is ${sidecarPathFor(model)} valid?).`)
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }
    const template = assets.get(model).data
    if (!template) throw new Error(assets.get(model).error ?? `Model "${model}" did not load.`)
    if (!template.hasClip(name)) throw new Error(`"${model}" has no animation "${name}". Use search_motion to find clips (pack clips are referenced as pack:<id>/<file>#<clip>).`)
    library ??= template.motion?.sourceOf(name)?.path ?? null
    const set: string[] = []
    if (entities?.length) {
      const store = sceneStore.getState()
      const doc = store.doc
      if (!doc) throw new Error('No scene is open.')
      for (const id of entities) {
        const e = findEntity(doc, id)
        if (!e) throw new Error(`No entity "${id}".`)
        if (e.components.model?.file !== model) throw new Error(`Entity "${e.name}" does not show "${model}".`)
      }
      store.commit(`Agent: animation ${name}`, (d) => ({
        ...d,
        entities: d.entities.map((x) => (entities.includes(x.id) && x.components.model ? { ...x, components: { ...x.components, model: { ...x.components.model, animation: name } } } : x)),
      }))
      set.push(...entities)
    }
    const lib = library ? template.motion?.libraries.find((l) => l.path === library) : undefined
    const report = lib ? template.motion?.report(lib) : null
    return { model, clip: name, library, copied, entities: set, summary: report?.summary ?? null, warnings: report?.warnings ?? [] }
  },
}

export const modelSchemas = {
  'model.describe': z.strictObject({ path: z.string().min(1).max(500) }),
  'motion.search': z.strictObject({ query: z.string().max(500), model: z.string().min(1).max(500).optional(), category: z.string().max(40).optional(), limit: z.number().int().min(1).max(50).optional() }),
  'motion.use': z.strictObject({ model: z.string().min(1).max(500), clip: z.string().min(1).max(700), entities: z.array(z.string().min(1)).max(200).optional() }),
}
