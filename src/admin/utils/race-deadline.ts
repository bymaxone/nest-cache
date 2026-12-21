/**
 * The deadline race shared by the administration probes and the audit record.
 *
 * Layer: admin. One implementation, so a probe and an audit record are bounded the same way and a
 * replaced built-in cannot turn a late or failed wait into a reply in one place and not the other.
 */
import { pinned, settleWithin } from '@bymax-one/nest-cache'

/** Resolves when a deadline passes, distinguishable from any reply. */
export const DEADLINE = Symbol('deadline')

/**
 * Waits for work, at most `timeoutMs`.
 *
 * Resolves to {@link DEADLINE} rather than rejecting, so a deadline is not signalled through the
 * same channel as a failure: the two produce different outcomes and must not be recovered by
 * inspecting an error. The wait goes through the library's guarded settlement, never
 * `Promise.race`, so a replaced built-in cannot turn a failed or late call into a reply.
 *
 * @param work - The in-flight call.
 * @param timeoutMs - How long to wait.
 * @returns The call's value, or the deadline marker.
 * @throws The call's own rejection, or the refusal of the promise guard.
 */
export async function raceDeadline<T>(
  work: Promise<T>,
  timeoutMs: number
): Promise<T | typeof DEADLINE> {
  const settlement = await pinned(settleWithin(work, timeoutMs))
  if (settlement.kind === 'error') throw settlement.error
  // `settleWithin` asserts the intrinsics last, and only microtasks run between that check and this return.
  return settlement.kind === 'timeout' ? DEADLINE : (settlement.value as T)
}
