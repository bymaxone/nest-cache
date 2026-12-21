/**
 * The bounded record of an audit event.
 *
 * Layer: admin. A sink is the host's code and may never answer; an operation that waits for it
 * without a bound is held for as long as the sink is stuck.
 */
import { CACHE_ERROR_CODES, CacheException, pinned } from '@bymax-one/nest-cache'

import type { CacheAdminAuditEvent, ICacheAdminAuditSink } from '../interfaces/audit.interface'
import { DEADLINE, raceDeadline } from './race-deadline'

/**
 * Calls the sink inside an async frame, so a synchronous throw and a plain return both become a
 * promise the deadline race can watch.
 *
 * @param sink - Where the event goes.
 * @param event - What happened.
 */
async function invoke(sink: ICacheAdminAuditSink, event: CacheAdminAuditEvent): Promise<void> {
  await sink.record(event)
}

/**
 * Records an event, waiting for the sink at most `timeoutMs`.
 *
 * @param sink - Where the event goes.
 * @param event - What happened. Never echoed in an error.
 * @param timeoutMs - How long to wait for the sink.
 * @throws {CacheException} `AUDIT_FAILED` when the sink does not answer in time. A sink that throws
 *   or rejects in time is rethrown as it threw, for the caller to wrap.
 *
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export async function recordBounded(
  sink: ICacheAdminAuditSink,
  event: CacheAdminAuditEvent,
  timeoutMs: number
): Promise<void> {
  const outcome = await pinned(raceDeadline(invoke(sink, event), timeoutMs))
  if (outcome === DEADLINE) {
    throw new CacheException(CACHE_ERROR_CODES.AUDIT_FAILED)
  }
}
