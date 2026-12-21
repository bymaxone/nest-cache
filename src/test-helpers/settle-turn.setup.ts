/**
 * Gives every test one more turn of the event loop before it ends.
 *
 * Layer: test infrastructure. Jest fails the test during which a promise rejection is left unhandled, but a
 * rejection raised on the turn after the last `await` of a test would otherwise surface when no test is
 * running, or in another spec of the same process, and take the worker down. Waiting a turn here makes the
 * test that leaked the rejection the one that fails. The turn comes from `node:timers/promises`, which fake
 * timers do not replace.
 */
import { setImmediate as nextTurn } from 'node:timers/promises'

afterEach(async () => {
  await nextTurn()
})
