import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { compactPrivateNames } from './compact-private.mjs'

test('bundle compaction preserves nested private access, branding and public values', () => {
  const source = `
    class Outer {
      #zero = 3
      #p0 = 4
      read() {
        const owner = this
        return new class {
          #delta = 5
          get value() {
            return [owner.#zero, owner.#p0, this.#delta, #zero in owner, '#zero', /#delta/.source]
          }
        }().value
      }
    }
    JSON.stringify(new Outer().read())
  `
  const output = compactPrivateNames(source)
  assert.notEqual(source, output)
  assert.equal(runInNewContext(output), runInNewContext(source))
  const dynamic = "class Example { #field = 3; read() { return eval('this.#field') } }"
  assert.equal(compactPrivateNames(dynamic), dynamic)
})
