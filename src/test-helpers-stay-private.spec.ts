/**
 * Pins that no published entry reaches `src/test-helpers/`. Mutation testing leaves that directory
 * out because nothing in it ships, so an import of one of its files from a source would put
 * unmutated code in the package. Every entry is one bundle of what it imports, and the walk below
 * follows those imports, type-only ones included, from the entry of each subpath `exports` names.
 *
 * Layer: repository tooling, tests.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'

import * as ts from 'typescript'

const ROOT = resolve(__dirname, '..')

/** Every file reachable from `entries` through relative imports, as paths relative to `root`. */
function reachable(root: string, entries: readonly string[]): string[] {
  const pending = entries.map((entry) => join(root, entry))
  const seen = new Set<string>()
  while (pending.length > 0) {
    const file = pending.pop() as string
    if (seen.has(file)) continue
    seen.add(file)
    const source = readFileSync(file, 'utf8')
    // The third argument makes the scan report `require()` calls too.
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      if (!fileName.startsWith('.')) continue
      const base = resolve(dirname(file), fileName)
      const target = [`${base}.ts`, join(base, 'index.ts'), base].find((candidate) =>
        ts.sys.fileExists(candidate)
      )
      if (target === undefined) throw new Error(`${file}: cannot resolve ${fileName}`)
      pending.push(target)
    }
  }
  return [...seen].map((file) => relative(root, file).split(sep).join('/'))
}

/** The source entry of each subpath of the package. */
function publishedEntries(): string[] {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    exports: Record<string, unknown>
  }
  return Object.keys(manifest.exports)
    .filter((key) => key !== './package.json')
    .map((key) => `src/${key === '.' ? 'server' : key.slice(2)}/index.ts`)
}

const helpers = (files: readonly string[]): string[] =>
  files.filter((file) => file.startsWith('src/test-helpers/'))

describe('test helpers stay out of the package', () => {
  // Rule: no published entry imports a file of src/test-helpers/, directly or through other files.
  it('is reached by no published entry', () => {
    const files = reachable(ROOT, publishedEntries())

    expect(files).toContain('src/server/connection/connection.manager.ts')
    expect(helpers(files)).toEqual([])
  })

  // Rule: the walk reports a helper however it is reached, so the case above cannot pass blind.
  it.each([
    ['an import', "import { h } from '../test-helpers/h'\n"],
    ['a type-only import', "import type { H } from '../test-helpers/h'\n"],
    ['a re-export', "export * from '../test-helpers/h'\n"],
    ['a dynamic import', "export const load = () => import('../test-helpers/h')\n"],
    ['a require call', "export const h = require('../test-helpers/h')\n"]
  ])('reports a helper reached through %s', (_name, text) => {
    const root = mkdtempSync(join(tmpdir(), 'helpers-private-spec-'))
    try {
      mkdirSync(join(root, 'src', 'server'), { recursive: true })
      mkdirSync(join(root, 'src', 'test-helpers'))
      writeFileSync(join(root, 'src', 'server', 'index.ts'), "export * from './a'\n")
      writeFileSync(join(root, 'src', 'server', 'a.ts'), text)
      writeFileSync(join(root, 'src', 'test-helpers', 'h.ts'), 'export const h = 1\n')

      expect(helpers(reachable(root, ['src/server/index.ts']))).toEqual(['src/test-helpers/h.ts'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
