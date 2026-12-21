/**
 * The bounded `SCAN` loop a listing and a count share.
 *
 * Layer: admin. One implementation of the loop keeps the two from disagreeing about where a page
 * ends: the same cursor, filter and round budget give the same keys whichever asked.
 */
import { pinned } from '@bymax-one/nest-cache'

import type { IRedisReader } from '../interfaces/redis-reader.interface'
import type { KeyTypeFilter } from '../types/keyspace.types'

/**
 * The cursor Redis uses to mean "iteration finished".
 *
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export const SCAN_END_CURSOR = '0'

/** What one bounded scan read. */
export interface ScanOutcome {
  /** Every key the rounds returned, repeats included. */
  readonly keys: readonly string[]
  /** The cursor the scan stopped at; {@link SCAN_END_CURSOR} when it reached the end. */
  readonly cursor: string
}

/** How far a scan may go before it stops and returns its cursor. */
export interface ScanBudget {
  /** Keys after which the loop stops; `Infinity` for none. */
  readonly keyLimit: number
  /** Round trips after which the loop stops. */
  readonly rounds: number
  /** The `COUNT` hint sent with each round. */
  readonly count: number
}

/**
 * Sends one `SCAN` round.
 *
 * @param client - The reader.
 * @param cursor - Where to continue.
 * @param pattern - The scope's `MATCH` pattern.
 * @param count - The `COUNT` hint.
 * @param type - The type filter, applied by the server, or `null`.
 * @returns The next cursor and the batch.
 */
function scanRound(
  client: IRedisReader,
  cursor: string,
  pattern: string,
  count: number,
  type: KeyTypeFilter | null
): Promise<[string, string[]]> {
  return type === null
    ? client.scan(cursor, 'MATCH', pattern, 'COUNT', count)
    : client.scan(cursor, 'MATCH', pattern, 'COUNT', count, 'TYPE', type)
}

/**
 * Scans a pattern until the end, the key limit or the round budget, whichever comes first.
 *
 * The batch that crosses the key limit is kept whole: the cursor has already moved past those keys,
 * so trimming would drop them from every later page too.
 *
 * @param client - The reader.
 * @param pattern - The scope's `MATCH` pattern.
 * @param cursor - Where to start.
 * @param type - The type filter, or `null`.
 * @param budget - When to stop.
 * @returns The keys read and the cursor reached.
 *
 * @deprecated Implementation helper; will leave the public surface in 2.0.0. Do not depend on it.
 */
export async function scanScope(
  client: IRedisReader,
  pattern: string,
  cursor: string,
  type: KeyTypeFilter | null,
  budget: ScanBudget
): Promise<ScanOutcome> {
  const keys: string[] = []
  let next = cursor
  let round = 0
  do {
    const [after, batch] = await pinned(scanRound(client, next, pattern, budget.count, type))
    next = after
    keys.push(...batch)
    round += 1
  } while (next !== SCAN_END_CURSOR && keys.length < budget.keyLimit && round < budget.rounds)
  return { keys, cursor: next }
}
