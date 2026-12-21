/**
 * Guard for the rule the specs rely on in place of their own `unhandledRejection` listeners: Jest
 * fails a test during which a promise rejection is left unhandled.
 *
 * Layer: test infrastructure. Many specs wait a turn after the code under test settles and assert
 * nothing more, because a rejection the library left unhandled would surface in that wait and fail
 * the test. That holds only while every Jest configuration of the repository keeps the report on, so
 * each one is run here against two planted tests: one leaves a rejection unhandled and must fail with
 * that rejection's message, the other handles its rejection and must pass. A configuration added
 * later is picked up from the file name, so it cannot join the suite without this check.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MARKER = 'planted-unhandled-rejection-7f3c'

/** Leaves a rejection unhandled, then yields a turn so it surfaces while the test still runs. */
const UNHANDLED = `
test('leaves a rejection unhandled', async () => {
  Promise.reject(new Error('${MARKER}'))
  await new Promise((resolve) => setImmediate(resolve))
})
`

/** The positive control: the same shape with the rejection handled. */
const HANDLED = `
test('handles its rejection', async () => {
  Promise.reject(new Error('${MARKER}')).catch(() => undefined)
  await new Promise((resolve) => setImmediate(resolve))
})
`

/** Rejects on a turn after its last `await`, as a timer or a socket callback of the code under test does. */
const LATE = `
test('rejects after its last await', async () => {
  setImmediate(() => Promise.reject(new Error('${MARKER}')))
})
`

/** What one Jest run reported, from its `--json` output. */
interface RunReport {
  readonly numFailedTests: number
  readonly numPassedTests: number
  readonly testResults: readonly {
    readonly assertionResults: readonly {
      readonly title: string
      readonly status: string
      readonly failureMessages: readonly string[]
    }[]
  }[]
}

/** Every Jest configuration at the repository root, found by name. */
function jestConfigs(root: string): string[] {
  return readdirSync(root)
    .filter((name) => /^jest(\.[\w-]+)?\.config\.ts$/.test(name))
    .sort()
}

/**
 * Runs the planted tests under `config`, in band and without Watchman, and returns the report. The late
 * rejection joins only when asked: a configuration without the turn lets it end the process.
 */
function runPlanted(root: string, config: string, withLate = false): RunReport {
  const dir = mkdtempSync(join(tmpdir(), 'unhandled-rejection-report-'))
  try {
    writeFileSync(join(dir, 'unhandled.planted.js'), UNHANDLED)
    writeFileSync(join(dir, 'handled.planted.js'), HANDLED)
    if (withLate) writeFileSync(join(dir, 'late.planted.js'), LATE)
    const output = join(dir, 'report.json')
    const run = spawnSync(
      process.execPath,
      [
        join(root, 'node_modules/jest/bin/jest.js'),
        '--config',
        join(root, config),
        '--roots',
        dir,
        '--testMatch',
        '**/*.planted.js',
        '--runInBand',
        '--no-watchman',
        '--ci',
        '--coverage=false',
        '--json',
        '--outputFile',
        output
      ],
      { cwd: root, encoding: 'utf8' }
    )
    if (!existsSync(output)) {
      throw new Error(
        `Jest wrote no report under ${config} (status ${run.status}, signal ${run.signal}):\n` +
          `${String(run.error ?? '')}\n${run.stderr}`
      )
    }
    return JSON.parse(readFileSync(output, 'utf8')) as RunReport
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('Jest reports a rejection left unhandled', () => {
  const root = process.cwd()
  const configs = jestConfigs(root)

  // The search finds the configurations the package scripts and the mutation runner name, so an
  // empty or partial list cannot pass the loop below by checking nothing.
  it('finds every configuration the scripts use', () => {
    expect(configs).toEqual(
      expect.arrayContaining([
        'jest.config.ts',
        'jest.coverage.config.ts',
        'jest.e2e.config.ts',
        'jest.mutants.config.ts',
        'jest.stryker.config.ts'
      ])
    )
  })

  // Scenario: a test leaves a rejection unhandled; another handles the same rejection; a third rejects on
  // a turn after its last await.
  // Rule: under every configuration the first fails with the rejection's message and the second passes.
  it.each(configs)(
    'fails the test that leaves it unhandled under %s',
    (config) => {
      const report = runPlanted(root, config)
      const results = report.testResults.flatMap((file) => file.assertionResults)
      const failed = results.find((result) => result.title === 'leaves a rejection unhandled')
      const passed = results.find((result) => result.title === 'handles its rejection')

      expect(failed?.status).toBe('failed')
      expect(failed?.failureMessages.join('\n')).toContain(MARKER)
      expect(passed?.status).toBe('passed')
    },
    60_000
  )

  // Scenario: a rejection arrives on the turn after the last `await` of a test.
  // Rule: every unit configuration fails that very test, so the rejection never reaches another spec of the
  // worker; the end-to-end configuration is left out because it carries no turn.
  it.each(configs.filter((config) => config !== 'jest.e2e.config.ts'))(
    'fails the test whose late rejection is left unhandled under %s',
    (config) => {
      const results = runPlanted(root, config, true).testResults.flatMap(
        (file) => file.assertionResults
      )
      const late = results.find((result) => result.title === 'rejects after its last await')

      expect(late?.status).toBe('failed')
      expect(late?.failureMessages.join('\n')).toContain(MARKER)
    },
    60_000
  )
})
