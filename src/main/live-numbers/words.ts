/**
 * The words of a game code file that people read on the screen or hear said:
 * speech, hints, names, menu lines, wherever they are written: an argument
 * (`say(cat, 'i brought a hat')`), a list, a record, a return, a template
 * (`Steer with ${keys.move}.`), the text between the tags of some HTML.
 *
 * Whether a string is words is told by what it says (words with spaces,
 * sentence marks) and by where it goes (never a class name, a path, an error
 * for the console, a thing looked up by name). Nothing here limits what code
 * may do: what is not recognized is simply not offered.
 *
 * Anchors: `<path>@w<n>`, where n counts every string under that path, words
 * or not, so changing one never moves another; `_<n>` is the piece of text
 * inside an HTML string.
 */
import { MAX_WORDS_PER_FILE, humanizeName } from '@shared/live-numbers/format'
import { decodeHtml, unescapeText, wordsPattern, type WordHole } from '@shared/live-numbers/words'
import { SKIP_KEYS, TRANSPARENT, anchorPath, bindingFor, calleeName, chainName, contextName, isNode, keyName, mayCut, memberChain, placeName, unwrap, type Frame, type LiveBinding, type N } from './ast'

/** Code put in place of a piece of the file (each on one line, never moving the others). */
export interface CodeEdit {
  start: number
  end: number
  text: string
}

export interface FoundWords {
  anchor: string
  value: string
  raw: string
  span: [number, number]
  node: N
  label: string
  section: string
  /** The function it is in. */
  place: string | null
  /** In a place where only less visible text goes (listed later). */
  minor: boolean
  holes?: WordHole[]
  html?: true
  quote?: string
  binding?: LiveBinding
  /** How a Play build reads it live: the edits for slot `slot` (absent: a plain string, read whole). */
  live?: (slot: number) => CodeEdit[]
  /** It can't be read live (it runs over several lines): a change shows with the next start. */
  still?: true
}

export interface WordsContext {
  text: string
  /** Offsets of strings the values scan already lists (`title: 'Level 1'`). */
  taken: ReadonlySet<number>
  sectionOf(stack: readonly Frame[]): string
  reassigned: Set<string>
  /** Where the strings the values scan lists would be as words (by offset), for `keep`. */
  anchors?: Map<number, string>
  /** Anchors that stay words whatever they say now (the person wrote "Go" there). */
  keep?: ReadonlySet<string>
}

/** Name of the helper that fills the holes of words (transform.ts). */
export const FILL_HELPER = '__flt'

const SKIP_WORD_TYPES = new Set([
  'ImportDeclaration', 'ExportAllDeclaration', 'TSTypeAliasDeclaration', 'TSInterfaceDeclaration', 'TSEnumDeclaration',
  'TSModuleDeclaration', 'TSDeclareFunction', 'TSDeclareMethod', 'TSTypeAnnotation', 'TSImportEqualsDeclaration', 'TSExportAssignment',
  'TSAbstractMethodDefinition', 'TSIndexSignature', 'Directive', 'RegExpLiteral', 'TaggedTemplateExpression', 'ThrowStatement', 'ImportExpression',
  'JSXAttribute',
])

/** Calls that show or say what they are given. */
const SAYS = new Set(['say', 'speak', 'tell', 'ask', 'shout', 'whisper', 'message', 'showmessage', 'toast', 'notify', 'announce', 'banner', 'settext', 'showtext', 'popup', 'prompt', 'showprompt', 'hint', 'tip', 'caption', 'subtitle', 'filltext', 'stroketext', 'measuretext', 'createtextnode', 'textsprite', 'maketext', 'drawtext', 'label', 'dialog', 'dialogue', 'line'])
/** A word in a callee's name that means its strings are keys, not words. */
const NOT_SAID = new Set(['sound', 'sounds', 'music', 'song', 'audio', 'load', 'url', 'fetch', 'find', 'get', 'query', 'has', 'is', 'emit', 'off', 'once', 'tag', 'import', 'require', 'event', 'log', 'warn', 'error', 'info', 'debug', 'trace', 'assert', 'fail', 'reject', 'class', 'classes', 'attr', 'attribute', 'property', 'style', 'css', 'shader', 'uniform', 'material', 'clip', 'includes', 'split', 'join', 'replace', 'match', 'test', 'starts', 'ends', 'index', 'element', 'selector', 'listener', 'dispatch', 'spawn', 'texture', 'model', 'path', 'file', 'key', 'pressed', 'action', 'storage', 'item', 'define', 'symbol', 'context', 'parse', 'regexp', 'profile', 'mark', 'behavior', 'behaviour', 'layer', 'font'])
/** Things whose calls take keys (`sound.play('door creak')`). */
const KEYED = /^(?:sounds?|sfx|music|audio|anim|animator|animations?|mixer|classList|storage|localStorage|sessionStorage|events?|bus|loader|assets)$/i
/** Names whose strings are ids, paths or styling. */
const NOT_WORDS = new Set(['id', 'ids', 'key', 'keys', 'class', 'classname', 'type', 'kind', 'tag', 'tags', 'role', 'style', 'styles', 'css', 'csstext', 'font', 'family', 'fontfamily', 'fontface', 'ease', 'easing', 'transition', 'animation', 'transform', 'filter', 'display', 'path', 'paths', 'file', 'files', 'src', 'href', 'url', 'urls', 'sound', 'sounds', 'music', 'song', 'model', 'texture', 'image', 'sprite', 'effect', 'layer', 'group', 'shader', 'vertexshader', 'fragmentshader', 'glsl', 'vert', 'frag', 'vertex', 'fragment', 'selector', 'background', 'color', 'colour', 'border', 'shadow', 'boxshadow', 'textshadow', 'gridtemplate', 'gridtemplatecolumns', 'cursor', 'mode', 'action', 'control', 'button', 'code', 'format', 'regex', 'pattern', 'defines', 'chunk', 'uniforms'])

const words = (name: string) => name.replace(/[_$-]+/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/\s+/).filter(Boolean)
const notWordsName = (name: string) => {
  const parts = words(name)
  return NOT_WORDS.has(parts.join('')) || NOT_WORDS.has(parts.at(-1) ?? '')
}

/** Sentences and phrases, not ids, styles, paths or shader code ("Seven things", "Great!"; not "door-open", "700 20px Inter"). */
export function readsLikeWords(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > 2000 || !/\p{L}{2}/u.test(t)) return false
  if (!plainWords(t)) return false
  const found = t.split(/\s+/).filter((w) => /\p{L}/u.test(w))
  if (found.length >= 2) return true
  return /[!?…]$/.test(t) || /^\p{L}[\p{L}'’]+[.,:]$/u.test(t)
}

/** Nothing in it that only code has. */
function plainWords(t: string): boolean {
  if (/[{}<>\\|=]|::|=>|\/\/|\w\(|\);|\b(?:vec[234]|uniform|varying|gl_\w+)\b/.test(t)) return false
  if (/^[a-z-]+:\S/.test(t)) return false
  // Styling: "12px solid", "0 .12em 0 #2b2342", "color:red;top:0", "ease-in 0.2s".
  if (/(?:^|[\s,])-?[\d.]+(?:px|r?em|vh|vw|vmin|vmax|deg|fr|m?s)\b/.test(t) && !/[!?]|\p{L}{3,}\s+\p{L}{3,}\s+\p{L}{3,}/u.test(t)) return false
  if (/[\w-]+\s*:\s*[^\s;]+;/.test(t) || /#[0-9a-f]{3,8}\b/i.test(t)) return false
  if (/^[\w$.-]+\.(?:png|jpe?g|webp|svg|json|glb|gltf|ogg|mp3|wav|ts|js|ttf|woff2?)$/i.test(t) || /^[\w-]*(?:\/[\w.-]+)+$/.test(t)) return false
  const letters = t.match(/[\p{L}\s]/gu)?.length ?? 0
  return letters / t.length > 0.55
}

/** A word with its count ("Bells   0 / 3", "Wave 2"), or in front of one that code adds (`'Stamps ' + n`). */
const counted = (value: string, stack: readonly Frame[]) => /^\p{Lu}\p{L}{2,}\s+\d[\d\s/.,:%-]*$/u.test(value) || (/^\p{Lu}\p{L}{2,}:?\s+$/u.test(value) && stack.at(-1)?.node.type === 'BinaryExpression')

/** One word that could be read on the screen, when what is next to it is ("Continue", "Lantern", "ow"). */
const oneWord = (t: string, lowerToo: boolean) => t.length <= 40 && plainWords(t) && (lowerToo ? /^\p{L}[\p{L}'’\-.,!?…]*$/u : /^\p{Lu}[\p{L}'’\-.,!?…]*$/u).test(t)

type Place =
  /** `sure`: only words go there; `group`: strings that belong together (the same call, list or field). */
  | { ok: true; sure: boolean; group: string | null; lower: boolean; label: string | null }
  | { ok: false }

const NO: Place = { ok: false }

/** Where a string goes: whether words can go there, and what it is next to. */
function placeOf(stack: readonly Frame[]): Place {
  let list: string | null = null
  for (let i = stack.length - 1; i >= 0; i--) {
    const { node, key, index } = stack[i]!
    if (TRANSPARENT.has(node.type) || node.type === 'TemplateLiteral' || node.type === 'LogicalExpression') continue
    if (node.type === 'ConditionalExpression') {
      if (key === 'test') return NO
      continue
    }
    if (node.type === 'BinaryExpression') {
      if (node.operator !== '+') return NO
      continue
    }
    if (node.type === 'ArrayExpression') {
      list ??= `list:${node.start}`
      continue
    }
    switch (node.type) {
      case 'CallExpression':
      case 'NewExpression':
      case 'OptionalCallExpression': {
        if (key !== 'arguments') return NO
        const name = calleeName(node)
        if (!name) return { ok: true, sure: false, group: list, lower: true, label: null }
        const chain = memberChain(node.callee as N) ?? [name]
        if (chain[0] === 'console' || /Error$/.test(name)) return NO
        const parts = words(name)
        const sure = SAYS.has(parts.join('')) || SAYS.has(parts[0]!)
        if (!sure && (parts.some((p) => NOT_SAID.has(p)) || KEYED.test(chain.at(-2) ?? ''))) return NO
        if ((name === 'on' || name === 'set' || name === 'to') && index === 0) return NO
        return { ok: true, sure, group: list ?? `call:${name}:${index}`, lower: true, label: name }
      }
      case 'ObjectProperty':
      case 'ClassProperty':
      case 'ClassPrivateProperty':
      case 'ClassAccessorProperty': {
        if (key !== 'value') return NO
        const name = keyName(node)
        if (name && notWordsName(name)) return NO
        return { ok: true, sure: false, group: list ?? (name ? `field:${name}` : null), lower: !!list, label: name }
      }
      case 'AssignmentExpression': {
        if (key !== 'right') return NO
        const chain = memberChain(node.left as N) ?? memberChain((unwrap(node.left as N).object as N | undefined) ?? (node.left as N)) ?? []
        const last = chain.at(-1) ?? ''
        const shown = last === 'textContent' || last === 'innerText' || last === 'innerHTML'
        if (!shown && (notWordsName(last) || chain.includes('style') || chain.includes('dataset') || chain.includes('font'))) return NO
        return { ok: true, sure: shown, group: list, lower: true, label: shown ? chainName(chain.slice(0, -1)) || null : last || null }
      }
      case 'VariableDeclarator': {
        const id = node.id as N | undefined
        const name = id?.type === 'Identifier' ? String(id.name) : null
        if (key !== 'init' || (name && notWordsName(name))) return NO
        return { ok: true, sure: false, group: list, lower: !!list, label: name }
      }
      case 'AssignmentPattern':
        return key === 'right' ? { ok: true, sure: false, group: list, lower: false, label: null } : NO
      case 'ReturnStatement':
      case 'ArrowFunctionExpression':
        return key === 'argument' || key === 'body' ? { ok: true, sure: false, group: list, lower: false, label: null } : NO
      case 'SequenceExpression':
      case 'SpreadElement':
        continue
      default:
        return NO
    }
  }
  return NO
}

/** Inside a call that only a developer sees (console.warn, new Error) or a thrown error. */
function forDevelopers(stack: readonly Frame[]): boolean {
  for (let i = stack.length - 1; i >= 0; i--) {
    const { node, key } = stack[i]!
    if (/Function|ObjectMethod|ClassMethod/.test(node.type)) return false
    if ((node.type === 'CallExpression' || node.type === 'NewExpression') && key === 'arguments') {
      const chain = memberChain(node.callee as N) ?? []
      if (chain[0] === 'console' || /Error$/.test(chain.at(-1) ?? '') || /^(?:warn|assert|reject|fail|log|debug)$/.test(chain.at(-1) ?? '')) return true
    }
  }
  return false
}

/** Short names for the values in a template: `keys.move` is "move", `left()` is "left", `n + 1` is "n". */
function namesOf(codes: readonly { code: string; node: N }[]): WordHole[] {
  const used = new Map<string, string>()
  return codes.map(({ code, node }) => {
    const base = nameOf(node)
    let name = base
    for (let n = 2; used.has(name) && used.get(name) !== code; n++) name = `${base} ${n}`
    used.set(name, code)
    return { name, code }
  })
}

function nameOf(node: N): string {
  const n = unwrap(node)
  const chain = memberChain(n)
  if (chain) return humanizeName(chain.filter((p) => !/^\d+$/.test(p)).at(-1) ?? 'value').toLowerCase()
  for (const key of ['callee', 'left', 'argument', 'object', 'test', 'expression']) {
    const child = n[key]
    if (!isNode(child)) continue
    // `left.toFixed(1)`: what it is, not how it is written.
    const at = unwrap(child)
    if (key === 'callee' && at.type === 'MemberExpression' && isNode(at.object) && /^(?:toFixed|toString|toUpperCase|toLowerCase|padStart|padEnd|trim|join|round|floor|ceil|slice)$/.test(String((at.property as N).name))) {
      const object = unwrap(at.object as N)
      if (object.type === 'Identifier' && object.name === 'Math') return isNode((n.arguments as N[])[0]) ? nameOf((n.arguments as N[])[0]!) : 'value'
      return nameOf(object)
    }
    return nameOf(child)
  }
  return 'value'
}

const HOLE_CHAR = 0xe000
const HAS_TAG = /<\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>/i
const newline = /[\r\n]/

interface Loose {
  group: string
  found: FoundWords
}

export function findWords(program: N, ctx: WordsContext): FoundWords[] {
  const { text } = ctx
  const out: FoundWords[] = []
  const loose: Loose[] = []
  const groups = new Set<string>()
  const counts = new Map<string, number>()
  const seen = new Map<string, number>()

  /** One string or template: its words, when it has some. */
  const look = (node: N, stack: Frame[]): void => {
    const path = anchorPath(stack)
    const base = `${path.join('.') || 'top'}@w`
    const order = counts.get(base) ?? 0
    counts.set(base, order + 1)
    const anchor = `${base}${order}`
    if (ctx.taken.has(node.start)) {
      ctx.anchors?.set(node.start, anchor)
      return
    }
    const place = placeOf(stack)
    const kept = ctx.keep?.has(anchor) === true
    if (!kept && (!place.ok || forDevelopers(stack))) return

    const quote = text[node.start]!
    const from = node.start + 1
    const to = node.end - 1
    const holeNodes = node.type === 'TemplateLiteral' ? (node.expressions as N[]) : []
    // The text with each `${…}` as one mark, and where each character is in the file.
    let flat = ''
    const offsets: number[] = []
    const ends: number[] = []
    const holeSpans: [number, number][] = []
    if (node.type === 'TemplateLiteral') {
      const quasis = node.quasis as N[]
      quasis.forEach((q, i) => {
        for (let at = q.start; at < q.end; at++) {
          flat += text[at]
          offsets.push(at)
          ends.push(at + 1)
        }
        if (i < holeNodes.length) {
          const next = quasis[i + 1]!
          holeSpans.push([q.end, next.start])
          flat += String.fromCharCode(HOLE_CHAR + i)
          offsets.push(q.end)
          ends.push(next.start)
        }
      })
    } else {
      flat = text.slice(from, to)
      for (let at = from; at < to; at++) {
        offsets.push(at)
        ends.push(at + 1)
      }
    }
    if (holeNodes.length > 200 || (flat.match(/[\ue000-\uefff]/g)?.length ?? 0) !== holeNodes.length) return
    const label = labelOf(stack, node, place.ok ? place.label : null)
    const section = ctx.sectionOf(stack)
    const within = placeName(stack)

    /** Words from `a` to `b` of the flat text as people see them; null when an escape is in the way. */
    const read = (a: number, b: number, html: boolean): { value: string; plain: string; holes: WordHole[]; indexes: number[] } | null => {
      const indexes: number[] = []
      for (let i = a; i < b; i++) if (flat.charCodeAt(i) >= HOLE_CHAR && flat.charCodeAt(i) < HOLE_CHAR + holeNodes.length) indexes.push(flat.charCodeAt(i) - HOLE_CHAR)
      const holes = namesOf(indexes.map((i) => ({ node: holeNodes[i]!, code: text.slice(holeSpans[i]![0] + 2, holeSpans[i]![1] - 1) })))
      let value = ''
      let plain = ''
      let piece = ''
      let nth = 0
      const flush = (): boolean => {
        const said = unescapeText(piece)
        if (said === null) return false
        const shown = html ? decodeHtml(said) : said
        value += shown
        plain += shown
        piece = ''
        return true
      }
      for (let i = a; i < b; i++) {
        const c = flat.charCodeAt(i)
        if (c >= HOLE_CHAR && c < HOLE_CHAR + holeNodes.length) {
          if (!flush()) return null
          value += `{${holes[nth++]!.name}}`
          plain += ' '
        } else piece += flat[i]
      }
      return flush() ? { value, plain, holes, indexes } : null
    }

    if (HAS_TAG.test(flat)) {
      const pieces = textPieces(flat)
      pieces.forEach(({ a, b }, n) => {
        const own = `${anchor}_${n}`
        const said = read(a, b, true)
        if (!said || (!ctx.keep?.has(own) && !(/\p{L}{2}/u.test(said.plain) && plainWords(said.plain.trim())))) return
        const span: [number, number] = [offsets[a]!, ends[b - 1]!]
        const live = quote !== '`' && !mayCut(stack) ? null : liveEdits(text, { quote, node, span, indexes: said.indexes, holeSpans, pattern: wordsPattern({ holes: said.holes, html: true }, said.value), inside: true })
        out.push({
          anchor: own, value: said.value, raw: text.slice(...span), span, node, label, section, place: within, minor: false, html: true, quote,
          ...(said.holes.length ? { holes: said.holes } : {}),
          ...(live ? { live } : { still: true as const }),
        })
      })
      return
    }

    const said = read(0, flat.length, false)
    if (!said) return
    const span: [number, number] = [node.start, node.end]
    const template = node.type === 'TemplateLiteral'
    const live = template && said.holes.length ? liveEdits(text, { quote, node, span, indexes: said.indexes, holeSpans, pattern: wordsPattern({ holes: said.holes }, said.value), inside: false }) : undefined
    const still = newline.test(text.slice(node.start, node.end)) && !live
    const binding = template ? undefined : bindingFor(stack, node, ctx.reassigned)
    const found: FoundWords = {
      anchor, value: said.value, raw: text.slice(node.start, node.end), span, node, label, section, place: within, minor: /^(?:name|sprite|mesh|group)$/i.test(label),
      ...(said.holes.length ? { holes: said.holes } : {}),
      ...(binding ? { binding } : {}),
      ...(live ? { live } : {}),
      ...(still ? { still: true as const } : {}),
    }
    if (kept || (place.ok && !template && counted(said.value, stack)) || (readsLikeWords(said.plain) && plainWords(said.value.replace(/[{}]/g, '').trim())) || (place.ok && place.sure && !/^\p{Ll}[\p{L}\d]*$/u.test(said.plain.trim()) && /\p{L}/u.test(said.plain) && plainWords(said.value.replace(/[{}]/g, '').trim()))) {
      out.push(found)
      if (place.ok && place.group && !kept) groups.add(place.group)
      return
    }
    if (!template && place.ok && place.group && oneWord(said.value.trim(), place.lower)) loose.push({ group: place.group, found })
  }

  const visit = (node: N, stack: Frame[]): void => {
    if (SKIP_WORD_TYPES.has(node.type) || /^TS.*(?:Type|Keyword)$/.test(node.type) || node.type === 'TSTypeReference' || node.type === 'TSTypeLiteral') return
    if (node.type === 'ExportNamedDeclaration' && node.source) return
    if (node.type === 'StringLiteral') {
      seen.set(String(node.value), (seen.get(String(node.value)) ?? 0) + 1)
      return look(node, stack)
    }
    if (node.type === 'TemplateLiteral') look(node, stack)
    const behavior = node.type === 'CallExpression' && calleeName(node) === 'defineBehavior'
    for (const key of Object.keys(node)) {
      if (SKIP_KEYS.has(key) || key === 'quasis') continue
      const value = node[key]
      if ((node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') && key === 'property' && !node.computed) continue
      if (/^(?:Object|Class)/.test(node.type) && key === 'key') continue
      if (node.type === 'SwitchCase' && key === 'test') continue
      const each = (child: N, index: number) => {
        const next = [...stack, { node, key, index }]
        // A behavior's own settings and texts are its card; only its code counts here.
        const def = behavior && key === 'arguments' && index === 0 ? unwrap(child) : null
        if (def?.type === 'ObjectExpression') {
          ;(def.properties as N[]).forEach((prop, i) => {
            const fn = prop.type === 'ObjectMethod' || (prop.type === 'ObjectProperty' && isNode(prop.value) && /Function/.test(unwrap(prop.value as N).type))
            if (fn) visit(prop, [...next, { node: def, key: 'properties', index: i }])
          })
        } else visit(child, next)
      }
      if (Array.isArray(value)) value.forEach((child, index) => isNode(child) && each(child, index))
      else if (isNode(value)) each(value, -1)
    }
  }
  visit(program, [])

  // One word next to words ("Continue" beside "New game"), unless the same word is used elsewhere in the file (a name to look up).
  for (const { group, found } of loose) if (groups.has(group) && seen.get(found.value) === 1) out.push(found)
  return out.sort((a, b) => a.span[0] - b.span[0]).slice(0, MAX_WORDS_PER_FILE)
}

/** Runs of text between HTML tags (outside style and script), as ranges with something in them. */
function textPieces(flat: string): { a: number; b: number }[] {
  const out: { a: number; b: number }[] = []
  const masked = flat.replace(/<(style|script)\b[\s\S]*?(?:<\/\1>|$)/gi, (m) => `<${' '.repeat(Math.max(0, m.length - 2))}>`)
  // It may start or end in the middle of a tag (code that adds it up).
  const close = masked.indexOf('>')
  const open = masked.indexOf('<')
  let at = close >= 0 && (open < 0 || close < open) ? close + 1 : 0
  const add = (from: number, to: number) => {
    let a = from
    let b = to
    while (a < b && /\s/.test(flat[a]!)) a++
    while (b > a && /\s/.test(flat[b - 1]!)) b--
    if (b > a) out.push({ a, b })
  }
  for (const m of masked.matchAll(/<[^<>]*(?:>|$)/g)) {
    if (m.index < at) continue
    add(at, m.index)
    at = m.index + m[0].length
  }
  add(at, flat.length)
  return out
}

/**
 * The edits that make words with values in them live: the text becomes one pattern, the code of each
 * hole stays where it is (with its own live values). Null when a piece of it runs over a line break.
 */
function liveEdits(text: string, w: { quote: string; node: N; span: [number, number]; indexes: number[]; holeSpans: [number, number][]; pattern: string; inside: boolean }): FoundWords['live'] | null {
  const pattern = JSON.stringify(w.pattern).replace(/\u2028|\u2029/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`)
  const pieces: [number, number][] = []
  let at = w.span[0]
  for (const i of w.indexes) {
    pieces.push([at, w.holeSpans[i]![0] + 2])
    at = w.holeSpans[i]![1] - 1
  }
  pieces.push([at, w.span[1]])
  if (pieces.some(([a, b]) => newline.test(text.slice(a, b)))) return null
  const [open, close] = !w.inside ? ['', ''] : w.quote === '`' ? ['${', '}'] : [`${w.quote}+`, `+${w.quote}`]
  if (!w.indexes.length) return (slot) => [{ start: pieces[0]![0], end: pieces[0]![1], text: `${open}__flv(${slot}, ${pattern})${close}` }]
  return (slot) => pieces.map(([start, end], i) => ({
    start,
    end,
    text: i === 0 ? `${open}${FILL_HELPER}(${slot}, ${pattern}, [(` : i === pieces.length - 1 ? `)])${close}` : '), (',
  }))
}

/** What it is, in a word or two, from the names around it ("Lines", "Tip"). */
function labelOf(stack: readonly Frame[], node: N, near: string | null): string {
  const name = near ?? contextName([...stack], node)?.name ?? null
  return name ? humanizeName(name) : 'Words'
}
