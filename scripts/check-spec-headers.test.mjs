/**
 * @fileoverview Tests for the spec-header gate: it must exit non-zero and name the file for a spec
 * with no header or a layer outside the enum, and pass a correct one.
 * @layer scripts
 *
 * A gate that never fails proves nothing, so each case runs the real command against a throwaway
 * `src` tree and reads its exit status and its output.
 */

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, it } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-spec-headers.mjs')
const roots = []

/**
 * Runs the gate over a temporary repository holding `files`.
 *
 * @param files - Relative path to file text.
 * @returns The command's exit status and combined output.
 */
function run(files) {
  const root = mkdtempSync(join(tmpdir(), 'spec-headers-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const result = spawnSync(process.execPath, [SCRIPT, root], { encoding: 'utf8' })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

const GOOD = `/**
 * Unit tests for the key builder: namespaced keys and the errors for an empty prefix.
 *
 * Layer: server.
 */
describe('x', () => {})
`

describe('check-spec-headers', () => {
  after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })))

  // A skipped run exits 0, so a spelling that does not start the gate passes every spec.
  it('runs when its path goes through a symlink', () => {
    const root = mkdtempSync(join(tmpdir(), 'spec-headers-'))
    roots.push(root)
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'src', 'bare.spec.ts'), "describe('x', () => {})\n")
    symlinkSync(dirname(SCRIPT), join(root, 'linked'), 'dir')

    const script = join(root, 'linked', 'check-spec-headers.mjs')
    const result = spawnSync(process.execPath, [script, root], { encoding: 'utf8' })

    assert.equal(result.status, 1)
    assert.match(result.stderr, /bare\.spec\.ts/)
  })

  // Importing the script must not run the gate, also when the next argument names no file.
  it('does not run when it is only imported', () => {
    const code = `await import(${JSON.stringify(pathToFileURL(SCRIPT).href)})`

    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', code, 'no-such-file'],
      { cwd: tmpdir(), encoding: 'utf8' }
    )

    assert.deepEqual([result.status, result.stdout, result.stderr], [0, '', ''])
  })

  it('passes a spec with a purpose and a layer', () => {
    const { status } = run({ 'src/server/a.spec.ts': GOOD })

    assert.equal(status, 0)
  })

  it('fails a spec with no header and names the file', () => {
    const { status, output } = run({
      'src/server/a.spec.ts': GOOD,
      'src/server/bare.spec.ts': "import { x } from './x'\n\ndescribe('x', () => {})\n"
    })

    assert.equal(status, 1)
    assert.match(
      output,
      /src\/server\/bare\.spec\.ts: does not open with a \/\*\* \*\/ block comment/
    )
    assert.doesNotMatch(output, /a\.spec\.ts:/)
  })

  it('fails a layer outside the enum and names the file and the layer', () => {
    const { status, output } = run({
      'src/server/odd.spec.ts': GOOD.replace('Layer: server.', 'Layer: backend.')
    })

    assert.equal(status, 1)
    assert.match(output, /src\/server\/odd\.spec\.ts: header names the layer "backend"/)
  })

  // Scenario: the family's tooling specs declare `@layer tests`, the plural of this repository's `test`.
  // Rule: both spellings name the same layer, so a spec that uses either passes.
  it('accepts the layer "tests" as the layer "test"', () => {
    const { status, output } = run({
      'src/tooling.spec.ts': GOOD.replace('Layer: server.', '@layer tests')
    })

    assert.equal(status, 0, output)
  })

  it('fails a header that has a layer and no purpose', () => {
    const { status, output } = run({
      'src/server/thin.spec.ts': '/**\n * Layer: server.\n */\ndescribe("x", () => {})\n'
    })

    assert.equal(status, 1)
    assert.match(output, /src\/server\/thin\.spec\.ts: header states a layer but not what/)
  })

  it('fails a header that has a purpose and no layer', () => {
    const { status, output } = run({
      'src/server/nolayer.spec.ts':
        '/**\n * Unit tests for the key builder and its errors.\n */\ndescribe("x", () => {})\n'
    })

    assert.equal(status, 1)
    assert.match(output, /src\/server\/nolayer\.spec\.ts: header has no layer marker/)
  })

  it('accepts the @layer tag form', () => {
    const { status } = run({
      'src/test-helpers/t.spec.ts': GOOD.replace('Layer: server.', '@layer test utilities')
    })

    assert.equal(status, 0)
  })
})
