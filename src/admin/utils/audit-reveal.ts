/**
 * Recording of a reveal, and the refusal to serve one that could not be recorded.
 *
 * Layer: admin. Kept apart from the service so the rule reads in one place: a value leaves the
 * store only after the sink has accepted the event that says it did.
 */
import { CACHE_ERROR_CODES, CacheException, pinned } from '@bymax-one/nest-cache'

import type {
  CacheAdminActor,
  CacheAdminAuditEvent,
  CacheAdminRevealContext,
  ICacheAdminAuditSink
} from '../interfaces/audit.interface'
import type { RevealResult } from '../types/keyspace.types'

/**
 * Reads the actor a reveal names, refusing a call that names none.
 *
 * The actor is copied field by field, so the sink never holds a reference to the caller's object
 * and a field the caller added never reaches the record.
 *
 * @param context - What the caller passed as the third argument of `revealValue`.
 * @returns The actor.
 * @throws {CacheException} `AUDIT_ACTOR_REQUIRED` when there is no actor, its id is not a
 *   non-empty string, or its `tenantId` is present and not a string.
 */
export function requireActor(
  context: Partial<CacheAdminRevealContext> | undefined
): CacheAdminActor {
  const actor: unknown = context?.actor
  const id: unknown =
    typeof actor === 'object' && actor !== null ? Reflect.get(actor, 'id') : undefined
  const tenantId: unknown =
    typeof actor === 'object' && actor !== null ? Reflect.get(actor, 'tenantId') : undefined
  if (
    typeof id !== 'string' ||
    id === '' ||
    (tenantId !== undefined && typeof tenantId !== 'string')
  ) {
    throw new CacheException(CACHE_ERROR_CODES.AUDIT_ACTOR_REQUIRED)
  }
  return tenantId === undefined ? { id } : { id, tenantId }
}

/**
 * Records a reveal and releases its result only when the record was accepted.
 *
 * A `revealed` outcome is fail-closed: a sink that throws or rejects discards the value and ends
 * the call with `AUDIT_FAILED`, the sink's own error on `cause` and never in the body. A `withheld`
 * or `missing` outcome moved no value, so a failing sink does not turn the answer into an error.
 *
 * @param sink - Where the event goes.
 * @param actor - Who asked.
 * @param scopeId - The scope the caller named.
 * @param result - What the read produced.
 * @returns `result`, unchanged.
 * @throws {CacheException} `AUDIT_FAILED` for a revealed value the sink did not accept.
 */
export async function recordReveal(
  sink: ICacheAdminAuditSink,
  actor: CacheAdminActor,
  scopeId: string,
  result: RevealResult
): Promise<RevealResult> {
  // Built from named fields, never spread from `result`: the value must not be able to reach the sink.
  const event: CacheAdminAuditEvent = {
    action: 'reveal',
    scopeId,
    key: result.key,
    actor,
    at: new Date().toISOString(),
    outcome: result.status
  }
  try {
    await pinned(Promise.resolve(sink.record(event)))
  } catch (cause) {
    if (result.status === 'revealed') {
      throw new CacheException(CACHE_ERROR_CODES.AUDIT_FAILED, undefined, undefined, cause)
    }
  }
  return result
}
