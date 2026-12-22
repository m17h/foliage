/**
 * Reading a parsed code file (Babel's tree, read loosely): the helpers the
 * live-values scan (scan.ts) and the words scan (words.ts) share: names around
 * a value, its anchor path, and how a module-level value is changed in place.
 */
import { humanizeName } from '@shared/live-numbers/format'

/** A node as the parser gives it (read loosely: the walk only needs a few fields). */
export interface N {
  type: string
  start: number
  end: number
  loc: { start: { line: number; column: number }; end: { line: number; column: number } }
  [key: string]: unknown
}

export interface Frame {
  node: N
  /** Under which field of the parent this node is. */
  key: string
  index: number
}

/** How a module-level value is changed in place by the running game (Play builds). */
export interface LiveBinding {
  /** JavaScript run with the new value in `v`: `JUMP = v`, `CONFIG.speed = v`, `GLOW.set(v)`. */
  code: string
  /** Offset of a `const` keyword that must become `let` for `code` to work. */
  constAt?: number
}

export const SKIP_KEYS = new Set([
  'loc', 'start', 'end', 'extra', 'range', 'leadingComments', 'trailingComments', 'innerComments', 'comments',
  'typeAnnotation', 'typeParameters', 'returnType', 'typeArguments', 'superTypeParameters', 'superTypeArguments',
  'decorators', 'implements', 'predicate', 'tokens', 'errors', 'directives',
])

/** Wrappers that don't change what a value is (`x as const`, `(x)`, `x!`). */
export const TRANSPARENT = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'ParenthesizedExpression', 'TypeCastExpression'])

export const VECTOR_CLASSES: Record<string, number> = { Vector2: 2, Vector3: 3, Vector4: 4, Euler: 3 }

export const isNode = (v: unknown): v is N => !!v && typeof v === 'object' && typeof (v as N).type === 'string'
export const unwrap = (node: N): N => (TRANSPARENT.has(node.type) && isNode(node.expression) ? unwrap(node.expression) : node)

/** The name of a property key, identifier or string ("speed"); null for computed keys. */
export function keyName(node: N): string | null {
  const key = node.key as N | undefined
  if (!key || node.computed) return null
  if (key.type === 'Identifier' || key.type === 'PrivateName') return key.type === 'PrivateName' ? String((key.id as N).name) : String(key.name)
  if (key.type === 'StringLiteral') return String(key.value)
  if (key.type === 'NumericLiteral') return String(key.value)
  return null
}

/**
 * A quoted string may be cut in two with code between (`'a'+__flv(0, "b")+'c'`) where it stands: not
 * before a call of its own (`'a'.trim()`), in a comparison, or as an attribute in JSX.
 */
export function mayCut(stack: readonly Frame[]): boolean {
  const at = stack.at(-1)
  switch (at?.node.type) {
    case 'ObjectProperty':
    case 'ClassProperty':
      return at.key === 'value'
    case 'VariableDeclarator':
      return at.key === 'init'
    case 'AssignmentExpression':
    case 'AssignmentPattern':
      return at.key === 'right'
    case 'CallExpression':
    case 'OptionalCallExpression':
    case 'NewExpression':
      return at.key === 'arguments'
    case 'ConditionalExpression':
      return at.key !== 'test'
    case 'ArrowFunctionExpression':
      return at.key === 'body'
    case 'BinaryExpression':
      return at.node.operator === '+'
    case 'ArrayExpression':
    case 'LogicalExpression':
    case 'ParenthesizedExpression':
    case 'ReturnStatement':
    case 'TemplateLiteral':
      return true
    default:
      return false
  }
}

/** The name a callee goes by: `game.after` → "after", `new THREE.Vector3` → "Vector3". */
export function calleeName(node: N): string | null {
  const callee = node.callee as N | undefined
  if (!callee) return null
  const c = unwrap(callee)
  if (c.type === 'Identifier') return String(c.name)
  if ((c.type === 'MemberExpression' || c.type === 'OptionalMemberExpression') && !c.computed && isNode(c.property)) return String((c.property as N).name)
  return null
}

/** `a.b.c` → ["a", "b", "c"]; `this.speed` → ["this", "speed"]; null when not a plain chain. */
export function memberChain(node: N): string[] | null {
  const n = unwrap(node)
  if (n.type === 'Identifier') return [String(n.name)]
  if (n.type === 'ThisExpression') return ['this']
  if ((n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') && isNode(n.object)) {
    const head = memberChain(n.object as N)
    if (!head) return null
    if (!n.computed && isNode(n.property)) return [...head, String((n.property as N).name)]
    const p = n.property as N
    if (n.computed && p.type === 'NumericLiteral') return [...head, String(p.value)]
    return null
  }
  return null
}

/** The receiver's name of a method call (`material.color.setHex(…)` → ["material", "color"]). */
export function receiverChain(call: N): string[] | null {
  const callee = unwrap(call.callee as N)
  if ((callee.type === 'MemberExpression' || callee.type === 'OptionalMemberExpression') && isNode(callee.object)) return memberChain(callee.object as N)
  return null
}

/** The last one or two meaningful parts of a chain, for a name ("position.y" → "position y"). */
export function chainName(chain: string[]): string {
  const parts = chain.filter((p) => p !== 'this' && !/^\d+$/.test(p))
  const last = parts.at(-1) ?? ''
  if (/^[xyzw]$/i.test(last) && parts.length >= 2) return `${parts.at(-2)} ${last}`
  return last
}

/**
 * The nearest name around a node: a declaration, a property, what it is
 * assigned to, a function. `owner`: the name one level further out.
 */
export function contextName(stack: Frame[], from: N): { name: string; owner: string | null } | null {
  let child = from
  let found: string | null = null
  for (let i = stack.length - 1; i >= 0; i--) {
    const { node, key } = stack[i]!
    let name: string | null = null
    switch (node.type) {
      case 'VariableDeclarator':
        if (key === 'init' && isNode(node.id) && (node.id as N).type === 'Identifier') name = String((node.id as N).name)
        break
      case 'ObjectProperty':
      case 'ClassProperty':
      case 'ClassPrivateProperty':
      case 'ClassAccessorProperty':
        if (key === 'value') name = keyName(node)
        break
      case 'AssignmentPattern':
        if (key === 'right' && isNode(node.left) && (node.left as N).type === 'Identifier') name = String((node.left as N).name)
        break
      case 'AssignmentExpression':
        if (key === 'right' && isNode(node.left)) {
          const chain = memberChain(node.left as N)
          if (chain) name = chainName(chain)
        }
        break
      case 'ObjectMethod':
      case 'ClassMethod':
        name = keyName(node)
        break
      case 'FunctionDeclaration':
      case 'FunctionExpression':
        if (isNode(node.id)) name = String((node.id as N).name)
        break
      case 'CallExpression':
      case 'OptionalCallExpression':
        // `play(params.lowSound, { volume: 0.8 })`: the low sound's volume.
        if (found !== null && key === 'arguments' && child.type === 'ObjectExpression') name = subjectOf((node.arguments as N[])[0], child)
        break
    }
    if (name && /^\d+$/.test(name)) name = null
    if (name) {
      if (found === null) found = name
      else return { name: found, owner: name }
    }
    child = node
  }
  void child
  return found === null ? null : { name: found, owner: null }
}

/** What a call is about: its first argument's name (`params.lowSound`, `'camera-shake'`, `'sounds/door.sound.json'`), when it has one. */
function subjectOf(first: N | undefined, child: N): string | null {
  const arg = first && unwrap(first)
  if (!arg || arg === child) return null
  if (arg.type === 'StringLiteral') {
    const text = String(arg.value).split('/').at(-1)!.replace(/\..*$/, '')
    return /^[A-Za-z][\w -]{1,30}$/.test(text) ? text : null
  }
  return memberChain(arg)?.at(-1) ?? null
}

/** The anchor path: named things around the value, outermost first. */
export function anchorPath(stack: Frame[]): string[] {
  const out: string[] = []
  for (const { node, key, index } of stack) {
    let seg: string | null = null
    switch (node.type) {
      case 'ExportDefaultDeclaration':
        seg = 'default'
        break
      case 'VariableDeclarator':
        if (key === 'init' && isNode(node.id) && (node.id as N).type === 'Identifier') seg = String((node.id as N).name)
        break
      case 'FunctionDeclaration':
      case 'ClassDeclaration':
      case 'ClassExpression':
      case 'FunctionExpression':
        if (isNode(node.id)) seg = String((node.id as N).name)
        break
      case 'ObjectProperty':
      case 'ObjectMethod':
      case 'ClassProperty':
      case 'ClassMethod':
      case 'ClassPrivateProperty':
      case 'ClassAccessorProperty':
        seg = keyName(node)
        break
      case 'AssignmentExpression':
        if (key === 'right' && isNode(node.left)) {
          const chain = memberChain(node.left as N)
          if (chain) seg = `=${chain.filter((p) => p !== 'this').join('.')}`
        }
        break
      case 'CallExpression':
      case 'NewExpression':
      case 'OptionalCallExpression':
        if (key === 'arguments') seg = `${calleeName(node) ?? 'call'}()`
        break
      case 'ArrayExpression':
        if (key === 'elements') seg = `[${index}]`
        break
    }
    if (seg !== null) out.push(seg.replace(/[^\w$.()=[\]-]/g, '_').slice(0, 60))
  }
  return out
}

/** Whether a stack position is the top level of the module (a declaration right in the file). */
export function moduleLevel(stack: Frame[], declaratorIndex: number): boolean {
  const decl = stack[declaratorIndex - 1]
  if (!decl || decl.node.type !== 'VariableDeclaration') return false
  const above = stack[declaratorIndex - 2]
  if (!above) return false
  if (above.node.type === 'Program') return true
  return above.node.type === 'ExportNamedDeclaration' && stack[declaratorIndex - 3]?.node.type === 'Program'
}

/**
 * How a module-level value can be changed in place: a top-level `const X = 7`
 * (X becomes `let`), or a member of a top-level const object, array, vector or color.
 */
export function bindingFor(stack: Frame[], literal: N, reassigned: Set<string>): LiveBinding | undefined {
  // Walk up through objects, arrays and wrappers to a module-level declarator.
  const path: string[] = []
  let call: { kind: 'vector' | 'color'; axis?: number } | null = null
  let child = literal
  for (let i = stack.length - 1; i >= 0; i--) {
    const { node, key, index } = stack[i]!
    if (TRANSPARENT.has(node.type)) {
      child = node
      continue
    }
    if (node.type === 'ObjectProperty' && key === 'value') {
      const name = keyName(node)
      if (name === null) return undefined
      path.unshift(/^[A-Za-z_$][\w$]*$/.test(name) ? `.${name}` : `[${JSON.stringify(name)}]`)
      child = node
      continue
    }
    if (node.type === 'ObjectExpression' && key === 'properties') {
      child = node
      continue
    }
    if (node.type === 'ArrayExpression' && key === 'elements') {
      path.unshift(`[${index}]`)
      child = node
      continue
    }
    if (node.type === 'NewExpression' && key === 'arguments' && path.length === 0 && call === null) {
      const name = calleeName(node)
      if (name && VECTOR_CLASSES[name] && index < 4) call = { kind: 'vector', axis: index }
      else if (name === 'Color' && index === 0 && ((node.arguments as N[]) ?? []).length === 1) call = { kind: 'color' }
      else return undefined
      child = node
      continue
    }
    if (node.type === 'VariableDeclarator' && key === 'init') {
      if (!isNode(node.id) || (node.id as N).type !== 'Identifier' || !moduleLevel(stack, i)) return undefined
      const name = String((node.id as N).name)
      if (reassigned.has(name)) return undefined
      const declaration = stack[i - 1]!.node
      const kind = declaration.kind
      if (kind !== 'const' && kind !== 'let' && kind !== 'var') return undefined
      const target = `${name}${path.join('')}`
      if (call?.kind === 'vector') {
        if (path.length) return undefined
        return { code: `${name}.${'xyzw'[call.axis!]} = v` }
      }
      if (call?.kind === 'color') return path.length ? undefined : { code: `${name}.set(v)` }
      // A value straight in the declaration: the name itself changes (a const becomes a let for that).
      if (path.length === 0) return { code: `${name} = v`, ...(kind === 'const' ? { constAt: declaration.start } : {}) }
      return { code: `${target} = v` }
    }
    return undefined
  }
  void child
  return undefined
}

/** The function a value is written in ("Say line", "Hoist"), or null at the top of the file or right in a behavior's `setup`. */
export function placeName(stack: readonly Frame[]): string | null {
  for (let i = stack.length - 1; i > 0; i--) {
    const { node } = stack[i]!
    if (!/Function|ObjectMethod|ClassMethod/.test(node.type)) continue
    let name: string | null = null
    if (node.type === 'ObjectMethod' || node.type === 'ClassMethod') name = keyName(node)
    else if (isNode(node.id)) name = String((node.id as N).name)
    else {
      let above = i - 1
      while (above > 0 && TRANSPARENT.has(stack[above]!.node.type)) above--
      const parent = stack[above]!.node
      if (parent.type === 'VariableDeclarator' && isNode(parent.id) && (parent.id as N).type === 'Identifier') name = String((parent.id as N).name)
      else if (parent.type === 'ObjectProperty' || parent.type === 'ClassProperty') name = keyName(parent)
      else if (parent.type === 'AssignmentExpression') name = memberChain(parent.left as N)?.at(-1) ?? null
    }
    if (name === 'setup') return null
    if (name) return humanizeName(name)
  }
  return null
}
