import { parse } from 'acorn'

// XS interns private identifiers across the entire image. Reuse spellings across
// modules while preserving every distinct private name within a module, including
// nested classes and private brand checks. Never touch string or property keys.
export function compactPrivateNames(source) {
  if (!source.includes('#')) return source
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' })
  const names = new Map()
  const edits = []
  let dynamic = false
  function visit(node) {
    if (!node || typeof node !== 'object') return
    if (node.type === 'Identifier' && node.name === 'eval') dynamic = true
    if (node.type === 'PrivateIdentifier') {
      if (!names.has(node.name)) names.set(node.name, `#p${names.size}`)
      edits.push(node)
    }
    for (const child of Object.values(node)) visit(child)
  }
  visit(ast)
  if (dynamic) return source
  for (const { start, end, name } of edits.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, start) + names.get(name) + source.slice(end)
  }
  return source
}
