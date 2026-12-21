/**
 * The sounds game code plays, read from the code without running it. A sound played through the
 * engine (`game.sound`, `game.music`, `entity.sound`) can be replaced however its name is made,
 * because the engine looks replacements up when it plays. Code that opens audio files itself cannot
 * follow, and is marked so. What cannot be told from the code is listed instead of guessed.
 */
import { parse } from '@babel/parser'
import { traverseFast, type Node } from '@babel/types'
import { BUILTIN_SOUND_IDS } from '@shared/sound/library'
import { cleanPath, effectSound, isSoundFile, namedSound, type SoundUse, type UnclearSound } from '@shared/sound/usage'
import { MAX_SCAN_BYTES, pluginsFor } from '../live-numbers/scan'

/** Methods of `game.sound`, `game.music` and `entity.sound` whose first argument is a sound. */
const PLAYS = new Set(['play', 'fadeTo', 'sting', 'preload'])
const EFFECT_PLAYS = new Set(['spawn', 'play', 'attach'])
/** More sounds than this fit a glued name: it says nothing. */
const MANY = 24
const BUILTIN_REFS = BUILTIN_SOUND_IDS.map((id) => `builtin:${id}`)
/** Ways around the engine: opening a file by hand. */
const OPENS = new Set(['fetch', 'url'])
const MAKES = /^(?:webkit)?(?:Offline)?AudioContext$/

interface Values {
  /** Every string it can be. */
  known: string[]
  /** Names glued together: what the finished name looks like. */
  patterns: RegExp[]
  /** It can also be something that is not in the code. */
  open: boolean
  /** A behavior's parameter: listed with the object that has the behavior. */
  parameter: boolean
}

const quoted = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const nameOf = (node: Node | null | undefined): string | null => {
  if (node?.type === 'Identifier') return node.name
  if (node?.type === 'StringLiteral') return node.value
  if (node?.type === 'MemberExpression' || node?.type === 'OptionalMemberExpression') return node.computed ? null : nameOf(node.property)
  return null
}

export function codeSounds(path: string, text: string, files: readonly string[]): { uses: SoundUse[]; unclear: UnclearSound[] } {
  const uses: SoundUse[] = []
  const unclear: UnclearSound[] = []
  if (text.length > MAX_SCAN_BYTES || !/sound|music|audio|effects|\.(?:wav|mp3|ogg|flac|m4a|opus|aac)\b/i.test(text)) return { uses, unclear }
  const file = cleanPath(path)
  let ast: ReturnType<typeof parse>
  try {
    ast = parse(text, { sourceType: 'unambiguous', plugins: pluginsFor(path), allowReturnOutsideFunction: true, errorRecovery: true })
  } catch {
    return { uses, unclear }
  }
  const lines = text.split('\n')
  const lineOf = (node: Node): number => node.loc?.start.line ?? 1
  const add = (ref: string | null, node: Node, direct: boolean): void => {
    if (!ref) return
    const line = lineOf(node)
    const same = uses.find((u) => u.ref === ref && u.line === line)
    if (!same) uses.push({ ref, kind: 'code', where: file, file, line, ...(direct ? { direct } : {}) })
    else if (direct) same.direct = true
  }
  const unsure = (node: Node, why: UnclearSound['why']): void => {
    const line = lineOf(node)
    if (!unclear.some((u) => u.line === line && u.why === why)) unclear.push({ file, line, why, text: (lines[line - 1] ?? '').trim().slice(0, 160) })
  }

  // Constants of the file, so `game.sound.play(STEPS[i])` is known. Two of one name: not followed.
  const constants = new Map<string, Node | null>()
  traverseFast(ast, (node) => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) constants.set(node.id.name, constants.has(node.id.name) ? null : node.init)
  })
  /** Strings already understood as part of a call. */
  const read = new Set<Node>()
  const values = (node: Node | null | undefined, depth = 0): Values => {
    const result = (more: Partial<Values>): Values => ({ known: [], patterns: [], open: false, parameter: false, ...more })
    const unknown = result({ open: true })
    const any = (nodes: readonly (Node | null | undefined)[]): Values => {
      const parts = nodes.map((n) => values(n, depth + 1))
      return { known: parts.flatMap((p) => p.known), patterns: parts.flatMap((p) => p.patterns), open: parts.some((p) => p.open), parameter: parts.some((p) => p.parameter) }
    }
    const glued = (parts: readonly string[]): Values => (parts.join('').length >= 3 ? result({ patterns: [new RegExp(`^${parts.map(quoted).join('.*')}$`)] }) : unknown)
    if (!node || depth > 8) return unknown
    switch (node.type) {
      case 'StringLiteral':
        read.add(node)
        return result({ known: [node.value] })
      case 'NullLiteral':
      case 'NumericLiteral':
      case 'BooleanLiteral':
        return result({})
      case 'TemplateLiteral': {
        const parts = node.quasis.map((q) => q.value.cooked ?? '')
        if (node.expressions.length) return glued(parts)
        read.add(node)
        return result({ known: [parts[0] ?? ''] })
      }
      case 'BinaryExpression':
        // 'steps/' + n + '.wav' is ('steps/' + n) + '.wav': its two outer ends are what is known.
        return node.operator === '+' ? glued(ends(node)) : unknown
      case 'ConditionalExpression':
        return any([node.consequent, node.alternate])
      case 'LogicalExpression':
        return any([node.left, node.right])
      case 'ArrayExpression':
        return any(node.elements)
      case 'ObjectExpression':
        return any(node.properties.map((p) => (p.type === 'ObjectProperty' ? p.value : null)))
      case 'TSAsExpression':
      case 'TSNonNullExpression':
      case 'TSSatisfiesExpression':
      case 'ParenthesizedExpression':
        return values(node.expression, depth + 1)
      case 'Identifier':
        return values(constants.get(node.name), depth + 1)
      case 'MemberExpression':
      case 'OptionalMemberExpression':
        return /params|parameters/i.test(nameOf(node.object) ?? '') ? result({ parameter: true }) : values(node.object, depth + 1)
      default:
        return unknown
    }
  }
  const ends = (node: Node): [string, string] => {
    if (node.type === 'StringLiteral') return [node.value, node.value]
    if (node.type !== 'BinaryExpression' || node.operator !== '+') return ['', '']
    return [ends(node.left)[0], ends(node.right)[1]]
  }

  let opensFiles = false
  const sounds = (argument: Node | null | undefined, at: Node, direct: boolean): void => {
    const v = values(argument)
    for (const name of v.known) add(direct ? (isSoundFile(name) ? cleanPath(name) : null) : namedSound(name), at, direct)
    let vague = false
    for (const pattern of v.patterns) {
      const found = [...files, ...(direct ? [] : BUILTIN_REFS)].filter((f) => pattern.test(f))
      // 'builtin:' + name could be any of them: that is not knowing.
      if (found.length && found.length <= MANY) for (const f of found) add(f, at, direct)
      else vague = true
    }
    if (direct) opensFiles = true
    if (argument && !v.parameter && (v.open || vague)) unsure(at, direct ? 'opens' : 'name')
  }
  const isAudio = (argument: Node | null | undefined): boolean => {
    const v = values(argument)
    return v.known.some(isSoundFile) || v.patterns.some((p) => files.some((f) => p.test(f)))
  }
  traverseFast(ast, (node) => {
    if (node.type === 'NewExpression') {
      const name = nameOf(node.callee) ?? ''
      if (name === 'Audio') sounds(node.arguments[0] as Node | undefined, node, true)
      else if (MAKES.test(name)) unsure(node, 'made')
      return
    }
    if (node.type === 'AssignmentExpression' && nameOf(node.left) === 'src') {
      if (isAudio(node.right)) sounds(node.right, node, true)
      return
    }
    if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') return
    const { callee } = node
    const method = nameOf(callee)
    const argument = node.arguments[0] as Node | undefined
    if (!method) return
    if (OPENS.has(method)) {
      if (isAudio(argument)) sounds(argument, node, true)
      return
    }
    const service = callee.type === 'MemberExpression' || callee.type === 'OptionalMemberExpression' ? nameOf(callee.object) : null
    if ((service === 'sound' || service === 'music') && PLAYS.has(method)) sounds(argument, node, false)
    else if (service === 'effects' && EFFECT_PLAYS.has(method)) for (const name of values(argument).known) add(effectSound(name), node, false)
  })
  // Sounds named anywhere else: a parameter's default, a list handed to something. They go through
  // the engine, unless this file opens audio by itself.
  traverseFast(ast, (node) => {
    if (node.type === 'ObjectExpression') {
      const field = (name: string): Node | undefined => {
        const found = node.properties.find((p) => p.type === 'ObjectProperty' && nameOf(p.key) === name)
        return found?.type === 'ObjectProperty' ? found.value : undefined
      }
      const [type, value] = [field('type'), field('default')]
      if (value && type?.type === 'StringLiteral' && type.value === 'sound') for (const name of values(value).known) add(namedSound(name), value, false)
      return
    }
    if (read.has(node)) return
    const value = node.type === 'StringLiteral' ? node.value : node.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0]?.value.cooked : null
    if (typeof value === 'string' && isSoundFile(value) && files.includes(cleanPath(value))) add(cleanPath(value), node, opensFiles)
  })
  // new Audio(game.url('bell.wav')): the file is known after all.
  return { uses, unclear: unclear.filter((u) => u.why !== 'opens' || !uses.some((known) => known.direct && known.line === u.line)) }
}
