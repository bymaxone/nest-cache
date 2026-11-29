/**
 * Closes a client gracefully within a deadline, forcing it closed when it does not quit in time.
 *
 * Layer: server. The one place the shutdown of the main client and of the Pub/Sub subscriber is
 * bounded, so the two cannot drift: both end within `shutdownTimeoutMs`, whatever their command
 * timeout is.
 */
import { CACHE_ERROR_CODES } from '../errors/cache-error-codes'
import { CacheException } from '../errors/cache.exception'
import { releaseClient } from './release-client'
import { assertPromiseIntrinsics, ignoreRejection, settleWithin, pinned } from './settle'

/** The part of an ioredis client (standalone or cluster) that closing needs. */
export interface ClosableClient {
  readonly status: string
  quit(): Promise<unknown>
  disconnect(): void
}

/**
 * The statuses of a client with no live socket: the server is down and ioredis is between attempts
 * (`reconnecting`, `close`), or a lazy client never connected (`wait`), where a quit would first open a
 * connection just to say goodbye. Any other status, one this code does not know included, takes the quit.
 */
const DOWN_STATUSES: ReadonlySet<string> = new Set(['reconnecting', 'close', 'wait'])

/**
 * The clients a close flushed while their handshake was still running. ioredis then reports errors
 * about its own setup commands, which are the close at work and no driver failure.
 */
export const cutShort = new WeakSet<object>()

/** The refusals a close made, kept by identity: ioredis can hand one back as an `error` of the client. */
const closeRefusals = new WeakSet()

/**
 * Whether an `error` of a client is the close at work and no driver failure: any error of a client cut
 * short in its handshake, or a refusal a close made, whatever the status of its client was.
 *
 * @param client - The client that emitted the error.
 * @param error - What it emitted.
 * @returns `true` when the error is neither to be reported nor to be a boot's cause.
 */
export function raisedByClose(client: object, error: Error): boolean {
  return cutShort.has(client) || closeRefusals.has(error)
}

/**
 * Calls the flush of one client, when it has one. ioredis has no public call for it, only `flushQueue`
 * on both client classes, declared private; it is called when it is there and skipped when it is not or
 * when it throws, so a release without it, or with one that fails, leaves that queue to the driver and
 * to the command timeouts.
 *
 * @param holder - A client or a cluster node.
 * @param error - What each queued command is rejected with.
 */
function flushOne(holder: unknown, error: CacheException): void {
  try {
    const flush: unknown = Reflect.get(Object(holder), 'flushQueue')
    if (typeof flush === 'function') {
      Reflect.apply(flush, holder, [error])
    }
  } catch {
    // A private API of ioredis that fails or changed must not fail the application's shutdown.
  }
}

/**
 * Flushes the node clients of a cluster, where its in-flight and waiting commands live. Does nothing for
 * a standalone client, or when the call fails or answers something else.
 *
 * @param client - The client being closed.
 * @param error - What each queued command is rejected with.
 */
function flushNodes(client: ClosableClient, error: CacheException): void {
  try {
    const nodes: unknown = Reflect.get(client, 'nodes')
    if (typeof nodes === 'function') {
      const found: unknown = Reflect.apply(nodes, client, [])
      if (Array.isArray(found)) {
        for (const node of found) flushOne(node, error)
      }
    }
  } catch {
    // A `nodes` that fails must not fail the application's shutdown.
  }
}

/** The library's own refusal for a command the shutdown will never send, with fixed text only. */
function shutdownRefusal(): CacheException {
  const refusal = new CacheException(CACHE_ERROR_CODES.CONNECTION_LOST, { reason: 'shutdown' })
  closeRefusals.add(refusal)
  return refusal
}

/**
 * Rejects what waits in a cluster's own queue once its quit has been called: a quitting cluster never
 * becomes ready, so nothing there can still be sent, and the driver would reject it with its own plain
 * error or leave it pending. A standalone client is left alone, because it sends its queue ahead of the
 * `QUIT`.
 *
 * @param client - The client whose quit was just called.
 */
function rejectUnsendable(client: ClosableClient): void {
  if (typeof Reflect.get(client, 'nodes') === 'function') {
    flushOne(client, shutdownRefusal())
  }
}

/**
 * Rejects what a client and, for a cluster, its nodes still hold, with the library's own refusal
 * carrying fixed text only. It runs before a disconnect: a client in its retry delay has a stream that
 * is already closed, so a disconnect may emit no `close` and flush nothing, and a disconnect that does
 * flush rejects each command with the driver's own plain error.
 *
 * @param client - The client being closed.
 */
function rejectQueued(client: ClosableClient): void {
  // `connect` is the status of a client whose socket is open and whose handshake is not done.
  if (client.status === 'connect') cutShort.add(client)
  const error = shutdownRefusal()
  flushOne(client, error)
  flushNodes(client, error)
}

/**
 * Closes a client: a graceful `QUIT` bounded by `timeoutMs`, or, for a client that is already down, a
 * disconnect that stops its retries.
 *
 * A live connection gets `QUIT` and at most `timeoutMs` to answer. When the quit rejects or the deadline
 * passes, `onForced` runs and the client is disconnected. A connect still in flight is quit or forced
 * within the same deadline. A client with no live socket (see {@link DOWN_STATUSES}) has nothing to quit:
 * it is disconnected without `onForced`, because nothing was forced. In each of these, what is still
 * queued on the client or on a cluster's nodes is rejected, before any disconnect. A client that has
 * ended is left alone: it has nothing to quit and nothing to disconnect. When the promise machinery was
 * replaced or planted on, the close is not trusted to have been clean: it is forced.
 *
 * @param client - The ioredis client to close.
 * @param timeoutMs - How long the graceful quit may take.
 * @param onForced - Called before a forced disconnect, so the teardown can be signalled first; it must
 *   not throw, because the disconnect that follows it would not run.
 */
export async function closeClient(
  client: ClosableClient,
  timeoutMs: number,
  onForced: () => void
): Promise<void> {
  if (client.status === 'end') {
    return
  }
  if (DOWN_STATUSES.has(client.status)) {
    rejectQueued(client)
    releaseClient(client)
    return
  }
  // The quit is clean only when it resolved before the deadline. A rejection, the deadline and a refusal
  // of the promise guard all read the same way, forced, so a replaced built-in can only make the close
  // louder (the disconnect still runs), never make a failed quit look clean.
  let clean: boolean
  try {
    assertPromiseIntrinsics()
    const quit = client.quit()
    ignoreRejection(quit)
    // Synchronously after the call: the driver may reject the same commands on the next tick.
    rejectUnsendable(client)
    assertPromiseIntrinsics()
    const settlement = await pinned(settleWithin(quit, timeoutMs))
    if (settlement.kind === 'timeout') {
      throw new CacheException(CACHE_ERROR_CODES.SHUTDOWN_TIMEOUT, { timeoutMs })
    }
    clean = settlement.kind === 'value'
  } catch {
    clean = false
  }
  if (clean) {
    // A clean quit can still leave commands behind: a cluster with no node yet answers it without
    // sending anything, and nothing would ever settle what it queued.
    rejectQueued(client)
    return
  }
  onForced()
  rejectQueued(client)
  releaseClient(client)
}
