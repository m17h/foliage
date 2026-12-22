/**
 * Plain names for the less obvious values of game code (scan.ts): what a
 * number inside a formula does to what it is part of. `sway * 0.14` is "Height
 * per sway", the `1.4` in `Math.sin(t * 1.4) * 0.2` is the "sway speed" and the
 * `0.2` its "sway amount", an argument of the file's own function is named by
 * the function's parameter. Also the comment beside or above a value.
 */
import { humanizeName } from '@shared/live-numbers/format'
import { TRANSPARENT, calleeName, chainName, contextName, isNode, keyName, memberChain, unwrap, type Frame, type N } from './ast'

const FUNCTION = /Function|ObjectMethod|ClassMethod/
const WAVES = new Set(['sin', 'cos', 'noise', 'simplex', 'perlin', 'wave', 'triangle', 'pingPong'])

/** What the value of an expression goes to (a declaration, a property, an assignment): null when that is only the function around it. */
export function valueName(stack: readonly Frame[], from: N): string | null {
  let start = 0
  for (let i = stack.length - 1; i >= 0; i--) {
    if (FUNCTION.test(stack[i]!.node.type)) {
      start = i + 1
      break
    }
  }
  return contextName(stack.slice(start), from)?.name ?? null
}

/** The operand's own short name ("power", "position y"), or null for a formula or a call. */
function operandName(node: N): string | null {
  const chain = memberChain(node)
  if (chain) {
    const name = chainName(chain)
    // `rate * dt`: so much every second.
    return /^(dt|delta|deltaTime|deltaSeconds)$/.test(name) ? 'second' : name || null
  }
  const n = unwrap(node)
  if ((n.type === 'CallExpression' || n.type === 'OptionalCallExpression') && calleeName(n) === 'random') return 'chance'
  return null
}

const isCallOf = (node: N, names: ReadonlySet<string>): boolean => {
  const n = unwrap(node)
  if (n.type === 'CallExpression') return names.has(calleeName(n) ?? '')
  if (n.type === 'BinaryExpression' && n.operator === '*') return isCallOf(n.left as N, names) || isCallOf(n.right as N, names)
  return false
}

const words = (name: string) => humanizeName(name)
const small = (name: string) => {
  const w = words(name)
  return /^[A-Z][a-z]/.test(w) ? `${w.charAt(0).toLowerCase()}${w.slice(1)}` : w
}

/** A number in arithmetic: what it does, from the sums around it; null when only a name of its own can say. */
export function mathName(stack: readonly Frame[], depth: number, from: N): string | null {
  const at = stack[depth]!
  const target = valueName(stack.slice(0, depth + 1), from)
  const named = (what: string) => (target ? `${words(target)} ${what}` : `${what.charAt(0).toUpperCase()}${what.slice(1)}`)
  // Inside sin(…): how fast it goes; inside exp(-k * dt): how quickly it gets there.
  for (let i = depth - 1; i >= 0; i--) {
    const { node, key } = stack[i]!
    if (TRANSPARENT.has(node.type) || node.type === 'UnaryExpression' || node.type === 'BinaryExpression') continue
    if (node.type === 'CallExpression' && key === 'arguments') {
      const callee = calleeName(node) ?? ''
      if (WAVES.has(callee)) return named(at.node.operator === '*' ? 'sway speed' : 'sway offset')
      if (callee === 'exp') return named('quickness')
    }
    break
  }
  const other = (at.key === 'left' ? at.node.right : at.node.left) as N
  const op = String(at.node.operator)
  if (op === '*' || op === '/') {
    if (isCallOf(other, WAVES)) return named('sway amount')
    const by = operandName(other)
    if (by && target && op === '*' && by.toLowerCase() !== target.toLowerCase()) return `${words(target)} per ${small(by)}`
    if (by && !target) return `${words(by)} ${op === '*' ? 'factor' : 'divisor'}`
    return target ? words(target) : null
  }
  if (target) return words(target)
  const by = operandName(other)
  return by ? `${words(by)} offset` : null
}

/** The parameters of the file's own functions, by function name (only ones with real names). */
export function localParams(program: N): Map<string, (string | null)[]> {
  const out = new Map<string, (string | null)[]>()
  const note = (name: string | null, fn: N) => {
    if (!name || out.has(name)) return
    out.set(
      name,
      ((fn.params as N[]) ?? []).map((p) => {
        const id = p.type === 'AssignmentPattern' ? (p.left as N) : p
        return id.type === 'Identifier' && String(id.name).length > 2 ? String(id.name) : null
      }),
    )
  }
  const walk = (node: N): void => {
    if (node.type === 'FunctionDeclaration' && isNode(node.id)) note(String((node.id as N).name), node)
    if (node.type === 'ObjectMethod' || node.type === 'ClassMethod') note(keyName(node), node)
    if ((node.type === 'VariableDeclarator' && isNode(node.init)) || (node.type === 'ObjectProperty' && isNode(node.value))) {
      const fn = unwrap((node.init ?? node.value) as N)
      if (/Function/.test(fn.type)) note(node.type === 'ObjectProperty' ? keyName(node) : isNode(node.id) && (node.id as N).type === 'Identifier' ? String((node.id as N).name) : null, fn)
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key.endsWith('Comments') || key === 'comments' || key === 'tokens') continue
      const value = node[key]
      if (Array.isArray(value)) for (const child of value) isNode(child) && walk(child)
      else if (isNode(value)) walk(value)
    }
  }
  walk(program)
  return out
}

const MAX_NOTE = 160

/** The comment that explains a line: the one at its end, else the one right above it. By line number. */
export function commentNotes(comments: readonly N[], lines: readonly string[]): (line: number, column: number) => string | undefined {
  const clean = (text: string) => text.split(/\r\n|\r|\n/).map((l) => l.replace(/^[\s*!/=-]+/, '').trim()).filter(Boolean).join(' ')
  const beside = new Map<number, { column: number; text: string }>()
  const above = new Map<number, string>()
  for (const c of comments) {
    const { start, end } = c.loc
    const text = clean(String(c.value ?? ''))
    if (!/\p{L}{2}/u.test(text) || /^(eslint|@ts-|prettier|#(end)?region|istanbul|TODO|FIXME)/i.test(text)) continue
    if ((lines[start.line - 1] ?? '').slice(0, start.column).trim()) {
      beside.set(start.line, { column: start.column, text })
      continue
    }
    if ((lines[end.line - 1] ?? '').slice(end.column).trim()) continue
    // Several `//` lines one after the other are one comment.
    above.set(end.line + 1, [above.get(start.line), text].filter(Boolean).join(' '))
  }
  return (line, column) => {
    const same = beside.get(line)
    const note = same && same.column > column ? same.text : above.get(line)
    if (!note) return undefined
    return note.length <= MAX_NOTE ? note : `${note.slice(0, MAX_NOTE).replace(/\s+\S*$/, '')}…`
  }
}
