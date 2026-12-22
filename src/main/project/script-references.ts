import { parse } from '@babel/parser'
import { traverseFast } from '@babel/types'
import { isSoundFile } from '@shared/sound/usage'
import { screenPath } from '@shared/ui-doc/format'
import { MAX_SCAN_BYTES, pluginsFor } from '../live-numbers/scan'

interface Modules {
  dependency(specifier: string): void
  behavior(name: string): void
}

/** Inspect direct Foliage calls without executing project code. Only the
 * editor needs module links. Exports use esbuild's actual input list. */
export function checkCode(path: string, text: string, add: (file: string) => void, dynamic: () => void, modules?: Modules): boolean {
  if (!modules && !/\b(?:url|loadScene|open|play|fadeTo|sting)\b/.test(text)) return true
  if (text.length > MAX_SCAN_BYTES) return false
  const ast = parse(text, { sourceType: 'unambiguous', plugins: pluginsFor(path), allowReturnOutsideFunction: true })
  traverseFast(ast, (node) => {
    if (modules) {
      if (node.type === 'ImportDeclaration' || node.type === 'ExportAllDeclaration' || node.type === 'ExportNamedDeclaration') {
        if (node.source) modules.dependency(node.source.value)
      } else if (node.type === 'CallExpression' && (node.callee.type === 'Import' ||
          (node.callee.type === 'Identifier' && node.callee.name === 'require'))) {
        const arg = node.arguments[0]
        if (arg?.type === 'StringLiteral') modules.dependency(arg.value)
        else dynamic()
      } else if (node.type === 'ExportDefaultDeclaration' && node.declaration.type === 'CallExpression') {
        const { callee, arguments: args } = node.declaration
        if (callee.type === 'Identifier' && callee.name === 'defineBehavior' && args[0]?.type === 'ObjectExpression') {
          // Spreads and computed keys can override an earlier name.
          let name: string | undefined
          for (const prop of args[0].properties) {
            if (prop.type === 'SpreadElement' || prop.computed) name = undefined
            else if ((prop.key.type === 'Identifier' && prop.key.name === 'name') ||
                     (prop.key.type === 'StringLiteral' && prop.key.value === 'name')) {
              name = prop.type === 'ObjectProperty' && prop.value.type === 'StringLiteral' ? prop.value.value : undefined
            }
          }
          if (name) modules.behavior(name)
          else dynamic()
        }
      }
    }
    if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') return
    const callee = node.callee
    if ((callee.type !== 'MemberExpression' && callee.type !== 'OptionalMemberExpression') || callee.computed || callee.property.type !== 'Identifier') return
    const method = callee.property.name
    let target = callee.object
    const audio = method === 'play' || method === 'fadeTo' || method === 'sting'
    if (method === 'open' || audio) {
      if (target.type !== 'MemberExpression' || target.computed || target.property.type !== 'Identifier') return
      const service = target.property.name
      if (audio ? service !== 'music' && !(method === 'play' && service === 'sound') : service !== 'screens') return
      target = target.object
    } else if (method !== 'url' && method !== 'loadScene') return
    if (target.type !== 'Identifier' || target.name !== 'game') return
    const arg = node.arguments[0]
    const file = arg?.type === 'StringLiteral' ? arg.value
      : arg?.type === 'TemplateLiteral' && !arg.expressions.length ? arg.quasis[0]?.value.cooked : null
    if (audio) {
      // Sound names and behavior parameters often select a built-in with no project file.
      if (file && isSoundFile(file)) add(file)
      else if (arg?.type === 'TemplateLiteral' && arg.expressions.length && arg.quasis.some((part) => part.value.raw.includes('/'))) dynamic()
    } else if (typeof file !== 'string') {
      // A setting names its file in the scene, where the export checks it.
      const setting = arg?.type === 'MemberExpression' && arg.object.type === 'Identifier' && arg.object.name === 'params'
      if (modules || !setting) dynamic()
    }
    else if (method !== 'open') add(file)
    else if (!file.startsWith('builtin:')) add(screenPath(file))
  })
  return true
}
