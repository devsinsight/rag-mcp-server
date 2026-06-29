/**
 * Patches fastembed's ESM bundle to use `import * as tar from "tar"` instead of
 * `import tar from "tar"`. tar v7 (the CVE-safe version) ships ESM-only named
 * exports — no default export — so the original import fails at runtime.
 * Replacing it with a namespace import restores tar.extract() / tar.x() access.
 */
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { resolve } from 'path'

const file = resolve('node_modules/fastembed/lib/esm/fastembed.js')

if (!existsSync(file)) {
  process.exit(0)
}

const original = readFileSync(file, 'utf8')
const patched = original.replace(
  'import tar from "tar";',
  'import * as tar from "tar";',
)

if (original === patched) {
  process.exit(0)
}

writeFileSync(file, patched)
console.log('[postinstall] fastembed: patched tar default import → namespace import (tar v7 compat)')
