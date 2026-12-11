/**
 * Engine RPC for UI documents (Claude's `ui_screen`): start a document from
 * a template or as one of the built-in screens ("make it my own": GameRules'
 * or Hud's file param then names it), change it field by field keeping what
 * the user set by hand, and answer with its outline and, on request, a
 * picture with sample values and lint lines.
 */
import { uiRpcSchemas, type UiRpcMethods } from '@shared/ui-doc/rpc'
import { applySets, describeRefused, DOC_KEY, type NodeSet } from '@shared/ui-doc/edit'
import { actionList, emptyUiDoc, isUiDocPath, parseUiDoc, serializeUiDoc, walkNodes, type UiDoc } from '@shared/ui-doc/format'
import { OWN_FILES, OWN_SCREENS, ownScreen, type OwnScreen } from '@shared/ui-doc/own'
import { UI_TEMPLATE_LABELS, uiTemplate, type UiTemplate } from '@shared/ui-doc/templates'
import { updateEntity } from '@shared/scene-ops'
import type { Entity } from '@shared/scene'
import { styleFromParams } from '@runtime/gameplay/ui-style'
import { previewLook } from '@runtime/gameplay/ui-preview'
import { bridge } from '@/lib/bridge'
import { readProjectText } from '@/lib/project-files'
import { holders, previewInputs } from '@/screens-preview/model'
import { findBehavior, playStore } from '@/store/play'
import { useProjectStore } from '@/store/project'
import { sceneStore } from '@/store/scene'
import { currentAiOrigin } from '@/store/ai-edits'
import { uiDocPicture } from './picture'
import { endUiGesture, flushUiDocs, uiGesturePath, unsavedUiDocs } from './store'

export const uiSchemas = uiRpcSchemas

type Params = UiRpcMethods['ui.screen']['params']
type Result = UiRpcMethods['ui.screen']['result']

/** What the scene's GameRules, Hud and ScreenStyle say (their settings as the behaviors read them). */
function sceneInputs() {
  const infos = playStore.getState().behaviors
  const projectName = useProjectStore.getState().project?.name ?? ''
  return previewInputs(sceneStore.getState().doc, { rules: findBehavior(infos, 'GameRules') ?? null, hud: findBehavior(infos, 'Hud') ?? null }, projectName)
}

/** "shop" / "ui/shop" → "ui/shop.ui.json". */
export function uiDocFile(file: string): string {
  let p = file.trim().replaceAll('\\', '/').replace(/^\.\//, '')
  if (!isUiDocPath(p)) p = `${p.replace(/\.json$/i, '')}.ui.json`
  if (!p.includes('/')) p = `ui/${p}`
  if (p.startsWith('/') || p.split('/').includes('..')) throw new Error(`"${file}" is not a path in the project (a UI document: ui/<name>.ui.json).`)
  return p
}

const nameOf = (path: string) => {
  const base = (path.split('/').pop() ?? '').replace(/\.ui\.json$/i, '').replace(/[-_]+/g, ' ').trim()
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : 'Screen'
}

/** Sets GameRules' (or Hud's) file param to the document, on the scene's object that has it. */
function showAsScreen(kind: OwnScreen, path: string): string {
  const own = OWN_FILES[kind]
  const doc = sceneStore.getState().doc
  const h = holders(doc)
  const holder = own.behavior === 'GameRules' ? h.rules : h.hud
  if (!doc || !holder) return `The scene has no ${own.behavior === 'GameRules' ? 'Game rules' : 'HUD'}, so nothing uses it yet: add one, then set its ${own.param} to "${path}".`
  const behaviors = (holder.components.behaviors ?? {}) as Record<string, Record<string, unknown>>
  sceneStore.getState().commit(`Use my own ${own.label.toLowerCase()}`, (d) => updateEntity(d, holder.id, { components: { behaviors: { ...behaviors, [own.behavior]: { ...behaviors[own.behavior], [own.param]: path } } } as Entity['components'] }))
  return `${own.behavior} on "${holder.name}" now shows it (${own.param}).`
}

/** The document as a short outline: each node's id, type, text and what it does. */
export function outline(path: string, doc: UiDoc): string {
  const lines = [`${path} "${doc.name}" (${doc.layer}${doc.pauses ? ', pauses' : ''}${doc.look !== 'game' ? `, ${doc.look} look` : ''}${doc.hand?.[DOC_KEY]?.length ? `; set by hand: ${doc.hand[DOC_KEY].join(', ')}` : ''}):`]
  walkNodes(doc.nodes, (n, _parent, depth) => {
    if (lines.length > 60) return
    const does = actionList(n.action)
      .map((a) => `${a.do}${'screen' in a && a.screen ? ` ${a.screen}` : 'name' in a ? ` ${a.name}` : 'path' in a ? ` ${a.path}` : ''}`)
      .join(', ')
    const hand = doc.hand?.[n.id]?.length ? ` [set by hand: ${doc.hand[n.id]!.join(', ')}]` : ''
    const place = n.place && depth === 0 ? ` at ${n.place.at ?? 'center'}${n.place.x || n.place.y ? ` ${n.place.x ?? 0},${n.place.y ?? 0}` : ''}${n.place.size && n.place.size !== 1 ? ` ×${n.place.size}` : ''}` : ''
    lines.push(`${'  '.repeat(depth + 1)}- ${n.id} (${n.type}${n.role ? ` ${n.role}` : ''})${place}${n.text !== undefined ? ` "${n.text.length > 60 ? `${n.text.slice(0, 57)}…` : n.text}"` : ''}${n.value !== undefined ? ` value ${n.value}` : ''}${does ? ` → ${does}` : ''}${n.visible ? ` · shows when ${n.visible}` : ''}${hand}`)
  })
  return lines.join('\n')
}

async function uiScreen(p: Params): Promise<Result> {
  const path = uiDocFile(p.file)
  // What the user changed by hand is on disk first (a drag going on there ends as it is).
  if (uiGesturePath() === path) endUiGesture()
  await flushUiDocs()
  const unsaved = unsavedUiDocs().find((f) => f.path === path)
  if (unsaved) throw new Error(`Could not save ${path} (${unsaved.error}). The screen was left unchanged.`)
  const text = await readProjectText(path)
  const lines: string[] = []
  let doc: UiDoc | null = null
  if (text !== null) {
    const parsed = parseUiDoc(text)
    if (parsed.ok) doc = parsed.doc
    else if (!p.from) throw new Error(`${path} can't be read: ${parsed.error}. Fix the file, or give from with force: true to start it over.`)
  }
  let changed = false
  let usedBy: OwnScreen | null = null
  if (p.from) {
    if (text !== null && !p.force) throw new Error(`${path} already exists (nothing was changed): force: true replaces it, and what the user set by hand in it goes too; or leave from out to change it with set.`)
    if ((OWN_SCREENS as readonly string[]).includes(p.from)) {
      usedBy = p.from as OwnScreen
      const inputs = sceneInputs()
      doc = ownScreen(usedBy, { rules: inputs.rules, hud: inputs.hud, style: inputs.style, projectName: inputs.projectName })
      lines.push(`Made ${path} equal to the built-in ${OWN_FILES[usedBy].label.toLowerCase()} (its texts, buttons and actions, colors and place).`)
    } else {
      doc = uiTemplate(p.from as UiTemplate, nameOf(path))
      lines.push(`Made ${path} from the ${UI_TEMPLATE_LABELS[p.from as UiTemplate]} template.`)
    }
    changed = true
  }
  if (!doc) {
    if (!p.set?.length) throw new Error(`There is no ${path}. Give from (a template: menu, shop, hud-panel, settings, dialog; or a built-in screen to make your own: title, pause, win, lose, hud), or set to build it node by node.`)
    doc = emptyUiDoc(nameOf(path))
    changed = true
  }
  if (p.set?.length) {
    const r = applySets(doc, p.set as NodeSet[], { force: p.force })
    if (r.errors.length) throw new Error(`Nothing was changed: ${r.errors.join('; ')}. Fields: engine_reference("ui").`)
    if (r.refused.length) lines.push(`Not changed, the user set these by hand: ${describeRefused(r.refused)}${r.changed.length ? '; the rest changed as asked' : ''}. Leave them (force: true only when the user asked to change exactly these).`)
    if (r.changed.length) {
      doc = r.doc
      changed = true
      lines.push(`Changed: ${r.changed.slice(0, 30).join(', ')}${r.changed.length > 30 ? '…' : ''}.`)
    }
  }
  if (changed) {
    const wrote = await bridge.invoke('project:writeFile', path, serializeUiDoc(doc), currentAiOrigin())
    if (!wrote.ok) throw new Error(`${path} could not be written: ${wrote.error}`)
    if (usedBy) lines.push(showAsScreen(usedBy, path))
  }
  lines.push(outline(path, doc))
  if (!p.view) return { summary: lines.join('\n') }
  const inputs = sceneInputs()
  const look = doc.layer === 'hud' ? previewLook(inputs, 'hud') : previewLook(inputs)
  const picture = await uiDocPicture(doc, { look, style: styleFromParams(inputs.style ?? {}), projectName: inputs.projectName })
  lines.push(picture.lint.length ? `Check (sample values; also at 640×360 and 420×760):\n${picture.lint.map((l) => `- ${l}`).join('\n')}` : 'Check: nothing overflows or leaves the view (960×540, 640×360, 420×760), and the text reads well.')
  return { summary: lines.join('\n'), image: { base64: picture.base64, mimeType: 'image/png' } }
}

export const uiHandlers = {
  'ui.screen': (p: Params) => uiScreen(p),
}
