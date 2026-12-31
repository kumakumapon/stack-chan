import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { compactPrivateNames } from './lib/compact-private.mjs'

// Moddable 9 compiles one source per tsconfig, each with a separate output directory.
const args = process.argv.slice(2)
const result = spawnSync('tsc', args, { stdio: 'inherit', shell: process.platform === 'win32' })
if (result.status !== 0) process.exit(result.status ?? 1)
const config = JSON.parse(readFileSync(args[args.indexOf('-p') + 1], 'utf8'))
const file = config.files?.[0]
const host = fileURLToPath(new URL('../host/', import.meta.url))
if (file?.startsWith(host) && file.endsWith('.ts') && !file.endsWith('.d.ts')) {
  const { outDir, rootDir } = config.compilerOptions
  const output = path.join(outDir, path.relative(rootDir, file).replace(/\.ts$/, '.js'))
  const source = readFileSync(output, 'utf8')
  const compact = compactPrivateNames(source)
  if (compact !== source) writeFileSync(output, compact)
}
