/**
 * Finds the live numbers of a game code file (shared/live-numbers/format.ts):
 * the values people would want to tune, each with a plain name, a stable
 * anchor and how the running game reads it.
 *
 * A real parser (Babel's, with TypeScript and JSX) reads the file, so values
 * in strings, comments and types are never mistaken for code. What counts:
 *
 * - numbers given a name: `const JUMP_POWER = 7`, `{ speed: 4.5 }`, defaults
 *   (`function f(gap = 2)`), class fields, `light.intensity = 2.5`,
 *   `score += 10`, call arguments with a known meaning (`game.after(1.5, …)`
 *   is "Delay (after)", `clamp(v, 0, 12)`), vectors (`new Vector3(0, 2, 0)`,
 *   `{ x: 1, y: 2 }`, `position.set(…)`);
 * - colors anywhere they are written as such (`'#ff8800'`, `'rgb(…)'`, and
 *   `0xff8800` where a color is meant);
 * - switches in settings places (`const SHOW_TRAIL = true`, `{ loop: false }`);
 * - short visible texts (`title: 'Level 1'`, `.textContent = 'Game over'`);
 * - less obvious numbers (a factor in a formula, a threshold, a returned
 *   value) are kept as `minor`, for "More".
 *
 * Left out: behavior parameters (the `params` of `defineBehavior`, which have
 * cards of their own), array indexes, 0 / 1 / -1 / 2 in arithmetic,
 * comparisons for equality, `case` labels, loop headers, state set while
 * playing (`collected = true`, `let timer = 0`), formatting arguments
 * (`toFixed(2)`), enums, imports and types.
 */
import { createHash } from 'node:crypto'
import { parse, type ParserPlugin } from '@babel/parser'
import {
  SKIP_KEYS,
  TRANSPARENT,
  VECTOR_CLASSES,
  anchorPath,
  placeName,
  bindingFor,
  calleeName,
  chainName,
  contextName,
  isNode,
  keyName,
  memberChain,
  receiverChain,
  unwrap,
  type Frame,
  type LiveBinding,
  type N,
} from './ast'
import { commentNotes, localParams, mathName, valueName } from './names'
import { findWords, type CodeEdit } from './words'
import { findStyleColors, styleLabel } from './styles'
import { easeNameOf } from '@shared/tween/ease'
import {
  MAX_LIVE_PER_FILE,
  humanizeName,
  inferRange,
  niceCeil,
  liveId,
  readColorString,
  type ColorStyle,
  type LiveKind,
  type LiveNumber,
  type LiveScan,
  type LiveValue,
} from '@shared/live-numbers/format'

export interface ScannedNumber extends LiveNumber {
  binding?: LiveBinding
  /** Offsets of the code that is replaced by a read of the live value (the literal, with its minus sign). */
  span: [number, number]
  /** Words that are more than one plain string: how a Play build reads them live. */
  live?: (slot: number) => CodeEdit[]
  /** What it is anchored by when it no longer reads like a title or a message ("Go"). */
  wordsAnchor?: string
  /** Words over several lines: written back, but not live. */
  still?: true
}

export interface ScanResult extends LiveScan {
  numbers: ScannedNumber[]
}

/** Words a person changed this session, by file: they stay words whatever they say now ("Go", "ok"). */
const keptWords = new Map<string, Set<string>>()

export function keepWords(file: string, anchor: string, keep = true): void {
  const set = keptWords.get(file) ?? new Set<string>()
  if (keep) set.add(anchor)
  else set.delete(anchor)
  keptWords.set(file, set)
}

export const isKeptWords = (file: string, anchor: string): boolean => keptWords.get(file)?.has(anchor) === true

/** Files larger than this are not scanned. */
export const MAX_SCAN_BYTES = 400_000

const SKIP_TYPES = new Set([
  'ImportDeclaration', 'ExportAllDeclaration', 'TSTypeAliasDeclaration', 'TSInterfaceDeclaration', 'TSEnumDeclaration',
  'TSModuleDeclaration', 'TSDeclareFunction', 'TSDeclareMethod', 'TSTypeAnnotation', 'TSImportEqualsDeclaration',
  'TSExportAssignment', 'TSAbstractMethodDefinition', 'TSIndexSignature', 'Directive', 'JSXText',
  'JSXClosingElement', 'JSXIdentifier', 'JSXNamespacedName', 'RegExpLiteral', 'TemplateLiteral', 'TaggedTemplateExpression', 'BigIntLiteral',
])

/** Calls whose numbers are about formatting or indexing, not the game. */
const STRUCTURAL_CALLS = new Set([
  'toFixed', 'toPrecision', 'toString', 'padStart', 'padEnd', 'slice', 'substring', 'substr', 'splice', 'at', 'charAt',
  'charCodeAt', 'codePointAt', 'indexOf', 'lastIndexOf', 'includes', 'startsWith', 'endsWith', 'split', 'join', 'repeat',
  'parseInt', 'parseFloat', 'Number', 'String', 'Boolean', 'BigInt', 'isNaN', 'isFinite', 'Array', 'Symbol', 'require',
  'log', 'warn', 'error', 'info', 'debug', 'trace', 'assert', 'getElementById', 'querySelector', 'querySelectorAll',
  'addEventListener', 'removeEventListener', 'getItem', 'setItem', 'removeItem', 'fill', 'from', 'of', 'keys', 'entries',
  'round', 'floor', 'ceil', 'trunc', 'abs', 'sign', 'sqrt', 'cbrt', 'log2', 'log10', 'exp', 'hypot', 'atan2', 'sin', 'cos', 'tan',
  'asin', 'acos', 'atan', 'emit', 'on', 'off', 'once', 'has', 'get', 'delete', 'hasTag', 'tag', 'find', 'filter', 'map',
  'reduce', 'some', 'every', 'forEach', 'sort', 'push', 'pop', 'shift', 'unshift', 'concat', 'flat', 'getEntity', 'spawn',
  'pressed', 'held', 'released', 'down', 'up', 'isDown', 'action', 'axis', 'getAxis', 'playAnimation', 'animation',
  'degToRad', 'radToDeg', 'postMessage', 'dispatchEvent', 'toLowerCase', 'toUpperCase', 'trim', 'replace', 'replaceAll',
  'match', 'test', 'exec', 'localeCompare', 'getComponent', 'requestAnimationFrame', 'cancelAnimationFrame', 'clearTimeout',
  'clearInterval', 'dispose', 'remove', 'removeChild', 'appendChild', 'setAttribute', 'getAttribute', 'define',
])

/** Calls whose numeric arguments have a known meaning, by position ("Delay (after)"). Unit 'ms' for milliseconds. */
const KNOWN_ARGS: Record<string, { names: (string | null)[]; ms?: boolean }> = {
  after: { names: ['Delay (after)'] },
  every: { names: ['Interval (every)'] },
  wait: { names: ['Wait'] },
  delay: { names: ['Delay'] },
  sleep: { names: ['Wait'] },
  setTimeout: { names: [null, 'Delay (setTimeout)'], ms: true },
  setInterval: { names: [null, 'Interval (setInterval)'], ms: true },
  lerp: { names: [null, null, 'Blend'] },
  damp: { names: [null, null, 'Smoothing'] },
  clamp: { names: [null, 'Lowest', 'Highest'] },
  randFloat: { names: ['Random from', 'Random to'] },
  randInt: { names: ['Random from', 'Random to'] },
  randFloatSpread: { names: ['Random spread'] },
  shake: { names: ['Shake strength', 'Shake time'] },
  setScalar: { names: ['Size'] },
  multiplyScalar: { names: ['Factor'] },
  divideScalar: { names: ['Divisor'] },
  tween: { names: [null, 'Duration'] },
  fade: { names: ['Fade time'] },
  fadeIn: { names: ['Fade in time'] },
  fadeOut: { names: ['Fade out time'] },
  vibrate: { names: ['Vibration'] },
  setVolume: { names: ['Volume'] },
  setPlaybackRate: { names: ['Playback speed'] },
  setFov: { names: ['Field of view'] },
  setZoom: { names: ['Zoom'] },
  rotateX: { names: ['Turn x'] },
  rotateY: { names: ['Turn y'] },
  rotateZ: { names: ['Turn z'] },
  translateX: { names: ['Move x'] },
  translateY: { names: ['Move y'] },
  translateZ: { names: ['Move z'] },
}

/** Receivers of `.set(x, y[, z])` that are vectors with a meaning (`entity.position.set(0, 2, 0)`). */
const VECTOR_RECEIVERS = /^(position|scale|offset|velocity|size|target|center|gravity|direction|spawn|start|end|origin|anchor|pivot|lookAt|up|rotation|euler|extent|half|halfExtents)$/i
const COLOR_NAME = /(colou?r|tint|emissive|fog|sky|background|glow|light|hex|shade|paint|fill|stroke|hue)/i
const COLOR_CALLS = new Set(['Color', 'setHex', 'setColor', 'setStyle', 'setRGB'])
/** Names of things people read: `title`, `winMessage`, `GREETING`, `hint_text`. */
const TEXT_WORD = /^(text|label|title|subtitle|message|msg|caption|prompt|hint|tooltip|heading|greeting|banner|tagline|line|quote|speech|dialog|dialogue)$/
const TEXT_END = /(text|label|title|message|prompt|hint|caption|heading|greeting|tagline)$/
const isTextName = (name: string) => {
  const flat = name.replace(/[_$-]/g, '').toLowerCase()
  return TEXT_WORD.test(flat) || TEXT_END.test(flat)
}
const TEXT_CALLS = new Set(['message', 'showMessage', 'say', 'toast', 'notify', 'announce', 'banner', 'setText', 'showText', 'speak', 'popup', 'flash', 'showPrompt', 'prompt'])
const ARITHMETIC = new Set(['+', '-', '*', '/', '%', '**'])
const RELATIONAL = new Set(['<', '<=', '>', '>='])
/** Numbers in arithmetic that are about the formula, not the game (halves, doubles, unit conversions). */
const TRIVIAL_MATH = new Set([0, 1, -1, 2, 0.5, 100, 1000, 60, 180, 360])

/** A number literal (with a minus sign) as a value; null when it is not one. */
function numericValue(node: N): { value: number; raw: string } | null {
  const n = node
  if (n.type === 'NumericLiteral') {
    const raw = String((n.extra as { raw?: string } | undefined)?.raw ?? n.value)
    return { value: Number(n.value), raw }
  }
  if (n.type === 'UnaryExpression' && n.operator === '-' && isNode(n.argument) && (n.argument as N).type === 'NumericLiteral') {
    const inner = numericValue(n.argument as N)
    return inner ? { value: -inner.value, raw: `-${inner.raw}` } : null
  }
  return null
}

const isNumericNode = (node: unknown): node is N => isNode(node) && numericValue(unwrap(node)) !== null

interface Candidate {
  node: N
  stack: Frame[]
  kind: LiveKind
  value: LiveValue
  raw: string
  colorStyle?: ColorStyle
  label: string
  /** Who it belongs to, for telling two of the same name apart ("Player" for PLAYER.speed). */
  owner: string | null
  minor: boolean
  ms?: boolean
  unit?: string
  section: string
  binding?: LiveBinding
  vector?: { key: string; axis: number; size: number; label: string }
  /** The anchor's path (named things around it). */
  path: string[]
  /** An easing curve's name: a choice, anchored apart from the texts. */
  ease?: true
}

interface VectorPart {
  key: string
  axis: number
  size: number
  label: string
}

/** Parse options for a file by its extension (TypeScript and JSX where they can appear). */
export function pluginsFor(file: string): ParserPlugin[] {
  const lower = file.toLowerCase()
  if (lower.endsWith('.tsx')) return ['typescript', 'jsx']
  if (/\.[cm]?ts$/.test(lower)) return ['typescript']
  return ['jsx']
}

export function sha1(text: string): string {
  return createHash('sha1').update(text).digest('hex')
}

/** Scans one file's text. Never throws: a file that does not parse has no live numbers (and says why). */
export function scanLiveNumbers(text: string, file: string): ScanResult {
  const hash = sha1(text)
  if (text.length > MAX_SCAN_BYTES) return { file, hash, numbers: [], error: 'The file is too large to look for values in.' }
  let ast: N
  try {
    ast = parse(text, {
      sourceType: 'module',
      plugins: pluginsFor(file),
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
      allowImportExportEverywhere: true,
      errorRecovery: false,
    }) as unknown as N
  } catch (error) {
    return { file, hash, numbers: [], error: error instanceof Error ? error.message : String(error) }
  }
  try {
    const uses = importsOf(ast)
    return { file, hash, numbers: collect(ast, text, file), ...(uses.length ? { uses } : {}) }
  } catch (error) {
    return { file, hash, numbers: [], error: `The values could not be read: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** Where a piece of the file is, in lines and columns. */
function placeIn(text: string, lines: readonly string[], [start, end]: [number, number]): { start: number; end: number; line: number; column: number; lineText: string } {
  const before = text.slice(0, start)
  const line = (before.match(/\r\n|\r|\n/g)?.length ?? 0) + 1
  return { start, end, line, column: start - Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r')) - 1, lineText: lines[line - 1] ?? '' }
}

/** The part of a long line of styling around a column. */
const contextAt = (line: string, column: number): string => (line.trim().length <= 140 ? line.trim() : line.slice(Math.max(0, column - 90), column + 50).trim())

/** The relative files a module imports, as written (`../lib/lines`); index.ts finds them on disk. */
function importsOf(ast: N): string[] {
  const program = (ast.program as N | undefined) ?? ast
  const out = new Set<string>()
  for (const node of (program.body as N[]) ?? []) {
    if (!/^(?:Import|ExportNamed|ExportAll)Declaration$/.test(node.type) || !isNode(node.source) || node.importKind === 'type' || node.exportKind === 'type') continue
    const from = String((node.source as N).value)
    if (from.startsWith('.')) out.add(from)
  }
  return [...out]
}

function collect(ast: N, text: string, file: string): ScannedNumber[] {
  const program = (ast.program as N | undefined) ?? ast
  const reassigned = reassignedNames(program)
  const vectors = new Map<N, VectorPart>()
  const params = localParams(program)
  const candidates: Candidate[] = []
  /** The behavior a node is inside (the `name` given to `defineBehavior`). */
  const sections: { node: N; name: string }[] = []

  const sectionOf = (stack: readonly Frame[]) => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const hit = sections.find((s) => s.node === stack[i]!.node)
      if (hit) return hit.name
    }
    return ''
  }

  const visit = (node: N, stack: Frame[]): void => {
    if (SKIP_TYPES.has(node.type)) return
    if (/^TS.*(Type|Keyword)$/.test(node.type) || node.type === 'TSTypeReference' || node.type === 'TSTypeLiteral') return
    if (node.type === 'VariableDeclaration' && node.declare) return
    if ((node.type === 'ClassProperty' || node.type === 'ClassMethod') && node.declare) return
    if (node.type === 'ExportNamedDeclaration' && node.source) return

    // A behavior: only its code (setup and other functions) counts; `params`, `name`, `needs`... are its card.
    if ((node.type === 'CallExpression') && calleeName(node) === 'defineBehavior') {
      const args = (node.arguments as N[]) ?? []
      const def = args[0] ? unwrap(args[0]) : null
      if (def && def.type === 'ObjectExpression') {
        const nameProp = (def.properties as N[]).find((p) => p.type === 'ObjectProperty' && keyName(p) === 'name')
        const nameValue = nameProp && isNode(nameProp.value) && (nameProp.value as N).type === 'StringLiteral' ? String((nameProp.value as N).value) : 'Behavior'
        sections.push({ node: def, name: nameValue })
        const callFrame: Frame = { node, key: 'arguments', index: 0 }
        const defFrame: Frame = { node: def, key: 'properties', index: 0 }
        ;(def.properties as N[]).forEach((prop, index) => {
          const fn = prop.type === 'ObjectMethod' || (prop.type === 'ObjectProperty' && isNode(prop.value) && /Function/.test(unwrap(prop.value as N).type))
          if (fn) visit(prop, [...stack, callFrame, { ...defFrame, index }])
        })
        return
      }
    }

    if (node.type === 'NewExpression' || node.type === 'CallExpression') noteVector(node, stack, vectors)
    if (node.type === 'ObjectExpression') noteObjectVector(node, stack, vectors)
    if (node.type === 'ArrayExpression') noteArrayVector(node, stack, vectors)

    // A literal (a minus sign and a number count as one).
    if (node.type === 'NumericLiteral' || node.type === 'StringLiteral' || node.type === 'BooleanLiteral' || numericValue(node)) {
      const found = classify(node, stack, { reassigned, vectors, params, section: sectionOf(stack), text })
      if (found) candidates.push(found)
      return
    }

    for (const key of Object.keys(node)) {
      if (SKIP_KEYS.has(key)) continue
      const value = node[key]
      // `case 3:` labels, loop headers, `x[0]` and property keys are never values to tune.
      if (node.type === 'SwitchCase' && key === 'test') continue
      if ((node.type === 'ForStatement' && key !== 'body') || ((node.type === 'ForInStatement' || node.type === 'ForOfStatement') && key === 'right')) continue
      if ((node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') && key === 'property') continue
      if ((node.type === 'ObjectProperty' || node.type === 'ObjectMethod' || node.type === 'ClassProperty' || node.type === 'ClassMethod' || node.type === 'ClassAccessorProperty') && key === 'key') continue
      if (node.type === 'TSEnumMember' || node.type === 'TSParameterProperty' && key === 'accessibility') continue
      if (Array.isArray(value)) {
        value.forEach((child, index) => {
          if (isNode(child)) visit(child, [...stack, { node, key, index }])
        })
      } else if (isNode(value)) visit(value, [...stack, { node, key, index: -1 }])
    }
  }

  visit(program, [])
  const numbers = finish(candidates, text, file)
  const taken = new Set(candidates.filter((c) => c.kind === 'text' || c.kind === 'color').map((c) => c.node.start))
  const lines = text.split(/\r\n|\r|\n/)
  const noteAt = commentNotes((ast.comments as N[] | undefined) ?? [], lines)
  const anchors = new Map<number, string>()
  const found = findWords(program, { text, taken, sectionOf, reassigned, keep: keptWords.get(file), anchors })
  for (const n of numbers) {
    if (n.kind !== 'text' || n.ease) continue
    n.words = true
    n.wordsAnchor = anchors.get(n.start)
  }
  for (const w of found) {
    const before = text.slice(0, w.span[0])
    const line = (before.match(/\r\n|\r|\n/g)?.length ?? 0) + 1
    const lineText = lines[line - 1] ?? ''
    const column = w.span[0] - Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r')) - 1
    numbers.push({
      id: liveId(file, w.anchor),
      file,
      anchor: w.anchor,
      kind: 'text',
      value: w.value,
      raw: w.raw,
      label: w.label,
      context: lineText.trim().slice(0, 140),
      line,
      column,
      endColumn: /[\r\n]/.test(w.raw) ? lineText.length : column + w.raw.length,
      start: w.span[0],
      end: w.span[1],
      minor: w.minor,
      section: w.section,
      reads: w.binding ? 'binding' : 'inline',
      words: true,
      ...(w.holes ? { holes: w.holes } : {}),
      ...(w.html ? { html: true, quote: w.quote! } : {}),
      ...(w.place ? { place: w.place } : {}),
      ...(w.binding ? { binding: w.binding } : {}),
      span: w.span,
      ...(w.live ? { live: w.live } : {}),
      ...(w.still ? { still: true } : {}),
    })
  }
  for (const c of findStyleColors(program, text, taken, sectionOf)) {
    const { start, end, line, column, lineText } = placeIn(text, lines, c.span)
    numbers.push({
      id: liveId(file, c.anchor), file, anchor: c.anchor, kind: 'color', value: c.value, raw: c.raw, colorStyle: c.colorStyle, label: styleLabel(c),
      context: contextAt(lineText, column), line, column, endColumn: column + c.raw.length, start, end, minor: false, section: c.section, reads: 'inline',
      css: { property: c.property, ...(c.selector ? { selector: c.selector } : {}) },
      ...(c.place ? { place: c.place } : {}),
      span: c.span,
      ...(c.live ? { live: c.live } : { still: true as const }),
    })
  }
  for (const n of numbers) {
    const note = noteAt(n.line, n.column)
    if (note) n.note = note
  }
  return numbers
}

/** Names assigned or updated anywhere in the file (they hold state, so they are not changed in place). */
function reassignedNames(program: N): Set<string> {
  const names = new Set<string>()
  const walk = (node: N): void => {
    if (node.type === 'AssignmentExpression' && isNode(node.left)) {
      const left = unwrap(node.left as N)
      if (left.type === 'Identifier') names.add(String(left.name))
    }
    if (node.type === 'UpdateExpression' && isNode(node.argument)) {
      const arg = unwrap(node.argument as N)
      if (arg.type === 'Identifier') names.add(String(arg.name))
    }
    for (const key of Object.keys(node)) {
      if (SKIP_KEYS.has(key)) continue
      const value = node[key]
      if (Array.isArray(value)) for (const child of value) isNode(child) && walk(child)
      else if (isNode(value)) walk(value)
    }
  }
  walk(program)
  return names
}

/** `new Vector3(0, 2, 0)` and `position.set(0, 2, 0)`: the numbers are one vector (unit axes like (0, 1, 0) are left out). */
function noteVector(node: N, stack: Frame[], vectors: Map<N, VectorPart>): void {
  const name = calleeName(node)
  if (!name) return
  const args = ((node.arguments as N[]) ?? []).map(unwrap)
  let size = 0
  let label: string | null = null
  if (node.type === 'NewExpression' && VECTOR_CLASSES[name]) {
    size = VECTOR_CLASSES[name]!
    if (args.length < 2 || args.length > size) return
    label = contextName([...stack, { node, key: 'expression', index: -1 }], node)?.name ?? null
  } else if (node.type === 'CallExpression' && name === 'set') {
    const receiver = receiverChain(node)
    const last = receiver?.at(-1)
    if (!receiver || !last || !VECTOR_RECEIVERS.test(last) || args.length < 2 || args.length > 4) return
    size = args.length
    label = chainName(receiver)
  } else return
  if (!args.every((a) => numericValue(a))) return
  const values = args.map((a) => numericValue(a)!.value)
  if (values.every((v) => v === 0 || v === 1 || v === -1)) return
  const key = `${node.start}`
  args.forEach((arg, axis) => vectors.set(arg, { key, axis, size: Math.max(size, args.length), label: humanizeName(label ?? name) }))
}

/** `{ x: 1, y: 2, z: 0 }`: one vector when at least two of x/y/z/w are plain numbers. */
function noteObjectVector(node: N, stack: Frame[], vectors: Map<N, VectorPart>): void {
  const props = (node.properties as N[]).filter((p) => p.type === 'ObjectProperty')
  const axes = props.filter((p) => /^[xyzw]$/.test(keyName(p) ?? '') && isNumericNode(p.value))
  if (axes.length < 2 || axes.length !== props.length) return
  const values = axes.map((p) => numericValue(unwrap(p.value as N))!.value)
  if (values.every((v) => v === 0 || v === 1 || v === -1)) return
  const label = contextName(stack, node)?.name ?? 'Point'
  const order = 'xyzw'
  for (const p of axes) vectors.set(unwrap(p.value as N), { key: `${node.start}`, axis: order.indexOf(keyName(p)!), size: Math.max(2, ...axes.map((a) => order.indexOf(keyName(a)!) + 1)), label: humanizeName(label) })
}

/** `position: [0, 2, 0]`, and each point of a list of points (`[[0, 0.6], [0.5, 0.2]]`, a curve): one row of numbers. */
function noteArrayVector(node: N, stack: Frame[], vectors: Map<N, VectorPart>): void {
  const items = ((node.elements as (N | null)[]) ?? []).map((e) => (e ? unwrap(e) : null))
  if (items.length < 2 || items.length > 3 || !items.every((e) => e && numericValue(e))) return
  const up = stack.at(-1)
  const list = up?.node.type === 'ArrayExpression' ? up.node : null
  const name = contextName(stack, node)?.name
  if (!name) return
  if (list) {
    // Points of one list, all alike: [x, y] and [x, y] …
    if (!((list.elements as (N | null)[]) ?? []).every((e) => e && unwrap(e).type === 'ArrayExpression' && ((unwrap(e).elements as unknown[]) ?? []).length === items.length)) return
  } else if (!VECTOR_RECEIVERS.test(name)) return
  const label = list ? `${humanizeName(name)} ${up!.index + 1}` : humanizeName(name)
  items.forEach((item, axis) => vectors.set(item!, { key: `${node.start}`, axis, size: items.length, label }))
}

interface ClassifyContext {
  reassigned: Set<string>
  /** The file's own functions: their parameters' names. */
  params: Map<string, (string | null)[]>
  vectors: Map<N, VectorPart>
  section: string
  text: string
}

function classify(node: N, stack: Frame[], ctx: ClassifyContext): Candidate | null {
  // Climb through wrappers (`7 as const`) to the place the value sits.
  let depth = stack.length - 1
  while (depth >= 0 && TRANSPARENT.has(stack[depth]!.node.type)) depth--
  const at = stack[depth]
  if (!at) return null
  const parent = at.node
  const key = at.key
  const inner = stack.slice(0, depth + 1)

  // What kind of value.
  let kind: LiveKind
  let value: LiveValue
  let raw: string
  let colorStyle: ColorStyle | undefined
  const num = numericValue(node)
  if (num) {
    kind = 'number'
    value = num.value
    raw = num.raw
  } else if (node.type === 'BooleanLiteral') {
    kind = 'boolean'
    value = node.value === true
    raw = value ? 'true' : 'false'
  } else if (node.type === 'StringLiteral') {
    raw = ctx.text.slice(node.start, node.end)
    const color = readColorString(String(node.value))
    if (color) {
      kind = 'color'
      value = color.hex
      colorStyle = color.style
    } else {
      kind = 'text'
      value = String(node.value)
    }
  } else return null

  // Where it sits.
  const vector = ctx.vectors.get(node)
  const nameHere = contextName(inner, node)
  let label: string | null = null
  let owner: string | null = nameHere?.owner ?? null
  let minor = false
  let ms = false
  let ease = false
  let unit: string | undefined
  let role: 'named' | 'decl' | 'prop' | 'default' | 'field' | 'assign' | 'arg' | 'element' | 'math' | 'compare' | 'fallback' | 'branch' | 'return' | null = null
  let declKind: string | null = null
  let assignOp = '='
  let callee: string | null = null

  switch (parent.type) {
    case 'VariableDeclarator':
      if (key === 'init') {
        role = 'decl'
        declKind = String(stack[depth - 1]?.node.kind ?? 'const')
      }
      break
    case 'ObjectProperty':
      if (key === 'value') role = 'prop'
      break
    case 'AssignmentPattern':
      if (key === 'right') role = 'default'
      break
    case 'ClassProperty':
    case 'ClassPrivateProperty':
    case 'ClassAccessorProperty':
      if (key === 'value') role = 'field'
      break
    case 'AssignmentExpression':
      if (key === 'right') {
        role = 'assign'
        assignOp = String(parent.operator)
      }
      break
    case 'CallExpression':
    case 'NewExpression':
    case 'OptionalCallExpression':
      if (key === 'arguments') {
        role = 'arg'
        callee = calleeName(parent)
      }
      break
    case 'ArrayExpression':
      if (key === 'elements') role = 'element'
      break
    case 'BinaryExpression':
      if (ARITHMETIC.has(String(parent.operator))) role = 'math'
      else if (RELATIONAL.has(String(parent.operator))) role = 'compare'
      break
    case 'LogicalExpression':
      if (key === 'right' && (parent.operator === '??' || parent.operator === '||')) role = 'fallback'
      break
    case 'ConditionalExpression':
      if (key === 'consequent' || key === 'alternate') role = 'branch'
      break
    case 'ReturnStatement':
      role = 'return'
      break
    case 'ArrowFunctionExpression':
      if (key === 'body') role = 'return'
      break
  }
  if (!role) return null

  // --- what is left out, and the name ---------------------------------------------------------
  if (kind === 'boolean') {
    // Switches only where settings are written: a const, an object's field, a default.
    if (role === 'decl' && declKind !== 'const') return null
    if (role !== 'decl' && role !== 'prop' && role !== 'default' && role !== 'field') return null
    label = nameHere?.name ?? null
    if (!label) return null
  } else if (kind === 'text' && /^(?:ease|easing)$/i.test(nameHere?.name ?? '') && (role === 'prop' || role === 'decl' || role === 'default') && easeNameOf(String(value))) {
    // How a movement speeds up and slows down (`ease: 'backOut'`): a choice of curves.
    label = nameHere!.name
    ease = true
  } else if (kind === 'text') {
    if (!looksLikeText(String(value))) return null
    if (role === 'arg') {
      if (!callee || !TEXT_CALLS.has(callee)) return null
      label = `${humanizeName(callee)} text`
    } else if (role === 'assign') {
      const chain = memberChain(parent.left as N)
      const last = chain?.at(-1) ?? ''
      if (last === 'textContent' || last === 'innerText') label = chain && chain.length > 1 ? `${humanizeName(chainName(chain.slice(0, -1)))} text` : 'Text'
      else if (isTextName(last)) label = last
      else return null
    } else if (role === 'decl' || role === 'prop' || role === 'default' || role === 'field') {
      const name = nameHere?.name ?? ''
      if (!isTextName(name)) return null
      label = name
    } else return null
  } else if (kind === 'color') {
    if (role === 'math' || role === 'compare') return null
    if (role === 'arg') {
      const recv = receiverChain(parent)
      label = nameOfCall(inner, parent) ?? (recv ? chainName(recv) : null) ?? 'Color'
    } else label = nameHere?.name ?? 'Color'
  } else {
    // Numbers.
    const n = value as number
    // 1e-6 and the like: a formula's tolerance.
    if (num && /e-/i.test(num.raw)) return null
    if (role === 'arg' && (callee === 'degToRad' || callee === 'radToDeg') && at.index === 0) {
      // degToRad(50): an angle, named by where it goes ("Max slope", in degrees).
      const around = nameOfCall(inner, parent)
      if (!around || n === 0) return null
      label = around
      unit = '°'
      role = 'named'
    }
    if (num && /^0x[0-9a-f]{6}$/i.test(num.raw)) {
      // 0xff8800 where a color is meant (`new Color(0x…)`, `color: 0x…`, `.setHex(…)`).
      const name = role === 'arg' ? callee ?? '' : nameHere?.name ?? ''
      const colorish = role === 'arg' ? COLOR_CALLS.has(name) || COLOR_NAME.test(receiverChain(parent)?.join('.') ?? '') : COLOR_NAME.test(name)
      if (colorish) {
        kind = 'color'
        value = `#${num.raw.slice(2).toLowerCase()}`
        colorStyle = 'number'
        label = role === 'arg' ? nameOfCall(inner, parent) || chainName(receiverChain(parent) ?? []) || 'Color' : name
      } else if (role === 'arg' || role === 'math' || role === 'compare') return null
    }
    if (kind === 'number') {
      switch (role) {
        case 'named':
          break
        case 'decl':
          // `let timer = 0`: a counter, not a setting.
          if (declKind !== 'const' && (n === 0 || ctx.reassigned.has(nameHere?.name ?? '') && (n === 1 || n === -1))) return null
          label = nameHere?.name ?? null
          break
        case 'prop':
        case 'default':
        case 'field':
          label = vector ? vector.label : nameHere?.name ?? null
          break
        case 'assign':
          if (assignOp === '=') {
            if (n === 0 || n === 1 || n === -1) return null
            label = nameHere?.name ?? null
          } else if (assignOp === '+=' || assignOp === '-=') {
            if (n === 0 || n === 1 || n === -1) return null
            label = nameHere?.name ? `${humanizeName(nameHere.name)} step` : null
          } else if (assignOp === '*=' || assignOp === '/=') {
            if (n === 1 || n === 2) return null
            label = nameHere?.name ? `${humanizeName(nameHere.name)} factor` : null
          } else return null
          break
        case 'arg': {
          if (!callee || STRUCTURAL_CALLS.has(callee)) {
            if (callee !== 'min' && callee !== 'max') {
              if (!vector) return null
            }
          }
          if (vector) {
            label = vector.label
            break
          }
          if (callee === 'min' || callee === 'max') {
            // Math.min(speed, 12): a cap; Math.max(0.2, x): a floor.
            if (n === 0 || n === 1 || n === -1) return null
            const around = valueName(stack.slice(0, depth), parent) ?? contextName(stack.slice(0, depth), parent)?.name
            label = `${around ? humanizeName(around) : 'Value'} ${callee === 'min' ? 'cap' : 'floor'}`
            minor = true
            break
          }
          const known = KNOWN_ARGS[callee!]
          const args = (parent.arguments as N[]) ?? []
          const index = at.index
          if (known) {
            const name = known.names[index]
            if (name === undefined || name === null) return null
            // "Position x lowest": what a clamp, a blend or a factor is for, when the code says.
            const around = /^(Lowest|Highest|Blend|Smoothing|Factor|Divisor)$/.test(name) ? valueName(stack.slice(0, depth), parent) : null
            label = around ? `${humanizeName(around)} ${name.toLowerCase()}` : name
            ms = known.ms === true
            break
          }
          // Another call: named after it ("Fill rect 3"), and less obvious.
          if (n === 0 || n === 1 || n === -1) return null
          const numeric = args.filter((a) => isNumericNode(a)).length
          const param = ctx.params.get(callee!)?.[index]
          if (param) {
            label = `${humanizeName(param)} (${humanizeName(callee!).toLowerCase()})`
            minor = true
            break
          }
          label = numeric > 1 ? `${humanizeName(callee!)} ${index + 1}` : humanizeName(callee!)
          minor = true
          break
        }
        case 'element': {
          const arr = parent
          if (vector) {
            label = vector.label
            break
          }
          const around = contextName(stack.slice(0, depth), arr)
          if (!around) return null
          label = `${humanizeName(around.name)} ${at.index + 1}`
          owner = around.owner
          minor = ((arr.elements as N[]) ?? []).length > 8
          break
        }
        case 'math': {
          if (TRIVIAL_MATH.has(n)) return null
          // A number next to Math.PI is an angle conversion.
          const other = key === 'left' ? (parent.right as N) : (parent.left as N)
          if (memberChain(other)?.join('.') === 'Math.PI') return null
          label = mathName(stack, depth, node) ?? nameHere?.name ?? null
          minor = true
          break
        }
        case 'compare': {
          if (n === 0 || n === 1 || n === -1 || n === 2) return null
          // Only a threshold on something named (`position.y < -30`, `hp <= 20`); a call's result is a formula's.
          const other = key === 'left' ? (parent.right as N) : (parent.left as N)
          const chain = memberChain(other)
          label = chain ? `${humanizeName(chainName(chain))} limit` : null
          minor = true
          break
        }
        case 'fallback':
          if (n === 0 || n === 1 || n === -1) return null
          label = nameHere?.name ?? null
          break
        case 'branch':
        case 'return':
          if (n === 0 || n === 1 || n === -1) return null
          label = nameHere?.name ?? null
          minor = true
          break
      }
    }
  }
  if (!label) return null
  // "Sea bowl X", not "X": a letter says nothing without what it is of.
  if (!vector && owner && /^[a-z]{1,2}$/i.test(label) && !/^(setup|update|fixedUpdate|lateUpdate|start)$/.test(owner)) {
    label = `${humanizeName(owner)} ${label.length === 1 ? label.toUpperCase() : label}`
    owner = null
  }

  // What a changing value starts from (`let sinceBump = 9`), or one bare number of a pair or a turn: after the ones that say what they do.
  if (role === 'decl' && declKind !== 'const' && nameHere && ctx.reassigned.has(nameHere.name)) minor = true
  if (kind === 'number' && !vector && /^[a-z]$/i.test(label)) minor = true

  const path = anchorPath(stack)
  return {
    node,
    stack,
    kind,
    value,
    raw,
    colorStyle,
    label: /\s/.test(label) || /^[A-Z][a-z]/.test(label) ? label : humanizeName(label),
    owner: owner ? humanizeName(owner) : null,
    minor,
    ms,
    unit,
    section: ctx.section,
    binding: bindingFor(stack, node, ctx.reassigned),
    vector: vector ? { ...vector } : undefined,
    path,
    ...(ease ? { ease: true as const } : {}),
  }
}

/** A call's own name from where its result goes (`const glow = new Color(…)` → "glow"). */
function nameOfCall(stack: Frame[], call: N): string | null {
  const index = stack.findIndex((f) => f.node === call)
  const above = index >= 0 ? stack.slice(0, index) : stack.slice(0, -1)
  return contextName(above, call)?.name ?? null
}

/** Words people read, not an id or a key ("Game over!", "Press E to open"; not "jump", "hero-idle"). */
function looksLikeText(text: string): boolean {
  if (!text || text.length > 160 || !/\p{L}/u.test(text)) return false
  if (/^[\w$.-]+\.(png|jpe?g|webp|json|glb|gltf|ogg|mp3|wav|ts|js)$/i.test(text)) return false
  if (/^[a-z][\w-]*$/.test(text)) return false
  if (/^[A-Z_][A-Z0-9_]*$/.test(text)) return false
  if (/^[\w-]+(\/[\w.-]+)+$/.test(text)) return false
  return /\s/.test(text) || /^[A-Z]/.test(text) || /[!?.:…]$/.test(text)
}

/** Labels, anchors, ranges and the rest, once every candidate is known. */
function finish(candidates: Candidate[], text: string, file: string): ScannedNumber[] {
  // Anchors: the path, the kind and the order among same-kind values under that path.
  const counts = new Map<string, number>()
  const lines = text.split(/\r\n|\r|\n/)
  const out: ScannedNumber[] = []
  // Two values with the same name in the same behavior: told apart by what they belong to, then by number.
  const byLabel = new Map<string, Candidate[]>()
  for (const c of candidates) {
    const k = `${c.section}\u0001${c.label.toLowerCase()}`
    byLabel.set(k, [...(byLabel.get(k) ?? []), c])
  }
  for (const group of byLabel.values()) {
    if (group.length < 2 || group.every((c) => c.vector && c.vector.key === group[0]!.vector?.key)) continue
    const owners = new Set(group.map((c) => c.owner))
    if (owners.size > 1) for (const c of group) if (c.owner) c.label = `${c.owner} ${c.label.charAt(0).toLowerCase()}${c.label.slice(1)}`
    if (owners.size < group.length) {
      const seen = new Map<string, number>()
      for (const c of group) {
        if (c.vector) continue
        const n = (seen.get(c.label) ?? 0) + 1
        seen.set(c.label, n)
        if (n > 1) c.label = `${c.label} ${n}`
      }
    }
  }
  for (const c of candidates) {
    if (out.length >= MAX_LIVE_PER_FILE) break
    const letter = c.kind === 'number' ? 'n' : c.kind === 'color' ? 'c' : c.kind === 'boolean' ? 'b' : c.ease ? 'e' : 't'
    const base = `${c.path.join('.') || 'top'}@${letter}`
    const n = counts.get(base) ?? 0
    counts.set(base, n + 1)
    const anchor = `${base}${n}`
    const startLine = c.node.loc.start.line
    const lineText = lines[startLine - 1] ?? ''
    const context = lineText.trim().slice(0, 140)
    const inferred = c.kind === 'number' ? inferRange(c.value as number, { label: c.unit === '°' ? `${c.label} angle` : c.label, raw: c.raw, ms: c.ms }) : null
    const range = inferred && c.unit ? { ...inferred, unit: c.unit } : inferred
    out.push({
      id: liveId(file, anchor),
      file,
      anchor,
      kind: c.kind,
      value: c.value,
      raw: c.raw,
      ...(c.colorStyle ? { colorStyle: c.colorStyle } : {}),
      label: c.label,
      context,
      line: startLine,
      column: c.node.loc.start.column,
      endColumn: c.node.loc.end.line === startLine ? c.node.loc.end.column : lineText.length,
      start: c.node.start,
      end: c.node.end,
      minor: c.minor,
      section: c.section,
      ...(placeName(c.stack) ? { place: placeName(c.stack)! } : {}),
      reads: c.binding ? 'binding' : 'inline',
      ...(range ? { min: range.min, max: range.max, step: range.step, ...(range.unit ? { unit: range.unit } : {}) } : {}),
      ...(c.vector ? { vector: c.vector } : {}),
      ...(c.ease ? { ease: true as const } : {}),
      ...(c.binding ? { binding: c.binding } : {}),
      span: [c.node.start, c.node.end],
    })
  }
  // `const SMILE = 0`, `const FROWN = 1`, `const OH = 2`: names for cases, not settings.
  const named = out.filter((n) => n.kind === 'number' && /^[A-Z][A-Z0-9_]*@n0$/.test(n.anchor))
  for (let i = 0; i < named.length; i++) {
    let end = i
    while (named[i]!.value === 0 && end + 1 < named.length && named[end + 1]!.value === end + 1 - i && named[end + 1]!.line - named[end]!.line <= 1) end++
    if (end - i >= 2) for (; i <= end; i++) named[i]!.minor = true
  }
  // The parts of one vector share a range and step (x, y and z of a place go both ways).
  const vectors = new Map<string, ScannedNumber[]>()
  for (const n of out) if (n.vector) vectors.set(n.vector.key, [...(vectors.get(n.vector.key) ?? []), n])
  for (const parts of vectors.values()) {
    const reach = Math.max(...parts.map((p) => Math.abs(p.value as number)))
    const step = Math.min(...parts.map((p) => p.step ?? 0.1))
    const max = Math.max(niceCeil(reach * 3), step * 10, 1)
    for (const p of parts) {
      p.min = -max
      p.max = max
      p.step = step
    }
  }
  return out
}
