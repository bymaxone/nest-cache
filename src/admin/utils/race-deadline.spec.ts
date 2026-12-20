/**
 * Unit tests for the shared deadline race.
 *
 * Layer: admin.
 */
import { DEADLINE, raceDeadline } from './race-deadline'

describe('raceDeadline', () => {
  it('resolves to the value of work that settles in time', async () => {
    await expect(raceDeadline(Promise.resolve('reply'), 50)).resolves.toBe('reply')
  })

  it('resolves to the deadline marker, not a rejection, when the work never settles', async () => {
    const never = new Promise<string>(() => undefined)

    await expect(raceDeadline(never, 10)).resolves.toBe(DEADLINE)
  })

  it('rethrows the rejection of work that fails in time', async () => {
    const failure = new Error('refused')

    await expect(raceDeadline(Promise.reject(failure), 50)).rejects.toBe(failure)
  })
})
