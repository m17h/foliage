/**
 * Lists of positions written in the project's code (`const starts = [[0, 14],
 * [-3, 8], ...]`), for the editability check: the editor compares them with
 * where things really appeared in the running game (shared/reach.ts), so a
 * list on its own never means anything.
 */
import { parse } from '@babel/parser'
import type { NumberTable } from '@shared/reach'
import { MAX_SCAN_BYTES, pluginsFor } from './scan'

type N = { type: string; loc?: { start: { line: number } }; [key: string]: unknown }

const MIN_ROWS = 4
const MAX_ROWS = 200

function numberOf(node: N | null | undefined): number | null {
  if (!node) return null
  if (node.type === 'NumericLiteral') return node.value as number
  if (node.type === 'UnaryExpression' && node.operator === '-') {
    const v = numberOf(node.argument as N)
    return v === null ? null : -v
  }
  return null
}

const unwrap = (node: N | null | undefined): N | null | undefined => {
  while (node && ['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'ParenthesizedExpression'].includes(node.type)) node = node.expression as N
  return node
}

/** Two or three numbers: [x, z], [x, y, z], { x, z }, { at: [x, z] }, new Vector3(x, y, z). */
function rowOf(raw: N | null | undefined): number[] | null {
  const node = unwrap(raw)
  if (!node) return null
  if (node.type === 'ArrayExpression' || node.type === 'NewExpression') {
    const items = (node.type === 'ArrayExpression' ? node.elements : node.arguments) as N[]
    const first = items.slice(0, 3).map(numberOf)
    const numbers = first.findIndex((v) => v === null) < 0 ? first : first.slice(0, first.indexOf(null))
    if (numbers.length >= 2) return numbers as number[]
    return node.type === 'ArrayExpression' && items.length <= 6 ? (items.map((i) => (unwrap(i)?.type === 'ArrayExpression' ? rowOf(i) : null)).find((r) => r) ?? null) : null
  }
  if (node.type !== 'ObjectExpression') return null
  const fields = new Map<string, N>()
  for (const p of node.properties as N[]) {
    const key = p.type === 'ObjectProperty' && !p.computed ? (p.key as N) : null
    if (key) fields.set(String(key.name ?? key.value), p.value as N)
  }
  for (const name of ['at', 'pos', 'position', 'spot', 'place', 'start']) {
    const row = rowOf(fields.get(name))
    if (row) return row
  }
  const axes = ['x', 'y', 'z'].filter((a) => fields.has(a)).map((a) => numberOf(fields.get(a)))
  return axes.length >= 2 && axes.every((v) => v !== null) ? (axes as number[]) : null
}

/** The lists of positions in one file's text. Never throws. */
export function numberTables(text: string, file: string): NumberTable[] {
  if (text.length > MAX_SCAN_BYTES) return []
  let ast: N
  try {
    ast = parse(text, { sourceType: 'module', plugins: pluginsFor(file), allowReturnOutsideFunction: true, errorRecovery: true }) as unknown as N
  } catch {
    return []
  }
  const out: NumberTable[] = []
  const visit = (node: N, name: string) => {
    if (node.type === 'ArrayExpression') {
      const items = (node.elements as (N | null)[]).filter((e): e is N => !!e)
      const rows = items.map(rowOf)
      if (items.length >= MIN_ROWS && rows.every((r) => r)) {
        out.push({ file, line: node.loc?.start.line ?? 1, name, rows: rows.slice(0, MAX_ROWS) as number[][] })
        return
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'loc' || key === 'typeAnnotation' || key === 'extra' || key.endsWith('Comments')) continue
      const named = key === 'init' && node.type === 'VariableDeclarator' ? String((node.id as N).name ?? name) : key === 'value' && node.type === 'ObjectProperty' ? String((node.key as N).name ?? (node.key as N).value ?? name) : name
      for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child === 'object' && typeof (child as N).type === 'string') visit(child as N, named)
    }
  }
  visit((ast.program ?? ast) as N, 'the list')
  return out
}
